/**
 * 消除: what the finger paints over, boxes or taps goes off the page as soon as the finger is lifted.
 * There is no button to confirm it; "undo" brings it back. The next stroke need not wait for the last.
 */
import type { MaskDrawing } from "@freedomscan/studio/types";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { markNames, noMarks, withoutMarks } from "../../lib/mask.ts";
import { engine } from "../../native/engine/index.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { DarkSwitch, dimText } from "../dark.tsx";
import { ActivityIndicator } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { DARK_THEME, onCamera } from "../theme.ts";
import { EditSlider, PanelRow } from "./controls.tsx";
import { oneOf, useFinger, within } from "./panels.tsx";
import type { Editor } from "./use-editor.ts";

export interface Eraser {
  /** What is veiled on the page: marks whose ink is not gone yet. */
  mask: MaskDrawing | undefined;
  /** The canvas' `mask` event. */
  onMask(m: MaskDrawing): void;
  /** Said for a moment after a mark that hit nothing. */
  missed: boolean;
}

/** How long the canvas may still report a mark that is done. */
const ECHO = 1500;

export function useEraser(ed: Editor | null | undefined, onError: (e: unknown) => void): Eraser {
  const [mask, setMask] = useState<MaskDrawing | undefined>();
  const [missed, setMissed] = useState(0);
  const running = useRef(new Set<string>());
  const over = useRef(new Set<string>());
  const page = ed?.page.key;
  // Marks belong to the page they were made on; what was begun there goes on.
  useEffect(() => setMask(undefined), [page]);
  useEffect(() => () => void engine.call("erase.forget", undefined).catch(() => undefined), []);
  useEffect(() => {
    if (missed === 0) return;
    const timer = setTimeout(() => setMissed(0), 3200);
    return () => clearTimeout(timer);
  }, [missed]);

  const onMask = (reported: MaskDrawing) => {
    if (!ed) return;
    const open = withoutMarks(reported, over.current);
    setMask(open);
    const fresh = withoutMarks(open, running.current);
    if (noMarks(fresh)) return;
    setMissed(0);
    const names = markNames(fresh);
    for (const n of names) running.current.add(n);
    ed.paint(
      async (from, signal) => {
        const r = await engine.call("erase.page", { uri: from.uri, mask: fresh }, { lane: "ui", signal });
        // What is left on the page is read again when somebody needs it.
        return r.changed ? { image: { uri: r.uri, width: r.width, height: r.height }, text: null } : null;
      },
      (r) => {
        const done = new Set(names);
        for (const n of names) {
          running.current.delete(n);
          over.current.add(n);
        }
        setTimeout(() => names.forEach((n) => over.current.delete(n)), ECHO);
        setMask((m) => m && withoutMarks(m, done));
        if (r.end === "same") setMissed((n) => n + 1);
        else if (r.end === "failed") onError(r.error);
      },
    );
  };
  return { mask: noMarks(mask) ? undefined : mask, onMask, missed: missed > 0 };
}

export function ErasePanel({ ed, eraser }: { ed: Editor; eraser: Eraser }) {
  const { t } = useApp();
  const [kind, setKind] = usePref<string>("edit.eraseWith", "brush", oneOf("brush", "box"));
  const [width, setWidth] = usePref<number>("edit.eraseWidth", 30, within(10, 90));
  useFinger(ed, kind === "box" ? { tool: "mask-box" } : { tool: "mask-brush", width });
  return (
    <View>
      <PanelRow>
        <DarkSwitch
          value={kind}
          onChange={setKind}
          options={[
            { value: "brush", label: t("ed.e.brush") },
            { value: "box", label: t("ed.e.box") },
          ]}
        />
        {kind === "brush" ? <EditSlider label={t("ed.width")} icon="shapeLine" min={10} max={90} step={2} value={width} onChange={setWidth} /> : null}
      </PanelRow>
      <PanelNote busy={ed.painting} warning={eraser.missed && !ed.painting} text={ed.painting ? t("ed.e.busy") : eraser.missed ? t("ed.e.none") : t(kind === "box" ? "ed.e.hint.box" : "ed.e.hint.brush")} idle={t(kind === "box" ? "ed.e.hint.box" : "ed.e.hint.brush")} />
    </View>
  );
}

/**
 * The line of words at the bottom of a panel. Work that takes a moment shows only when it is one:
 * until then `idle` stays, so that nothing flickers.
 */
export function PanelNote({ text, idle, busy, warning }: { text: string; idle: string; busy: boolean; warning?: boolean }) {
  const c = DARK_THEME.c;
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!busy) return setLong(false);
    const timer = setTimeout(() => setLong(true), 450);
    return () => clearTimeout(timer);
  }, [busy]);
  const quiet = busy && !long;
  return (
    <View accessibilityLiveRegion="polite" style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 6 }}>
      {busy && long ? <ActivityIndicator size="small" color={onCamera} /> : warning ? <Icon name="info" size={17} color={c.warning} /> : null}
      <Txt v="footnote" color={quiet || (!busy && !warning) ? dimText : onCamera} style={{ flex: 1 }}>
        {quiet ? idle : text}
      </Txt>
    </View>
  );
}
