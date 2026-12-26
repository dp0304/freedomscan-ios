/**
 * 糾錯: what the phone finds by itself is there at once, a model adds what needs understanding. One
 * decision after the other in the panel at the bottom, then everything goes onto the pages.
 */
import type { AiProblem } from "@freedomscan/ai";
import { applyEditsToPages, mergeProof, proofread, type ProofEdit, type ProofKind } from "@freedomscan/core";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { accepted, addKnown, excerpts, isWordFinding, kindsOf, nextOpen, openOnes, placeKey, plausible, readKnown, withoutKnown, type Decision, type Excerpt } from "../../lib/words/proof.ts";
import { source, useAi } from "../../native/ai.ts";
import { useApp } from "../../state/app.tsx";
import { useDocText } from "../../state/doc-text.ts";
import type { OpenDocument } from "../../state/docs.ts";
import { usePref } from "../../state/prefs.ts";
import { AiNote, AiOffer, AiProblemCard, AiWorking, problemOf } from "../ai.tsx";
import { useColumn } from "../column.tsx";
import { copyWords } from "../copy.ts";
import { TextSheet } from "../edit-sheets.tsx";
import { NoText } from "../read/no-text.tsx";
import { Button, Chip, ChipRow, EmptyState, IconButton, StatusPill, TextLink, Txt } from "../kit.tsx";
import { goBack, NavBar } from "../nav-bar.tsx";
import { PageCrop } from "../page-crop.tsx";
import { BusyOverlay } from "../progress.tsx";
import { onBrand, pageInset, radius, useTheme } from "../theme.ts";
import { useMarks } from "./marks.ts";
import { toast } from "../toast.tsx";
import { Applied } from "./applied.tsx";
import { ChangeText } from "./change.tsx";
import { useWriting } from "./writing.ts";

/** Longer texts are sent only when asked: they cost the person's own money. */
const BY_ITSELF = 24_000;

type Model = { state: "idle" | "waiting" | "running" | "done" | "stopped"; edits: ProofEdit[] | null; notice?: string; done?: [number, number] } | { state: "failed"; edits: ProofEdit[] | null; problem: AiProblem };

