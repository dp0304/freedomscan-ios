/**
 * Marking a worksheet: signs on the page, the score, wrong questions into the mistake notebook. Sums
 * are judged on the phone at once, a tap marks a question by hand, an AI can do the rest.
 */
import type { AiProblem } from "@freedomscan/ai";
import { gradeArithmetic, type GradeItem } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DocumentRecord } from "../../../src/lib/library/types.ts";
import { frameAt } from "../../../src/lib/study/frames.ts";
import { countable, markAt, markByHand, marksOf, nextVerdict, settle, tally, type Mark } from "../../../src/lib/study/marks.ts";
import { questionBlocks } from "../../../src/lib/study/questions.ts";
import { aiPages, source, useAi } from "../../../src/native/ai.ts";
import { useDocs, type DocState, type PageState } from "../../../src/native/docs.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { addWrong, saveMarked } from "../../../src/native/grade.ts";
import { gradeNotes, keepGradeNotes, type GradeNotes } from "../../../src/native/grade-notes.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocText } from "../../../src/state/doc-text.ts";
import { useDocument, usePageUri } from "../../../src/state/docs.ts";
import { AiOffer, AiProblemCard, AiWorking, problemOf } from "../../../src/ui/ai.tsx";
import { useColumn } from "../../../src/ui/column.tsx";
import { TextSheet } from "../../../src/ui/edit-sheets.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Icon } from "../../../src/ui/icons.tsx";
import { Button, Segmented, Sheet, Txt } from "../../../src/ui/kit.tsx";
import { BarPill, goBack, NavBar } from "../../../src/ui/nav-bar.tsx";
import { Press } from "../../../src/ui/press.tsx";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { MarkList, MarkOverlay, MarkSheet, ScoreRow } from "../../../src/ui/study/marks.tsx";
import { alpha, radius, useTheme } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";
import { ZoomPager, ZoomPaper } from "../../../src/ui/zoom.tsx";

export default function Grade() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useApp();
  const { c } = useTheme();
  const open = useDocument(id);
  const [notes, setNotes] = useState<GradeNotes | null>(null);
  useEffect(() => {
    if (open === null) goBack();
  }, [open === null]);
  useEffect(() => {
    let alive = true;
    void gradeNotes(id).then((n) => alive && setNotes(n));
    return () => {
      alive = false;
    };
  }, [id]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      {open && notes && open.state.pages.length > 0 ? <Grading key={id} doc={open.doc} state={open.state} before={notes} /> : <NavBar title={t("aix.grade.title")} />}
    </View>
  );
}

const aspectOf = (p: PageState) => p.width / Math.max(1, p.height);
/** Pictures sent together: more would only fill the memory. */
const AT_ONCE = 4;

