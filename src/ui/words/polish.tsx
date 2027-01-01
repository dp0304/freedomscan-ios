/** 潤色: the text in another tone, with every change to be seen and lost or new numbers pointed out. */
import type { AiProblem, PolishResult, PolishTone } from "@freedomscan/ai";
import { applyEdits, diffText, proofread, type DiffPart, type ProofKind } from "@freedomscan/core";
import { router, useIsFocused } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { source, useAi } from "../../native/ai.ts";
import { keepMarkdown } from "../../native/text-doc.ts";
import { useApp } from "../../state/app.tsx";
import { useDocText } from "../../state/doc-text.ts";
import type { OpenDocument } from "../../state/docs.ts";
import { usePref } from "../../state/prefs.ts";
import { AiNote, AiOffer, AiProblemCard, AiWorking, problemOf } from "../ai.tsx";
import { useColumn } from "../column.tsx";
import { copyWords } from "../copy.ts";
import { TextSheet } from "../edit-sheets.tsx";
import { toastError } from "../errors.ts";
import { Surface, Text } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { NoText } from "../read/no-text.tsx";
import { BottomBar, Button, Chip, ChipRow, Segmented, Txt } from "../kit.tsx";
import { BarPill, NavBar } from "../nav-bar.tsx";
import { PageChoice } from "../page-choice.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { useMarks } from "./marks.ts";
import { toast } from "../toast.tsx";

const TONES = ["neutral", "formal", "friendly", "concise", "business", "academic", "simple"] as const satisfies readonly PolishTone[];
const isTone = (v: unknown): v is PolishTone => TONES.includes(v as PolishTone);
/** What can be put right without understanding the text. */
const TIDY: ProofKind[] = ["typo", "wrong_char", "punctuation", "repeated", "width", "script"];
/** Longer texts wait for a choice of pages, or for a tap: they cost the person's own money. */
const BY_ITSELF = 9000;

type Look = "changes" | "new" | "old";
type Run = { state: "running" | "done" | "stopped"; key: string; result: PolishResult | null; notice?: string } | { state: "failed"; key: string; problem: AiProblem };