export function Proof({ open }: { open: OpenDocument }) {
  const { doc, state } = open;
  const { t, i18n, locale, region } = useApp();
  const { c, shadow } = useTheme();
  const { side } = useColumn();
  const ai = useAi();
  const text = useDocText(doc.id, state);
  const writing = useWriting(open, text.pages);
  const pages = useMemo(() => text.pages.filter((p) => p.text.trim()), [text.pages]);
  // While a long document is still being read, the first pages can be looked at already.
  const ready = text.reading ? pages.length - (pages.length % 4) : pages.length;
  const core = useMemo(() => pages.slice(0, ready).map((p) => p.core), [pages, ready]);
  const rules = useMemo(() => proofread(core, { locale, region }).edits, [core, locale, region]);
  const [model, setModel] = useState<Model>({ state: "idle", edits: null });
  const [known, setKnown] = usePref<string>("proof.known", "");
  // A word that is accepted as right stays visible until the screen is left.
  const start = useRef(new Set(readKnown(known)));
  const all = useMemo(() => withoutKnown(plausible(model.edits ?? rules, pages), start.current), [model.edits, rules, pages]);
  const [decisions, setDecisions] = useState<ReadonlyMap<string, Decision>>(new Map());
  const [kind, setKind] = useState<ProofKind | null>(null);
  const [cur, setCur] = useState<string | null>(null);
  const [own, setOwn] = useState(false);
  const edits = useMemo(() => (kind ? all.filter((e) => e.kind === kind) : all), [all, kind]);
  const kinds = useMemo(() => kindsOf(all), [all]);
  const pieces = useMemo(() => excerpts(pages, edits), [pages, edits]);
  const changes = accepted(all, decisions);
  const left = openOnes(edits, decisions);
  const chars = pages.reduce((n, p) => n + p.text.length, 0);

  const picked = cur === null ? -1 : edits.findIndex((e) => placeKey(e) === cur);
  const at = picked >= 0 ? picked : cur === null ? nextOpen(edits, decisions, 0) : -1;
  const edit = at >= 0 ? edits[at]! : null;

  const check = async () => {
    setModel((m) => ({ state: "running", edits: m.edits }));
    try {
      const r = await ai.run("proofread", { pages: core, ignore: readKnown(known), sources: [source(doc)] }, {
        onPartial: (p) => setModel((m) => ({ ...m, state: "running", edits: mergeProof({ edits: rules }, p).edits }) as Model),
        onProgress: (n, of) => setModel((m) => (m.state === "running" ? { ...m, done: [n, of] } : m)),
      });
      setModel((m) => (r ? { state: "done", edits: r.edits, notice: r.meta.notice } : { state: "stopped", edits: m.edits }));
    } catch (e) {
      const problem = problemOf(e, t);
      setModel((m) => (problem ? { state: "failed", edits: m.edits, problem } : { state: "stopped", edits: m.edits }));
    }
  };
  // Not from behind the screen where the account is being connected.
  const front = useIsFocused();
  useEffect(() => {
    if (!front || model.state !== "idle" || text.reading || !text.hasText || !ai.account) return;
    if (chars > BY_ITSELF) setModel({ state: "waiting", edits: null });
    else void check();
  }, [front, model.state, text.reading, text.hasText, ai.account !== null]);

  /** What another AI app answered joins what the phone found. */
  const bring = async () => {
    const r = await ai.answer("proofread", { pages: core });
    if (r) setModel({ state: "done", edits: mergeProof({ edits: rules }, r).edits });
    return r !== null;
  };

  // The place in the text follows the panel.
  const scroll = useRef<ScrollViewInstance>(null);
  const tops = useRef(new Map<string, number>());
  const piece = edit ? pieces.find((x) => x.page === edit.page && x.start <= edit.start && x.end >= edit.end) : undefined;
  useEffect(() => {
    if (!piece) return;
    const y = (tops.current.get(`p${piece.page}`) ?? 0) + (tops.current.get(`e${piece.page}:${piece.start}`) ?? 0);
    scroll.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
  }, [piece?.page, piece?.start]);

  const decide = (list: readonly ProofEdit[], after: (e: ProofEdit) => string | null) => {
    const next = new Map(decisions);
    for (const e of list) next.set(placeKey(e), { after: after(e) });
    setDecisions(next);
    const n = nextOpen(edits, next, at + 1);
    setCur(n >= 0 ? placeKey(edits[n]!) : "");
  };
  const reject = (e: ProofEdit) => {
    const word = e.before.trim();
    const same = isWordFinding(e) && word ? all.filter((x) => isWordFinding(x) && x.before.trim() === word) : [e];
    decide(same, () => null);
    if (!isWordFinding(e) || !word) return;
    const before = known;
    setKnown(addKnown(known, word));
    toast(t("aix.pr.known", { word }), { action: { label: t("common.undo"), onPress: () => setKnown(before) } });
  };
  const copyText = useCallback(() => applyEditsToPages(pages, changes).map((p) => p.text).join("\n\n"), [pages, changes]);
  const step = (by: number) => {
    if (edits.length === 0) return;
    const n = (Math.max(0, at) + by + edits.length) % edits.length;
    setCur(placeKey(edits[n]!));
  };

  const title = t("tool2.proofread");
  if (writing.result) {
    return (
      <>
        <NavBar title={title} subtitle={doc.title} />
        <Applied open={open} writing={writing} text={copyText} />
      </>
    );
  }
  const empty = !text.reading && !text.hasText;
  const clean = !text.reading && text.hasText && all.length === 0;
  const working = model.state === "running";
  const subtitle = text.reading ? t("aix.ask.reading", { done: text.pages.length, total: text.total }) : all.length > 0 ? t("aix.pr.found", { count: all.length }) : doc.title;
  const byPage = [...new Set(pieces.map((p) => p.page))].map((page) => ({ page, list: pieces.filter((p) => p.page === page) }));
  const acceptable = left.filter((e) => e.after !== null);

  return (
    <>
      <NavBar title={title} subtitle={subtitle} busy={text.reading} actions={changes.length > 0 && left.length > 0 ? <Button size="sm" title={t("aix.pr.apply.n", { count: changes.length })} onPress={() => void writing.write(changes)} style={{ marginRight: 8 }} /> : undefined} />
      <ScrollView keyboardShouldPersistTaps="handled" ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: 24, gap: 14 }}>
        {empty ? <NoText text={text} /> : null}
        {working ? <AiWorking text={model.done && model.done[1] > 1 ? t("aix.pr.ai.of", { done: model.done[0], total: model.done[1] }) : t("aix.pr.ai")} onStop={ai.stop} /> : null}
        {model.state === "failed" ? <AiProblemCard problem={model.problem} onRetry={() => void check()} /> : null}
        {clean && !working ? (
          <EmptyState icon="checkCircle" compact title={t("aix.pr.clean")} body={t(ai.account && model.state === "done" ? "aix.pr.clean.ai" : "aix.pr.clean.d", { pages: pages.length, count: i18n.number(chars) })} />
        ) : null}
        {all.length > 0 ? (
          <View style={{ gap: 6 }}>
            {all.length > 6 && kinds.length > 1 ? (
              <ChipRow scroll>
                <Chip label={`${t("aix.pr.all")} ${all.length}`} selected={kind === null} onPress={() => (setKind(null), setCur(null))} />
                {kinds.map((k) => (
                  <Chip key={k.kind} label={`${t(`aix.pr.kind.${k.kind}`)} ${k.count}`} selected={kind === k.kind} onPress={() => (setKind(k.kind), setCur(null))} />
                ))}
              </ChipRow>
            ) : null}
            {acceptable.length > 1 ? (
              <View style={{ alignItems: "flex-end" }}>
                <TextLink small label={t("aix.pr.acceptAll", { count: acceptable.length })} onPress={() => decide(acceptable, (e) => e.after)} />
              </View>
            ) : null}
          </View>
        ) : null}
        {byPage.map(({ page, list }) => (
          <View key={page} onLayout={(e) => tops.current.set(`p${page}`, e.nativeEvent.layout.y)} style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, paddingVertical: 6 }}>
            {text.total > 1 ? (
              <Txt v="label" color={c.textTertiary} style={{ paddingHorizontal: 16, paddingTop: 8 }}>
                {t("aix.page", { page })}
              </Txt>
            ) : null}
            {list.map((x, i) => (
              <View key={x.start} onLayout={(e) => tops.current.set(`e${page}:${x.start}`, e.nativeEvent.layout.y)} style={{ paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: i > 0 ? StyleSheet.hairlineWidth : 0, borderTopColor: c.border }}>
                <Marked excerpt={x} decisions={decisions} current={edit ? placeKey(edit) : null} onPick={(e) => setCur(placeKey(e))} />
              </View>
            ))}
          </View>
        ))}
        {model.state === "waiting" ? (
          <View style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 16, gap: 12 }}>
            <Txt v="callout">{t("aix.pr.long", { count: i18n.number(chars) })}</Txt>
            <Button size="sm" kind="tonal" icon="sparkle" title={t("aix.pr.long.go")} onPress={() => void check()} />
          </View>
        ) : null}
        {!ai.account && text.hasText && !text.reading ? <AiOffer title={t("aix.pr.offer")} text={t("aix.pr.offer.d")} onHandOff={() => ai.handOff("proofread", { pages: core, sources: [source(doc)] })} onAnswer={bring} /> : null}
        {model.state === "done" && all.some((e) => e.source === "ai") ? <AiNote text={model.notice} /> : null}
      </ScrollView>
      {edit ? (
        <Inspector
          open={open}
          edit={edit}
          index={at}
          count={edits.length}
          twins={edits.filter((x) => x.before === edit.before && x.after === edit.after && x.before.trim() !== "" && (placeKey(x) === placeKey(edit) || !decisions.has(placeKey(x))))}
          decision={decisions.get(placeKey(edit))}
          onAccept={(list, after) => decide(list, () => after)}
          onReject={() => reject(edit)}
          onStep={step}
          onOwn={() => setOwn(true)}
        />
      ) : all.length > 0 && !text.reading ? (
        <Panel>
          <Txt v="callout" center color={c.textSecondary}>
            {changes.length > 0 ? t("aix.pr.ready", { yes: changes.length, no: all.length - changes.length }) : t("aix.pr.nothing")}
          </Txt>
          <View style={{ flexDirection: "row", gap: 10 }}>
            {changes.length > 0 ? (
              <>
                <IconButton
                  icon="copy"
                  tone="tonal"
                  size={52}
                  label={t("aix.wd.copy")}
                  onPress={() => void copyWords(copyText(), t("aix.hand.copied"))}
                />
                <Button title={t("aix.pr.apply", { count: changes.length })} onPress={() => void writing.write(changes)} style={{ flex: 1 }} />
              </>
            ) : (
              <Button kind="secondary" title={t("common.done")} onPress={goBack} style={{ flex: 1 }} />
            )}
          </View>
        </Panel>
      ) : null}
      <TextSheet
        visible={own && edit !== null}
        title={t("aix.pr.own")}
        initial={(edit && (decisions.get(placeKey(edit))?.after ?? edit.after ?? edit.before)) || ""}
        allowEmpty
        multiline={(edit?.before.length ?? 0) > 24}
        onClose={() => setOwn(false)}
        onSave={(v) => {
          setOwn(false);
          if (edit) decide([edit], () => v);
        }}
      />
      <BusyOverlay visible={writing.progress !== null} art="proofread" title={t("aix.wd.working")} detail={writing.progress ? t("aix.page", { page: writing.progress.page }) : undefined} value={writing.progress?.fraction ?? null} cancelLabel={t("common.cancel")} onCancel={writing.cancel} />
    </>
  );
}

