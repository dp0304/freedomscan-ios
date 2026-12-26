/**
 * Putting questions of a page into the mistake notebook: tap the wrong ones, adjust their frames, or
 * draw one around a question nobody found. The handwriting is taken off by itself; the page as it was
 * handed in is kept with it.
 */
import { solveArithmetic } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { Image } from "expo-image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { framesWith, textIn } from "../../lib/study/mistakes.ts";
import { questionBlocks, type TextLine } from "../../lib/study/questions.ts";
import { engine, isCancelled } from "../../native/engine/index.ts";
import { addMistake, cutQuestions, type Picture } from "../../native/mistakes.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { useColumn } from "../column.tsx";
import { toastError } from "../errors.ts";
import { FramePicker, type PickFrame } from "../frame-picker.tsx";
import { Icon } from "../icons.tsx";
import { Button, Txt } from "../kit.tsx";
import { goBack, NavBar } from "../nav-bar.tsx";
import { BusyOverlay } from "../progress.tsx";
import { radius, useTheme } from "../theme.ts";
import { AboutPills, type About } from "./about.tsx";

export interface CollectPage {
  key: string;
  /** Its picture. */
  load: () => Promise<string>;
  /** What was read on it; undefined while that is not known yet. */
  lines?: readonly TextLine[];
  /** Questions already marked as wrong. */
  wrong?: readonly Box[];
}
interface Sheet {
  photo: Picture;
  frames: PickFrame[];
  /** The user changed something: found frames no longer replace these. */
  touched: boolean;
}

