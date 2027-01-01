/**
 * 改字: the printed lines of the page light up, a tap opens one on the keyboard, and what is typed there
 * is set on the paper in the typeface, size and colour of the print around it (`words.set`).
 */
import type { Hotspot, PageArea } from "@freedomscan/studio/types";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, View, type TextInputInstance } from "react-native";
import { lineEdit } from "../../lib/words/changes.ts";
import { planWords, printedLines, rewritten } from "../../lib/words/plan.ts";
import type { PageOcr } from "../../native/docs.ts";
import { engine } from "../../native/engine/index.ts";
import { useApp } from "../../state/app.tsx";
import { DarkChip, darkSurface, dimText } from "../dark.tsx";
import { TextInput } from "../ground.tsx";
import { useGrowing } from "../growing.ts";
import { Icon } from "../icons.tsx";
import { IconButton, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { alpha, camera, DARK_THEME, onCamera, textStyle } from "../theme.ts";
import { toast } from "../toast.tsx";
import { PanelNote } from "./erase.tsx";
import { useFinger } from "./panels.tsx";
import type { Editor } from "./use-editor.ts";

type Line = ReturnType<typeof printedLines>[number];
interface Open {
  /** The editor on the page the line belongs to. */
  ed: Editor;
  line: Line;
  value: string;
}

export interface Lines {
  status: "reading" | "ready" | "none" | "sideways";
  spots: Hotspot[] | undefined;
  /** The line on the keyboard. */
  now: { text: string; value: string; id: string; area: PageArea } | null;
  open(id: string): void;
  type(value: string): void;
  /** Sets what was typed on the page. */
  done(): void;
  /** Leaves the line as it was. */
  close(): void;
  /** Takes the whole line off the page. */
  remove(): void;
}

const idOf = (l: Line): string => `line${l.line}`;

export function useLines(ed: Editor | null | undefined, on: boolean, onError: (e: unknown) => void): Lines {
  const { t } = useApp();
  const page = ed?.page;
  const mark = on && page ? `${page.key}|${page.text === undefined ? "" : page.image.uri}` : null;
  const [read, setRead] = useState<{ mark: string; ocr: PageOcr | null } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const now = useRef(open);
  now.current = open;
  const put = (o: Open | null) => {
    now.current = o;
    setOpen(o);
  };

  useEffect(() => {
    if (!mark || !ed || !page || page.text) return;
    let live = true;
    ed.textOf(page.key).then(
      (ocr) => live && setRead({ mark, ocr }),
      (e: unknown) => {
        if (!live) return;
        setRead({ mark, ocr: null });
        onError(e);
      },
    );
    return () => {
      live = false;
    };
  }, [mark]);

  const ocr = page?.text ? page.text : read?.mark === mark ? (read?.ocr ?? null) : undefined;
  const layout = ocr?.layout;
  const lines = useMemo(() => (layout ? printedLines(layout) : []), [layout]);
  const high = page ? (1000 * page.image.height) / Math.max(1, page.image.width) : 1414;
  const chosen = open?.line.line;
  const spots = useMemo(() => lines.map((l): Hotspot => ({ id: idOf(l), look: "line", selected: l.line === chosen, quad: l.quad.flatMap(([x, y]) => [x * 1000, y * high]) as Hotspot["quad"] })), [lines, high, chosen]);

  const set = ({ ed: on, line, value }: Open) => {
    if (!lineEdit(1, line, value)) return;
    const { key } = on.page;
    on.paint(
      async (from, signal) => {
        // A line before this one may have been changed since it was opened.
        const text = await on.textOf(key);
        const here = text?.layout && printedLines(text.layout).find((l) => l.line === line.line);
        const edit = here && here.text === line.text ? lineEdit(1, here, value) : null;
        if (!text?.layout || !edit) return null;
        const { jobs } = planWords(text.layout, [edit]);
        if (jobs.length === 0) return null;
        const r = await engine.call("words.set", { uri: from.uri, jobs }, { lane: "ui", signal });
        if (r.failed.length > 0) return null;
        return { image: { uri: r.picture.uri, width: r.picture.width, height: r.picture.height }, text: rewritten(text, [edit], r.lines) };
      },
      (r) => {
        if (r.end === "same") toast(t("ed.l.failed"), { tone: "warning" });
        else if (r.end === "failed") onError(r.error);
      },
    );
  };
  const done = () => {
    const o = now.current;
    if (!o) return;
    put(null);
    set(o);
  };
  // Another page, another tool: what was typed counts.
  const finish = useRef(done);
  finish.current = done;
  useEffect(() => () => finish.current(), [page?.key, on]);

  return {
    status: ocr === undefined ? "reading" : lines.length > 0 ? "ready" : layout && layout.rotation !== 0 ? "sideways" : "none",
    spots: on ? spots : undefined,
    now: open && { text: open.line.text, value: open.value, id: idOf(open.line), area: around(open.line, high) },
    open(id) {
      const line = lines.find((l) => idOf(l) === id);
      if (!ed || !line || now.current?.line.line === line.line) return;
      done();
      put({ ed, line, value: line.text });
    },
    type(value) {
      if (now.current) put({ ...now.current, value });
    },
    done,
    close: () => put(null),
    remove() {
      if (!now.current) return;
      put({ ...now.current, value: "" });
      done();
    },
  };
}

/** A line with enough around it to see where it stands. */
function around(l: Line, high: number): PageArea {
  const [x0, y0, x1, y1] = [l.box[0] * 1000, l.box[1] * high, l.box[2] * 1000, l.box[3] * high];
  const w = Math.max(x1 - x0 + 40, 520);
  const h = Math.max(5 * (y1 - y0), 170);
  return [(x0 + x1 - w) / 2, (y0 + y1 - h) / 2, w, h];
}

export function LinesPanel({ ed, lines }: { ed: Editor; lines: Lines }) {
  const { t } = useApp();
  useFinger(ed, { tool: "hotspot" });
  const hint = t("ed.l.hint");
  const reading = lines.status === "reading";
  const text = ed.painting ? t("ed.l.busy") : reading ? t("ed.l.reading") : lines.status === "none" ? t("ed.l.none") : lines.status === "sideways" ? t("ed.l.sideways") : hint;
  return <PanelNote busy={ed.painting || reading} warning={!ed.painting && (lines.status === "none" || lines.status === "sideways")} text={text} idle={hint} />;
}

/** Stands on the keyboard while a line is typed anew. */
export function LineBar({ lines, bottom, onHeight }: { lines: Lines; bottom: number; onHeight: (h: number) => void }) {
  const { t } = useApp();
  const c = DARK_THEME.c;
  const grown = useGrowing(44, 118);
  const input = useRef<TextInputInstance>(null);
  const latest = useRef(lines);
  latest.current = lines;
  // Android's back button takes the keyboard away: that ends typing too.
  useEffect(() => {
    const focus = setTimeout(() => input.current?.focus(), 60);
    const sub = Keyboard.addListener("keyboardDidHide", () => latest.current.done());
    return () => {
      clearTimeout(focus);
      sub.remove();
    };
  }, []);
  const l = lines.now;
  if (!l) return null;
  const end = (how: () => void) => () => {
    how();
    Keyboard.dismiss();
  };
  return (
    <View onLayout={(e) => onHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", left: 0, right: 0, bottom, backgroundColor: camera.panel, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 8, paddingBottom: 8, gap: 6 }}>
      <View style={{ minHeight: 40, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 16, paddingRight: 12 }}>
        <Txt v="footnote" color={dimText} lines={1} style={{ flex: 1 }}>
          {t("ed.l.was", { text: l.text })}
        </Txt>
        <DarkChip icon="trash" label={t("ed.l.remove")} onPress={end(lines.remove)} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 6, paddingLeft: 6, paddingRight: 12 }}>
        <IconButton size={44} icon="close" color={onCamera} label={t("common.cancel")} onPress={end(lines.close)} />
        <TextInput
          ref={input}
          value={l.value}
          onChangeText={lines.type}
          multiline
          onContentSizeChange={grown.onContentSizeChange}
          submitBehavior="submit"
          returnKeyType="done"
          onSubmitEditing={end(lines.done)}
          accessibilityLabel={t("ed.lines")}
          selectionColor={c.primary}
          cursorColor={c.primary}
          keyboardAppearance="dark"
          style={[textStyle("body"), { flex: 1, ...grown.height, borderRadius: 14, backgroundColor: darkSurface, color: onCamera, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, lineHeight: undefined, textAlignVertical: "center" }]}
        />
        <Press accessibilityRole="button" accessibilityLabel={t("common.done")} onPress={end(lines.done)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", overflow: "hidden", marginLeft: 2 }}>
          <Icon name="check" size={24} color={c.onAccent} />
        </Press>
      </View>
      {l.value.trim() === "" ? (
        <Txt v="caption" color={alpha(onCamera, 0.7)} style={{ paddingHorizontal: 16 }}>
          {t("ed.l.empty")}
        </Txt>
      ) : null}
    </View>
  );
}