/** Text with its findings: open ones shaded, decided ones as they will be. */
function Marked({ excerpt: x, decisions, current, onPick }: { excerpt: Excerpt; decisions: ReadonlyMap<string, Decision>; current: string | null; onPick: (e: ProofEdit) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { gone, fresh } = useMarks();
  const tidy = (s: string): string => s.replace(/\t+/g, "   ");
  return (
    <Txt v="body" style={{ lineHeight: 30 }}>
      {x.cut[0] ? <Text style={{ color: c.textTertiary }}>{"… "}</Text> : null}
      {x.parts.map((p, i) => {
        if ("text" in p) return tidy(p.text);
        const e = p.edit;
        const key = placeKey(e);
        const d = decisions.get(key);
        const on = key === current;
        const tone = e.severity === "error" ? { bg: c.dangerBg, fg: c.danger } : e.severity === "warning" ? { bg: c.warningBg, fg: c.warning } : { bg: c.primarySubtle, fg: c.primaryText };
        const shown = tidy(e.before || e.after || "");
        const label = `${t(`aix.pr.kind.${e.kind}`)}: ${e.before || e.after || ""}`;
        const select = () => onPick(e);
        if (d && d.after === null)
          return (
            <Text key={i} onPress={select} accessibilityRole="button" accessibilityLabel={label} style={on ? { backgroundColor: c.bgSecondary } : null}>
              {tidy(e.before)}
            </Text>
          );
        if (d)
          return (
            <Text key={i} onPress={select} accessibilityRole="button" accessibilityLabel={label} style={on ? { backgroundColor: c.successBg } : null}>
              {e.before.trim() ? <Text style={gone}>{tidy(e.before)}</Text> : null}
              {e.before.trim() && d.after?.trim() ? <Text style={{ color: c.textTertiary }}>→</Text> : null}
              <Text style={fresh}>{tidy(d.after ?? "")}</Text>
            </Text>
          );
        return (
          <Text key={i} onPress={select} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} style={{ color: on ? onBrand : tone.fg, backgroundColor: on ? c.primary : tone.bg, fontWeight: "600", textDecorationLine: on ? "none" : "underline" }}>
            {shown}
          </Text>
        );
      })}
      {x.cut[1] ? <Text style={{ color: c.textTertiary }}>{" …"}</Text> : null}
    </Txt>
  );
}