export function Polish({ open }: { open: OpenDocument }) {
  const { doc, state } = open;
  const app = useApp();
  const { t, i18n, locale, region } = app;
  const { c, shadow } = useTheme();
  const { side } = useColumn();
  const ai = useAi();
  const text = useDocText(doc.id, state);
  const [tone, setTone] = usePref<PolishTone>("polish.tone", "neutral", isTone);
  const [wish, setWish] = useState("");
  const [wishing, setWishing] = useState(false);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [wantedLook, setLook] = useState<Look | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [keeping, setKeeping] = useState(false);
  // Going back to a tone that was tried shows it at once.
  const tried = useRef(new Map<string, { result: PolishResult; notice?: string }>());

  const written = text.pages.filter((p) => p.text.trim());
  const pages = chosen ? written.filter((p) => chosen.includes(p.key)) : written;
  const old = pages.map((p) => p.text.trim()).join("\n\n");
  const input = { text: old, tone, ...(wish ? { wish } : {}), sources: [source(doc)] };
  const key = JSON.stringify([tone, wish, pages.map((p) => p.key)]);

  const tidy = useMemo(() => {
    if (ai.account || text.reading || !old) return null;
    const next = applyEdits(old, proofread(old, { locale, region, kinds: TIDY }).edits);
    return { text: next, diff: diffText(old, next) };
  }, [ai.account !== null, text.reading, old, locale, region]);

  const start = async () => {
    const known = tried.current.get(key);
    if (known) return setRun({ state: "done", key, ...known });
    setRun({ state: "running", key, result: null });
    let partial: PolishResult | null = null;
    try {
      const r = await ai.run("polish", input, { onPartial: (p) => ((partial = p), setRun((x) => (x?.key === key ? { state: "running", key, result: p } : x))) });
      if (r) tried.current.set(key, { result: r, notice: r.meta.notice });
      setRun((x) => (x?.key !== key ? x : r ? { state: "done", key, result: r, notice: r.meta.notice } : { state: "stopped", key, result: partial }));
    } catch (e) {
      const problem = problemOf(e, t);
      setRun((x) => (x?.key !== key ? x : problem ? { state: "failed", key, problem } : { state: "stopped", key, result: partial }));
    }
  };
  // The first version is made by itself; a new tone or other pages make a new one.
  const waits = old.length > BY_ITSELF && chosen === null;
  // Not from behind the screen where the account is being connected.
  const front = useIsFocused();
  useEffect(() => {
    if (!front || text.reading || !old || !ai.account || waits) return;
    if (run?.key === key) return;
    ai.stop();
    void start();
  }, [front, key, text.reading, ai.account !== null, waits]);

  const result = run && run.state !== "failed" ? run.result : null;
  const working = run?.state === "running";
  const finished = run?.state === "done" && run.key === key && result ? result : null;
  const shown = finished?.text ?? (tidy && !ai.account ? tidy.text : null);
  const diff = finished?.diff ?? tidy?.diff ?? [];
  const changed = diff.some((p) => p.op !== "same");
  // A text that was written anew is one long struck-out piece in the comparison.
  const look = wantedLook ?? (keptShare(diff) < 0.4 ? "new" : "changes");
  const empty = !text.reading && written.length === 0;

  const bring = async () => {
    const r = await ai.answer("polish", input);
    if (r) setRun({ state: "done", key, result: r });
    return r !== null;
  };
  const copy = () => copyWords(shown ?? "", t("aix.hand.copied"));
  const keep = async () => {
    if (!shown) return;
    setKeeping(true);
    try {
      const saved = await keepMarkdown(app, shown.replace(/\n+/g, "\n\n").replace(/^(#|[-*+] )/gm, "\\$1"), { title: `${doc.title} ${t("aix.po.suffix")}`, type: doc.type, folder: { of: doc }, sensitive: doc.sensitivity === "sensitive" });
      toast(t("aix.po.kept"), { tone: "success", action: { label: t("common.open"), onPress: () => router.push(`/document/${saved.id}` as never) } });
    } catch (e) {
      toastError(t, e);
    } finally {
      setKeeping(false);
    }
  };

  const tones = (
    <ChipRow scroll>
      {TONES.map((x) => (
        <Chip key={x} label={t(`aix.po.tone.${x}`)} selected={tone === x} onPress={() => setTone(x)} />
      ))}
      <Chip icon="edit" label={wish || t("aix.po.wish")} selected={wish !== ""} onPress={() => setWishing(true)} />
    </ChipRow>
  );
  const subtitle = text.reading ? t("aix.ask.reading", { done: text.pages.length, total: text.total }) : old ? [doc.title, t("aix.ask.chars", { count: i18n.number(old.length) })].join(" · ") : doc.title;

  return (
    <>
      <NavBar
        title={t("tool2.polish")}
        subtitle={subtitle}
        busy={text.reading}
        actions={written.length > 1 ? <BarPill title={pages.length === written.length ? t("aix.po.pages.all") : t("common.pages", { count: pages.length })} onPress={() => setChoosing(true)} /> : undefined}
      />
      <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: 24, gap: 16 }}>
        {empty ? <NoText text={text} /> : null}
        {empty || (!ai.account && (text.reading || !old)) ? null : tones}
        {!ai.account && old && !text.reading && !finished ? (
          <AiOffer title={t("aix.po.offer", { tone: t(`aix.po.tone.${tone}`) })} text={t("aix.po.offer.d")} onHandOff={() => ai.handOff("polish", input)} onAnswer={bring} />
        ) : null}
        {waits && ai.account && !text.reading ? (
          <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 16, gap: 12 }}>
            <Txt v="callout">{t("aix.po.long", { count: i18n.number(old.length) })}</Txt>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button size="sm" kind="secondary" title={t("aix.po.long.pages")} onPress={() => setChoosing(true)} style={{ flex: 1 }} />
              <Button size="sm" kind="tonal" title={t("aix.po.long.all")} onPress={() => setChosen(written.map((p) => p.key))} style={{ flex: 1 }} />
            </View>
          </Surface>
        ) : null}
        {working && !result?.text ? <AiWorking text={t("aix.po.working")} onStop={ai.stop} /> : null}
        {run?.state === "failed" ? <AiProblemCard problem={run.problem} onRetry={() => void start()} /> : null}
        {run?.state === "stopped" && !result?.text ? <Button kind="tonal" icon="sparkle" title={t("aix.po.start")} onPress={() => void start()} /> : null}

        {finished && (finished.facts.missing.length > 0 || finished.facts.added.length > 0) ? <Facts facts={finished.facts} /> : null}
        {tidy && !ai.account && !finished ? (
          <Txt v="subhead" color={c.textSecondary} style={{ paddingHorizontal: 2 }}>
            {t(changed ? "aix.po.tidy" : "aix.po.tidy.none")}
          </Txt>
        ) : null}
        {shown !== null || result?.text ? (
          <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 16, gap: 14 }}>
            {shown !== null && changed ? (
              <Segmented<Look>
                value={look}
                onChange={setLook}
                options={[
                  { value: "changes", label: t("aix.po.look.changes") },
                  { value: "new", label: t("aix.po.look.new") },
                  { value: "old", label: t("aix.po.look.old") },
                ]}
              />
            ) : null}
            {shown === null ? (
              <Txt v="body" style={{ lineHeight: 28 }}>
                {result?.text}
              </Txt>
            ) : look === "changes" && changed ? (
              <Changes diff={diff} />
            ) : (
              <Txt v="body" style={{ lineHeight: 28 }} selectable>
                {look === "old" ? old : shown}
              </Txt>
            )}
            {working ? <AiWorking flat text={t("aix.po.working")} onStop={ai.stop} /> : null}
            {run?.state === "stopped" ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                <Icon name="stop" size={16} color={c.textTertiary} />
                <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
                  {t("aix.ask.stopped")}
                </Txt>
                <Button size="sm" kind="text" title={t("common.retry")} onPress={() => void start()} />
              </View>
            ) : null}
            {finished ? <AiNote text={run?.state === "done" ? run.notice : undefined} /> : null}
          </Surface>
        ) : null}
      </ScrollView>
      {shown !== null ? (
        <BottomBar>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="secondary" title={t("aix.po.keep")} loading={keeping} onPress={() => void keep()} style={{ flex: 1 }} />
            <Button icon="copy" title={t("aix.po.copy")} onPress={() => void copy()} style={{ flex: 1 }} />
          </View>
        </BottomBar>
      ) : null}
      <TextSheet visible={wishing} title={t("aix.po.wish")} initial={wish} placeholder={t("aix.po.wish.eg")} multiline allowEmpty onClose={() => setWishing(false)} onSave={(v) => (setWishing(false), setWish(v.trim()))} />
      <PageChoice visible={choosing} docId={doc.id} pages={state.pages.filter((p) => written.some((w) => w.key === p.key))} value={pages.map((p) => p.key)} onDone={setChosen} onClose={() => setChoosing(false)} />
    </>
  );
}