function Grading({ doc, state, before }: { doc: DocumentRecord; state: DocState; before: GradeNotes }) {
  const app = useApp();
  const { t, i18n, locale } = app;
  const { c, shadow, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const docs = useDocs();
  const ai = useAi();
  const { pages } = state;
  const text = useDocText(doc.id, state);
  const [at, setAt] = useState(0);
  const index = Math.min(at, pages.length - 1);
  const page = pages[index]!;
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [notes, setNotes] = useState(before);
  useEffect(() => keepGradeNotes(doc.id, notes), [notes]);
  const [blocks, setBlocks] = useState<ReadonlyMap<string, Box[]>>(new Map());
  const [list, setList] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const [marking, setMarking] = useState<{ done: number; total: number } | null>(null);
  const [adding, setAdding] = useState<{ value: number; ids: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [copy, setCopy] = useState<{ id: string; marks: readonly Mark[] } | null>(null);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => () => stopper.current?.abort(), []);

  // What the phone knows by itself -----------------------------------------------------------------
  const rules = useMemo(() => {
    const by = new Map<string, GradeItem[]>();
    for (const i of countable(gradeArithmetic(text.pages.map((p) => p.core), { locale }).items)) {
      const key = pages[i.page - 1]?.key;
      if (key) by.set(key, [...(by.get(key) ?? []), i]);
    }
    return by;
  }, [text.pages, locale]);
  const marks = useMemo(
    () =>
      pages.flatMap((p) => {
        const said = notes.ai.get(p.key);
        return settle(marksOf(said ?? rules.get(p.key) ?? [], p.key, aspectOf(p), said ? "ai" : "rule"), notes.hand.filter((h) => h.key === p.key));
      }),
    [pages, rules, notes],
  );

  // Questions to tap on: from the text, else from the ink.
  const pageText = text.pages.find((p) => p.key === page.key);
  useEffect(() => {
    if (blocks.has(page.key) || !pageText) return;
    const stop = new AbortController();
    void (async () => {
      let found = questionBlocks(pageText.core.lines).map((b) => b.box);
      if (found.length === 0) {
        const { uri } = await docs.ensurePageImage(doc.id, page.key);
        found = (await engine.call("study.blocks", { uri }, { signal: stop.signal })).blocks;
      }
      if (!stop.signal.aborted) setBlocks((b) => new Map(b).set(page.key, found));
    })().catch(() => undefined);
    return () => stop.abort();
  }, [page.key, pageText !== undefined]);

  // Marks by hand ----------------------------------------------------------------------------------
  const change = (m: Mark, patch: Partial<Mark>) => setNotes((n) => ({ ...n, hand: [...n.hand.filter((h) => h.id !== m.id), { ...m, ...patch, by: "hand" }] }));
  const forget = (m: Mark) => {
    // A machine's mark stays covered, otherwise it would come back.
    if (m.id.startsWith("hand-")) setNotes((n) => ({ ...n, hand: n.hand.filter((h) => h.id !== m.id) }));
    else change(m, { verdict: "none" });
  };
  const tapped = useCallback(
    (p: PageState, x: number, y: number) => {
      void Haptics.selectionAsync().catch(() => undefined);
      const aspect = aspectOf(p);
      const hit = markAt(marks.filter((m) => m.key === p.key), x, y, aspect);
      if (hit && !(hit.id.startsWith("hand-") && !hit.correct)) return setOpenId(hit.id);
      if (hit) {
        const next = nextVerdict(hit.verdict);
        return next === "none" ? forget(hit) : change(hit, { verdict: next });
      }
      const block = frameAt((blocks.get(p.key) ?? []).map((box) => ({ box })), x, y, { x: 0.01, y: 0.006 });
      setNotes((n) => ({ ...n, hand: [...n.hand, markByHand(`hand-${Date.now().toString(36)}`, p.key, [x, y], block?.box ?? null, aspect)] }));
    },
    [marks, blocks],
  );

  // Marks by AI ------------------------------------------------------------------------------------
  const grade = async (keys: string[], answers: string) => {
    setAsking(false);
    setProblem(null);
    const stop = new AbortController();
    stopper.current = stop;
    setMarking({ done: 0, total: keys.length });
    const chosen = keys.map((key) => ({ key, page: pages.findIndex((p) => p.key === key) + 1 }));
    const subject = doc.meta.fields.find((f) => f.key === "subject")?.value;
    let done = 0;
    let found = 0;
    try {
      for (let i = 0; i < chosen.length && !stop.signal.aborted; i += AT_ONCE) {
        const part = chosen.slice(i, i + AT_ONCE);
        const images = await aiPages(doc.id, part, stop.signal);
        const words = text.pages.filter((p) => p.text.trim() && part.some((x) => x.key === p.key)).map((p) => p.core);
        const take = (items: readonly GradeItem[], end: boolean) => {
          setNotes((n) => {
            const next = new Map(n.ai);
            for (const p of part) {
              const mine = items.filter((x) => x.page === p.page);
              if (end || mine.length > 0) next.set(p.key, mine);
            }
            return { ...n, ai: next };
          });
        };
        const r = await ai.run(
          "grade",
          { images, ...(words.length ? { pages: words, sums: part.flatMap((p) => rules.get(p.key) ?? []) } : {}), ...(typeof subject === "string" && subject ? { subject } : {}), ...(answers.trim() ? { answers } : {}), sources: [source(doc)] },
          { signal: stop.signal, consentSensitive: i > 0, onPartial: (p) => take(p.items, false), onProgress: (d) => setMarking({ done: done + d, total: keys.length }) },
        );
        if (!r) return;
        take(r.items, true);
        found += r.items.length;
        done += part.length;
        setMarking({ done, total: keys.length });
      }
      if (found === 0 && !stop.signal.aborted) toast(t("aix.grade.ai.none"));
    } catch (e) {
      const p = problemOf(e, t);
      if (!p || stop.signal.aborted) return;
      setProblem(p);
      setAsking(true);
    } finally {
      if (stopper.current === stop) stopper.current = null;
      setMarking(null);
    }
  };

  // What comes of it -------------------------------------------------------------------------------
  const wrong = marks.filter((m) => m.verdict === "wrong" && m.box && !notes.added.has(m.id));
  const add = async (which: readonly Mark[]) => {
    const stop = new AbortController();
    stopper.current = stop;
    setAdding({ value: 0, ids: which.map((m) => m.id) });
    let n = 0;
    try {
      await addWrong(app, doc, state, which, {
        signal: stop.signal,
        onProgress: (value) => setAdding((a) => a && { ...a, value }),
        done: (id) => (n++, setNotes((o) => ({ ...o, added: new Set(o.added).add(id) }))),
      });
    } catch (e) {
      if (!stop.signal.aborted) toastError(t, e);
    } finally {
      setAdding(null);
      if (n > 0) toast(t("aix.grade.added", { count: n }), { tone: "success", action: { label: t("common.open"), onPress: () => router.push("/tools/mistakes" as never) } });
    }
  };
  const n = tally(marks);
  const save = async () => {
    setSaving(true);
    try {
      const made = await saveMarked(app, doc, state, marks, { title: t("aix.grade.copy", { title: doc.title }), ...(n.judged > 0 ? { score: `${n.right}/${n.judged}` } : {}) });
      setCopy({ id: made.id, marks });
      toast(t("aix.grade.saved"), { tone: "success", action: { label: t("common.open"), onPress: () => router.push(`/document/${made.id}` as never) } });
    } catch (e) {
      toastError(t, e);
    } finally {
      setSaving(false);
    }
  };

  const allowed = ai.features.grade;
  const opened = marks.find((m) => m.id === openId) ?? null;
  const some = marks.length > 0;
  const saved = copy?.marks === marks;
  const note = notes.ai.size > 0 ? t(text.hasText ? "aix.grade.ai.note" : "aix.grade.ai.rough") : rules.size > 0 ? t("aix.grade.local.note") : undefined;
  const saveButton = (kind: "secondary" | "hero") => (
    <Button key="save" kind={kind} icon={saved ? "eye" : "copy"} title={t(saved ? "aix.grade.open" : "aix.grade.save")} loading={saving} onPress={() => (saved && copy ? router.push(`/document/${copy.id}` as never) : void save())} style={{ flex: 1 }} />
  );
  return (
    <>
      <NavBar
        title={t("aix.grade.title")}
        subtitle={pages.length > 1 ? `${doc.title} · ${t("common.pageOf", { page: index + 1, total: pages.length })}` : doc.title}
        actions={allowed && some && !marking ? <BarPill icon="sparkle" title={t("aix.grade.ai")} onPress={() => setAsking(true)} /> : null}
      />
      <View style={{ flex: 1 }} onLayout={(e) => setRoom({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
        {room.w > 0 ? (
          <ZoomPager
            items={pages}
            index={index}
            onIndex={setAt}
            width={room.w}
            height={room.h}
            render={(p, i, more) => (
              <PageView
                docId={doc.id}
                page={p}
                width={room.w}
                height={room.h}
                active={more.active}
                onZoomed={more.onZoomed}
                marks={marks}
                blocks={some ? [] : (blocks.get(p.key) ?? [])}
                onTapAt={(x, y) => tapped(p, x, y)}
                label={t("common.pageOf", { page: i + 1, total: pages.length })}
              />
            )}
          />
        ) : null}
      </View>
      <View style={{ backgroundColor: c.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.06)" : shadow.md, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 12), paddingHorizontal: side, gap: 10 }}>
        {marking ? (
          <View style={{ paddingHorizontal: 8 }}>
            <AiWorking flat text={marking.total > 1 ? t("aix.grade.ai.busy", { done: i18n.number(Math.min(marking.done + 1, marking.total)), total: i18n.number(marking.total) }) : t("aix.grade.ai.busy.one")} onStop={() => stopper.current?.abort()} />
          </View>
        ) : some ? (
          <ScoreRow marks={marks} note={note} onPress={() => setList(true)} />
        ) : (
          <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 20 }}>
            <Icon name="target" size={20} color={c.textTertiary} />
            <Txt v="callout" color={c.textSecondary} style={{ flexShrink: 1 }}>
              {t("aix.grade.hint")}
            </Txt>
          </View>
        )}
        <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 16 }}>
          {!some ? (
            allowed && !marking ? <Button kind="hero" icon="sparkle" title={t("aix.grade.ai")} onPress={() => setAsking(true)} style={{ flex: 1 }} /> : null
          ) : wrong.length > 0 ? (
            <>
              {saveButton("secondary")}
              <Button kind="hero" icon="mistakeBook" title={t("aix.grade.toMistakes", { count: wrong.length })} disabled={marking !== null} onPress={() => void add(wrong)} style={{ flex: 1.25 }} />
            </>
          ) : (
            saveButton("hero")
          )}
        </View>
      </View>

      <MarkList
        docId={doc.id}
        visible={list}
        marks={marks}
        pages={pages}
        onClose={() => setList(false)}
        onPick={(m) => {
          setList(false);
          setAt(Math.max(0, pages.findIndex((p) => p.key === m.key)));
          setOpenId(m.id);
        }}
      />
      <MarkSheet
        docId={doc.id}
        state={state}
        mark={opened}
        added={opened !== null && notes.added.has(opened.id)}
        adding={opened !== null && adding?.ids.includes(opened.id) === true}
        onClose={() => setOpenId(null)}
        onChange={(patch) => opened && change(opened, patch)}
        onRemove={() => (setOpenId(null), opened && forget(opened))}
        onAdd={() => opened && void add([opened])}
      />
      <AskSheet
        visible={asking}
        problem={problem}
        pages={pages}
        current={page.key}
        connected={ai.account !== null}
        onClose={() => (setAsking(false), setProblem(null))}
        onStart={(keys, answers) => void grade(keys, answers)}
        onHandOff={async (answers) => {
          try {
            await ai.handOff("grade", { images: await aiPages(doc.id, [{ key: page.key, page: index + 1 }]), ...(answers.trim() ? { answers } : {}), sources: [source(doc)] });
          } catch (e) {
            toastError(t, e);
          }
        }}
      />
      <BusyOverlay visible={adding !== null && adding.ids.length > 1} art="mistakes" title={t("aix.grade.adding")} value={adding?.value ?? null} cancelLabel={t("common.cancel")} onCancel={() => stopper.current?.abort()} />
    </>
  );
}

function PageView({ docId, page, width, height, active, onZoomed, marks, blocks, onTapAt, label }: { docId: string; page: PageState; width: number; height: number; active: boolean; onZoomed: (z: boolean) => void; marks: readonly Mark[]; blocks: readonly Box[]; onTapAt: (x: number, y: number) => void; label: string }) {
  const docs = useDocs();
  const { c } = useTheme();
  const uri = usePageUri(docId, page, "image");
  const mine = marks.filter((m) => m.key === page.key);
  return (
    <ZoomPaper
      uri={uri}
      placeholder={page.thumb ? docs.uri(page.thumb) : null}
      aspect={aspectOf(page)}
      width={width}
      height={height}
      pad={PAD}
      onTapAt={onTapAt}
      onZoomed={active ? onZoomed : undefined}
      resetKey={active}
      seed={page.key}
      accessibilityLabel={label}
      overlay={({ w, h }) => (
        <>
          {blocks.map((b, i) => (
            <View key={i} style={{ position: "absolute", left: b[0] * w, top: b[1] * h, width: (b[2] - b[0]) * w, height: (b[3] - b[1]) * h, borderRadius: 5, backgroundColor: alpha(c.primary, 0.09) }} />
          ))}
          <MarkOverlay marks={mine} w={w} h={h} />
        </>
      )}
    />
  );
}
const PAD = { top: 8, bottom: 14, left: 14, right: 14 };

/** Before the AI looks: which pages, and an answer key when there is one. */
function AskSheet({ visible, problem, pages, current, connected, onStart, onHandOff, onClose }: { visible: boolean; problem: AiProblem | null; pages: readonly PageState[]; current: string; connected: boolean; onStart: (keys: string[], answers: string) => void; onHandOff: (answers: string) => Promise<void>; onClose: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const [which, setWhich] = useState<"one" | "all">("all");
  const [answers, setAnswers] = useState("");
  const [typing, setTyping] = useState(false);
  const [handing, setHanding] = useState(false);
  const start = () => onStart(which === "one" ? [current] : pages.map((p) => p.key), answers);
  return (
    <>
      <Sheet visible={visible && !typing} onClose={onClose} title={t("aix.grade.ai")} closeLabel={t("common.close")} footer={connected ? <Button kind="hero" icon="sparkle" title={t("aix.grade.ai.go")} onPress={start} /> : null}>
        {problem ? <AiProblemCard problem={problem} /> : null}
        {connected && pages.length > 1 ? (
          <Segmented
            options={[
              { value: "one", label: t("aix.grade.ai.this") },
              { value: "all", label: t("aix.grade.ai.all", { count: i18n.number(pages.length) }) },
            ]}
            value={which}
            onChange={setWhich}
          />
        ) : null}
        <Press accessibilityRole="button" onPress={() => setTyping(true)} feedback="highlight" style={{ minHeight: 60, borderRadius: radius.lg, backgroundColor: c.bgSecondary, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Icon name={answers ? "checkCircle" : "list"} size={22} color={answers ? c.success : c.textSecondary} />
          <View style={{ flex: 1, gap: 1 }}>
            <Txt v="subhead" weight="600">
              {t("aix.grade.ai.key")}
            </Txt>
            <Txt v="footnote" color={c.textSecondary} lines={1}>
              {answers ? answers.replace(/\s+/g, " ") : t("aix.grade.ai.key.d")}
            </Txt>
          </View>
          <Icon name="edit" size={18} color={c.textTertiary} />
        </Press>
        {connected ? null : (
          <AiOffer
            title={t("aix.grade.offer")}
            text={t("aix.grade.offer.d")}
            handing={handing}
            onHandOff={async () => {
              setHanding(true);
              await onHandOff(answers);
              setHanding(false);
            }}
          />
        )}
      </Sheet>
      <TextSheet visible={typing} title={t("aix.grade.ai.key")} initial={answers} multiline allowEmpty placeholder={t("aix.grade.ai.key.ph")} saveLabel={t("common.done")} onClose={() => setTyping(false)} onSave={setAnswers} />
    </>
  );
}