/** The white panel at the bottom of the screen. */
export function Panel({ children }: { children: ReactNode }) {
  const { c, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.xl,
        borderTopRightRadius: radius.xl,
        boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.06)" : "0 -8px 24px -8px rgba(31,45,92,0.14)",
        paddingHorizontal: pageInset,
        paddingTop: 14,
        paddingBottom: Math.max(insets.bottom, 10) + 6,
        gap: 12,
      }}
    >
      {children}
    </View>
  );
}

function Inspector({
  open: { doc, state },
  edit: e,
  index,
  count,
  twins,
  decision,
  onAccept,
  onReject,
  onStep,
  onOwn,
}: {
  open: OpenDocument;
  edit: ProofEdit;
  index: number;
  count: number;
  /** The same mistake at other places, this one included. */
  twins: readonly ProofEdit[];
  decision?: Decision;
  onAccept: (list: readonly ProofEdit[], after: string) => void;
  onReject: () => void;
  onStep: (by: 1 | -1) => void;
  onOwn: () => void;
}) {
  const { t } = useApp();
  const { c } = useTheme();
  const { width } = useColumn();
  const [choice, setChoice] = useState<string | null>(null);
  const [together, setTogether] = usePref<boolean>("proof.together", true);
  const key = placeKey(e);
  useEffect(() => setChoice(null), [key]);
  const page = state.pages[e.page - 1];
  const options = [...new Set([...(e.after !== null ? [e.after] : []), ...(e.options ?? [])])];
  const after = choice ?? decision?.after ?? e.after ?? null;
  const tone = e.severity === "error" ? "danger" : e.severity === "warning" ? "warning" : "info";
  return (
    <Panel>
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: -4, marginRight: -8 }}>
        {decision ? <StatusPill tone={decision.after === null ? "neutral" : "success"} icon="check" label={t(decision.after === null ? "aix.pr.kept" : "aix.pr.changed")} /> : <StatusPill tone={tone} label={t(`aix.pr.kind.${e.kind}`)} />}
        <View style={{ flex: 1 }} />
        <IconButton icon="chevronBack" label={t("aix.pr.prev")} onPress={() => onStep(-1)} size={44} color={c.textSecondary} />
        <Txt v="footnote" color={c.textSecondary} tabular style={{ minWidth: 48, textAlign: "center" }}>
          {`${index + 1} / ${count}`}
        </Txt>
        <IconButton icon="chevron" label={t("aix.pr.next")} onPress={() => onStep(1)} size={44} color={c.textSecondary} />
      </View>
      {page && e.box ? <PageCrop docId={doc.id} page={page} boxes={[e.box]} tone={e.severity === "error" ? "bad" : e.severity === "warning" ? "warn" : "accent"} width={width - 2 * pageInset} maxHeight={96} minWide={0.5} label={e.before} /> : null}
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44 }}>
          <View style={{ flex: 1 }}>
            <ChangeText before={e.before} after={after} lines={3} />
          </View>
          <IconButton icon="edit" label={t("aix.pr.own")} onPress={onOwn} size={44} color={c.textSecondary} style={{ marginRight: -8 }} />
        </View>
        <Txt v="footnote" color={c.textSecondary} lines={3}>
          {e.reason}
        </Txt>
      </View>
      {options.length > 1 || (e.after === null && options.length > 0) || twins.length > 1 ? (
        <ChipRow scroll>
          {options.length > 1 || e.after === null ? options.map((o) => <Chip key={o} label={o || t("aix.pr.delete")} selected={after === o} onPress={() => setChoice(o)} />) : null}
          {twins.length > 1 ? <Chip icon={together ? "check" : undefined} label={t("aix.pr.together", { count: twins.length })} selected={together} onPress={() => setTogether(!together)} /> : null}
        </ChipRow>
      ) : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button kind="secondary" title={t(isWordFinding(e) ? "aix.pr.right" : "aix.pr.keep")} onPress={onReject} style={{ flex: 1 }} />
        {after === null ? <Button icon="edit" title={t("aix.pr.own")} onPress={onOwn} style={{ flex: 1.2 }} /> : <Button title={t("aix.pr.fix")} onPress={() => onAccept(together && twins.length > 1 ? twins : [e], after)} style={{ flex: 1.2 }} />}
      </View>
    </Panel>
  );
}