/** How much of the longer text stayed as it was, 0..1. */
function keptShare(diff: readonly DiffPart[]): number {
  const n = { same: 0, ins: 0, del: 0 };
  for (const p of diff) n[p.op] += p.text.length;
  return n.same / Math.max(1, n.same + Math.max(n.ins, n.del));
}

function Changes({ diff }: { diff: readonly DiffPart[] }) {
  const { gone, fresh } = useMarks();
  return (
    <Txt v="body" style={{ lineHeight: 28 }} selectable>
      {diff.map((p, i) =>
        p.op === "same" ? (
          p.text
        ) : (
          <Text key={i} style={p.op === "del" ? gone : fresh}>
            {p.text}
          </Text>
        ),
      )}
    </Txt>
  );
}

/** A model may drop or invent a number: shown before anything else. */
export function Facts({ facts, plain }: { facts: { missing: readonly string[]; added: readonly string[] }; /** Under a title that says it already. */ plain?: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const row = (label: string, list: readonly string[]) =>
    list.length > 0 ? (
      <View style={{ gap: 6 }}>
        <Txt v="footnote" color={c.textSecondary}>
          {label}
        </Txt>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {list.slice(0, 12).map((x) => (
            <Surface key={x} style={{ borderRadius: radius.sm, backgroundColor: c.surface, paddingHorizontal: 9, paddingVertical: 4 }}>
              <Txt v="subhead" weight="600" tabular>
                {x}
              </Txt>
            </Surface>
          ))}
        </View>
      </View>
    ) : null;
  return (
    <Surface accessibilityRole="alert" style={{ borderRadius: radius.card, backgroundColor: c.warningBg, padding: 16, gap: 12 }}>
      {plain ? null : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Icon name="warning" size={20} color={c.warning} />
          <Txt v="subhead" weight="600" style={{ flex: 1 }}>
            {t("aix.po.facts")}
          </Txt>
        </View>
      )}
      {row(t("aix.po.facts.missing"), facts.missing)}
      {row(t("aix.po.facts.added"), facts.added)}
    </Surface>
  );
}