export function Collect({ title, subtitle, pages, current, strip, subject, source, onBack = goBack, onDone }: { title: string; subtitle?: string; pages: readonly CollectPage[]; /** Key of the page in view. */ current: string; strip?: ReactNode; subject?: string; /** Where the questions are from, for a page. */ source?: (key: string) => string; onBack?: () => void; onDone: (count: number) => void }) {
  const app = useApp();
  const { t, locale, profile } = app;
  const { c, shadow, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const [sheets, setSheets] = useState<ReadonlyMap<string, Sheet>>(new Map());
  const [active, setActive] = useState<string | null>(null);
  const [last, setLast] = usePref<string>("mistakes.subject", "");
  const [about, setAbout] = useState<About>({ subject: subject || last, cause: null, points: [] });
  const [busy, setBusy] = useState<number | null>(null);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => () => stopper.current?.abort(), []);

  const page = pages.find((p) => p.key === current);
  const sheet = sheets.get(current);
  const change = (key: string, fn: (s: Sheet) => Sheet) => setSheets((all) => (all.has(key) ? new Map(all).set(key, fn(all.get(key)!)) : all));

  // The picture and its questions at once; better frames when the text is there.
  useEffect(() => {
    if (!page) return;
    setActive(null);
    const words = questionBlocks(page.lines ?? []);
    if (sheets.has(page.key) && words.length === 0) return;
    const stop = new AbortController();
    const frames = (found: { box: Box; number?: string }[], from: string): PickFrame[] => framesWith(found, page.wrong ?? []).map((f, i) => ({ id: `${page.key}-${from}-${i}`, box: f.box, on: f.on, ...(f.number ? { label: f.number } : {}) }));
    void (async () => {
      try {
        const uri = await page.load();
        const ink = await engine.call("study.blocks", { uri }, { signal: stop.signal });
        if (stop.signal.aborted) return;
        const best = words.length ? frames(words, "text") : frames(ink.blocks.map((box) => ({ box })), "ink");
        setSheets((all) => (all.get(page.key)?.touched ? all : new Map(all).set(page.key, { photo: { uri, width: ink.width, height: ink.height }, frames: best, touched: false })));
      } catch (e) {
        if (!isCancelled(e) && !stop.signal.aborted) toastError(t, e);
      }
    })();
    return () => stop.abort();
  }, [current, (page?.lines?.length ?? 0) > 0]);

  const set = (id: string, patch: Partial<PickFrame>) => change(current, (s) => ({ ...s, touched: true, frames: s.frames.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  const pick = (id: string) => {
    const f = sheet?.frames.find((x) => x.id === id);
    if (!f) return;
    // Frames drawn by hand disappear when they are not wanted.
    if (f.on && id.includes("-own-")) change(current, (s) => ({ ...s, frames: s.frames.filter((x) => x.id !== id) }));
    else set(id, { on: !f.on });
    setActive(f.on ? null : id);
  };
  const draw = (box: Box) => {
    const id = `${current}-own-${Date.now().toString(36)}`;
    change(current, (s) => ({ ...s, touched: true, frames: [...s.frames, { id, box, on: true }] }));
    setActive(id);
  };
  const chosen = [...sheets].flatMap(([key, s]) => s.frames.filter((f) => f.on).map((f) => ({ key, f })));
  const allOn = sheet !== undefined && sheet.frames.length > 0 && sheet.frames.every((f) => f.on);

  const add = async () => {
    const stop = new AbortController();
    stopper.current = stop;
    setBusy(0);
    const done = new Set<string>();
    try {
      for (const [key, s] of sheets) {
        const on = s.frames.filter((f) => f.on);
        if (on.length === 0) continue;
        const cuts = await cutQuestions(s.photo.uri, on.map((f) => ({ id: f.id, box: f.box })), { clean: true, signal: stop.signal });
        const lines = pages.find((p) => p.key === key)?.lines ?? [];
        for (const f of on) {
          stop.signal.throwIfAborted();
          const cut = cuts.find((x) => x.id === f.id);
          if (!cut) continue;
          const question = textIn(lines, f.box);
          const sum = profile.edition === "cn" ? null : solveArithmetic(question, { locale });
          await addMistake(app, { original: cut.original, clean: cut.clean, subject: about.subject, points: about.points, question, answer: sum?.answer ?? "", ...(about.cause ? { cause: about.cause } : {}), source: source?.(key) ?? "" });
          done.add(f.id);
          setBusy(done.size / chosen.length);
        }
      }
    } catch (e) {
      if (!stop.signal.aborted && !isCancelled(e)) toastError(t, e);
    } finally {
      setBusy(null);
      stopper.current = null;
    }
    if (done.size === 0) return;
    if (about.subject !== last) setLast(about.subject);
    // What is in the notebook is no longer chosen, also when it was stopped in the middle.
    setSheets((all) => new Map([...all].map(([k, s]) => [k, { ...s, frames: s.frames.map((f) => (done.has(f.id) ? { ...f, on: false } : f)) }])));
    setActive(null);
    onDone(done.size);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar
        title={title}
        subtitle={subtitle}
        onBack={onBack}
        actions={
          sheet && sheet.frames.length > 1 ? (
            <Button kind="text" size="sm" title={t(allOn ? "aix.mis.pick.none" : "common.selectAll")} onPress={() => (setActive(null), change(current, (s) => ({ ...s, touched: true, frames: s.frames.map((f) => ({ ...f, on: !allOn })) })))} />
          ) : null
        }
      />
      {strip ? <View style={{ paddingBottom: 8 }}>{strip}</View> : null}
      <View style={{ flex: 1 }}>
        {sheet ? <FramePicker key={current} photo={sheet.photo} frames={sheet.frames} active={active} onPick={pick} onFrame={(id, box) => set(id, { box, on: true })} onDraw={draw} label={subtitle ?? title} /> : page ? <Waiting page={page} /> : null}
      </View>
      <View style={{ backgroundColor: c.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.06)" : shadow.md, paddingHorizontal: 16 + side, paddingTop: 14, paddingBottom: Math.max(insets.bottom, 12), gap: 14 }}>
        {chosen.length > 0 ? (
          <AboutPills center value={about} onChange={(p) => setAbout((a) => ({ ...a, ...p }))} />
        ) : (
          <View style={{ minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <Icon name="target" size={20} color={c.textTertiary} />
            <Txt v="callout" color={c.textSecondary} style={{ flexShrink: 1 }}>
              {t(sheet && sheet.frames.length === 0 ? "aix.mis.pick.draw" : "aix.mis.pick.hint")}
            </Txt>
          </View>
        )}
        <Button kind="hero" icon="mistakeBook" title={chosen.length > 0 ? t("aix.grade.toMistakes", { count: chosen.length }) : t("aix.solve.save")} disabled={chosen.length === 0} onPress={() => void add()} />
      </View>
      <BusyOverlay visible={busy !== null} art="mistakes" title={t("aix.grade.adding")} value={busy || null} cancelLabel={t("common.cancel")} onCancel={() => stopper.current?.abort()} />
    </View>
  );
}

/** The page itself, while its questions are looked for. */
function Waiting({ page }: { page: CollectPage }) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void page.load().then((u) => alive && setUri(u), () => undefined);
    return () => {
      alive = false;
    };
  }, [page.key]);
  return uri ? <Image source={{ uri }} style={{ flex: 1, margin: 14 }} contentFit="contain" /> : null;
}
