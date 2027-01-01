/**
 * Asking a document, and its summary (`?start=summary`). Answers name their pages. Without an AI
 * account the phone shows the places that fit the question, and the question can go to an AI app.
 */
import type { AiProblem, AskResult, SummarizeResult, WithMeta } from "@freedomscan/ai";
import type { ReminderSpec } from "@freedomscan/schema";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";
import { quickFacts } from "../../../src/lib/ai/facts.ts";
import { linesOfQuote, passagesFor, plainAnswer, questionsFor, type Passage } from "../../../src/lib/ai/text.ts";
import { newId } from "../../../src/lib/ids.ts";
import { sameReminder } from "../../../src/lib/reminders.ts";
import { markHits } from "../../../src/lib/search.ts";
import { isoDate } from "../../../src/lib/time.ts";
import { source, useAi, type Ai } from "../../../src/native/ai.ts";
import { keepMarkdown } from "../../../src/native/text-doc.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocText, type DocText } from "../../../src/state/doc-text.ts";
import { useDocument, type OpenDocument } from "../../../src/state/docs.ts";
import { AiNote, AiOffer, AiProblemCard, AiWorking, problemOf, Thinking } from "../../../src/ui/ai.tsx";
import { ArtIcon } from "../../../src/ui/art.tsx";
import { useColumn } from "../../../src/ui/column.tsx";
import { Composer } from "../../../src/ui/composer.tsx";
import { copyWords } from "../../../src/ui/copy.ts";
import { useThumbUri } from "../../../src/ui/doc-row.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Canvas, Surface } from "../../../src/ui/ground.tsx";
import { Icon, type IconName } from "../../../src/ui/icons.tsx";
import { IconButton, Txt } from "../../../src/ui/kit.tsx";
import { goBack, NavBar } from "../../../src/ui/nav-bar.tsx";
import { PaperThumb } from "../../../src/ui/paper.tsx";
import { PlaceSheet, type Place } from "../../../src/ui/place-sheet.tsx";
import { Press } from "../../../src/ui/press.tsx";
import { keepReminder } from "../../../src/ui/reminders.tsx";
import { NoText } from "../../../src/ui/read/no-text.tsx";
import { RichText } from "../../../src/ui/rich-text.tsx";
import { onBrand, pageInset, radius, useTheme } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";

interface Turn {
  id: string;
  question: string;
  /** What has arrived so far, or the whole answer. */
  answer: AskResult | null;
  meta?: WithMeta<AskResult>["meta"];
  state: "asking" | "done" | "stopped" | "failed" | "local";
  problem?: AiProblem;
  /** What the phone found by itself. */
  passages: Passage[];
  /** One of our own suggestions: "none of these words" would be a strange answer to it. */
  suggested: boolean;
  declined?: boolean;
}

export default function Ask() {
  const { id, start } = useLocalSearchParams<{ id: string; start?: string }>();
  const open = useDocument(id);
  useEffect(() => {
    if (open === null) goBack();
  }, [open === null]);
  return (
    <Canvas>
      <Stack.Screen options={{ headerShown: false }} />
      {open ? <Conversation open={open} summary={start === "summary"} /> : null}
    </Canvas>
  );
}

function Conversation({ open, summary }: { open: OpenDocument; summary: boolean }) {
  const { doc, state } = open;
  const app = useApp();
  const { t, i18n } = app;
  const ai = useAi();
  const text = useDocText(doc.id, state);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [digest, setDigest] = useState<Digest | null>(summary ? { state: "waiting" } : null);
  const [place, setPlace] = useState<Place | null>(null);
  const { side } = useColumn();
  const scroll = useRef<ScrollViewInstance>(null);
  const atEnd = useRef(true);
  const change = (id: string, patch: Partial<Turn>) => setTurns((all) => all.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const toEnd = () => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);

  const pages = text.pages.filter((p) => p.text.trim());
  const context = () => ({ id: doc.id, title: doc.title, type: doc.type, sensitive: doc.sensitivity === "sensitive", pages: pages.map((p) => ({ page: p.page, text: p.text })) });
  const asked = (question: string) => ({ question, documents: [context()], history: turns.flatMap((x) => (x.answer && x.state === "done" ? [{ question: x.question, answer: x.answer.text }] : [])).slice(-4) });

  const send = async (question: string, again?: string) => {
    const id = again ?? newId();
    const passages = passagesFor(question, pages);
    const suggested = questionsFor(doc.type).some((k) => t(k) === question);
    const turn: Turn = { id, question, answer: null, state: ai.account ? "asking" : "local", passages, suggested };
    setTurns((all) => (again ? all.map((x) => (x.id === again ? turn : x)) : [...all, turn]));
    toEnd();
    if (!ai.account) return;
    let partial: AskResult | null = null;
    try {
      const r = await ai.run("ask", asked(question), {
        onPartial: (p) => {
          partial = p;
          change(id, { answer: p });
        },
      });
      if (r) change(id, { answer: r, meta: r.meta, state: "done" });
      else change(id, partial ? { state: "stopped" } : { state: "local", declined: true });
    } catch (e) {
      const problem = problemOf(e, t);
      change(id, problem ? { state: "failed", problem } : { state: "stopped" });
    }
  };

  const summarize = async (length: "short" | "long" = "short") => {
    if (!ai.account) return setDigest({ state: "local" });
    setDigest({ state: "asking", length });
    let partial: SummarizeResult | null = null;
    try {
      const r = await ai.run("summarize", { pages: pages.map((p) => ({ page: p.page, text: p.text })), length, sources: [source(doc)] }, { onPartial: (p) => ((partial = p), setDigest({ state: "asking", length, result: p })) });
      if (r) setDigest({ state: "done", length, result: r, meta: r.meta });
      else setDigest(partial ? { state: "stopped", length, result: partial } : { state: "local" });
    } catch (e) {
      setDigest({ state: "failed", length, ...(partial ? { result: partial } : {}), problem: problemOf(e, t) ?? undefined });
    }
  };
  // The summary starts by itself as soon as the whole text is there.
  useEffect(() => {
    if (digest?.state === "waiting" && !text.reading) void (text.hasText ? summarize() : setDigest(null));
  }, [digest?.state, text.reading]);

  const note = async (title: string, markdown: string) => {
    try {
      const saved = await keepMarkdown(app, markdown, { title, type: "notes", folder: { of: doc }, sensitive: doc.sensitivity === "sensitive" });
      toast(t("aix.ask.noted"), { tone: "success", action: { label: t("common.open"), onPress: () => router.push(`/document/${saved.id}` as never) } });
    } catch (e) {
      toastError(t, e);
    }
  };
  const copy = (s: string) => copyWords(s, t("aix.hand.copied"));
  const showPlace = (page: number, quote?: string) => {
    const lines = text.pages.find((p) => p.page === page)?.core.lines ?? [];
    setPlace({ page, boxes: linesOfQuote(quote, lines).map((l) => l.box), ...(quote ? { quote } : {}) });
  };
  const chars = pages.reduce((n, p) => n + p.text.length, 0);
  const subtitle = text.reading ? t("aix.ask.reading", { done: text.pages.length, total: text.total }) : [t("common.pages", { count: text.total }), chars > 0 ? t("aix.ask.chars", { count: i18n.number(chars) }) : ""].filter(Boolean).join(" · ");
  const empty = !text.reading && !text.hasText;

  return (
    <>
      <NavBar title={t("tool2.ask")} subtitle={subtitle} busy={text.reading} />
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: 24, gap: 18 }}
        scrollEventThrottle={64}
        onScroll={(e) => {
          const { contentOffset: o, contentSize: s, layoutMeasurement: l } = e.nativeEvent;
          atEnd.current = s.height - o.y - l.height < 80;
        }}
        onContentSizeChange={() => atEnd.current && turns.length > 0 && scroll.current?.scrollToEnd({ animated: false })}
      >
        <About open={open} />
        {empty ? (
          <NoText text={text} body={t("aix.ask.notext.d")} />
        ) : (
          <>
            {digest ? (
              <Summary
                digest={digest}
                text={text}
                ai={ai}
                onPage={showPlace}
                onPlace={setPlace}
                onRetry={() => void summarize(digest.length)}
                onLong={() => void summarize("long")}
                onHandOff={() => void ai.handOff("summarize", { pages: pages.map((p) => ({ page: p.page, text: p.text })), sources: [source(doc)] })}
                onCopy={(s) => void copy(s)}
                onNote={(s) => void note(`${doc.title} ${t("aix.sum.title")}`, s)}
                open={open}
              />
            ) : null}
            {turns.length === 0 && !text.reading ? (
              <Suggestions doc={open} withSummary={!digest} onSummary={() => void (ai.account ? summarize() : setDigest({ state: "local" }))} onAsk={(q) => void send(q)} />
            ) : null}
            {turns.map((x) => (
              <Exchange key={x.id} turn={x} onRetry={() => void send(x.question, x.id)} onPage={showPlace} onHandOff={() => void ai.handOff("ask", asked(x.question))} onCopy={() => x.answer && void copy(plainAnswer(x.answer.text))} onNote={() => x.answer && void note(x.question.slice(0, 60), `# ${x.question}\n\n${x.answer.text.replace(/\s?\[\d{1,2}\]/g, "")}\n\n${doc.title}`)} connected={ai.account !== null} />
            ))}
          </>
        )}
      </ScrollView>
      {empty ? null : <Composer placeholder={t("aix.ask.placeholder")} busy={ai.busy} disabled={!text.hasText} onSend={(q) => void send(q)} onStop={ai.stop} />}
      <PlaceSheet docId={doc.id} state={state} place={place} onClose={() => setPlace(null)} />
    </>
  );
}

function About({ open: { doc } }: { open: OpenDocument }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const uri = useThumbUri()(doc);
  return (
    <Press accessibilityRole="button" accessibilityLabel={doc.title} accessibilityHint={t("common.open")} onPress={() => router.push(`/document/${doc.id}` as never)} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: radius.md, paddingVertical: 4 }}>
      <PaperThumb uri={uri} width={40} maxHeight={54} pages={doc.pages} seed={doc.id} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="headline" lines={2}>
          {doc.title}
        </Txt>
        <Txt v="footnote" color={c.textSecondary} lines={1}>
          {[i18n.docType(doc.type), doc.documentDate ? i18n.date(doc.documentDate) : ""].filter(Boolean).join(" · ")}
        </Txt>
      </View>
    </Press>
  );
}

function Suggestions({ doc, withSummary, onSummary, onAsk }: { doc: OpenDocument; withSummary: boolean; onSummary: () => void; onAsk: (q: string) => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const rows = questionsFor(doc.doc.type).map((k) => t(k));
  return (
    <View style={{ gap: 10 }}>
      {withSummary ? (
        <Press ground="surface" accessibilityRole="button" accessibilityLabel={`${t("tool2.summary")}, ${t("tool2.summary.d")}`} onPress={onSummary} style={{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 14 }}>
          <ArtIcon name="summary" size={44} />
          <View style={{ flex: 1, gap: 1 }}>
            <Txt v="callout" weight="600">
              {t("tool2.summary")}
            </Txt>
            <Txt v="footnote" color={c.textSecondary}>
              {t("tool2.summary.d")}
            </Txt>
          </View>
          <Icon name="chevron" size={20} color={c.textTertiary} />
        </Press>
      ) : null}
      <Txt v="subhead" color={c.textSecondary} style={{ marginTop: 8, paddingHorizontal: 2 }}>
        {t("aix.ask.start")}
      </Txt>
      <View style={{ gap: 8, alignItems: "flex-start" }}>
        {rows.map((q) => (
          <Press key={q} accessibilityRole="button" accessibilityLabel={q} onPress={() => onAsk(q)} style={{ minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: c.borderStrong, paddingHorizontal: 16, paddingVertical: 10, justifyContent: "center" }}>
            <Txt v="callout">{q}</Txt>
          </Press>
        ))}
      </View>
    </View>
  );
}

function Exchange({ turn: x, connected, onRetry, onPage, onHandOff, onCopy, onNote }: { turn: Turn; connected: boolean; onRetry: () => void; onPage: (page: number, quote?: string) => void; onHandOff: () => void; onCopy: () => void; onNote: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const a = x.answer;
  const pages = [...new Map((a?.citations ?? []).map((q) => [q.page, q])).values()].sort((p, q) => p.page - q.page);
  const warn = x.meta?.warnings.includes("truncated") ? t("aix.ask.cut") : x.meta?.warnings.includes("partly_read") ? t("aix.ask.partly") : x.meta?.warnings.includes("no_citations") && !a?.notFound ? t("aix.ask.nosource") : null;
  return (
    <View style={{ gap: 12 }}>
      <View style={{ alignSelf: "flex-end", maxWidth: "86%", borderRadius: 20, borderBottomRightRadius: 6, backgroundColor: c.accent, paddingHorizontal: 16, paddingVertical: 11 }}>
        <Txt v="body" color={onBrand} selectable>
          {x.question}
        </Txt>
      </View>
      {x.state === "asking" && !a?.text ? (
        <View style={{ paddingLeft: 4, paddingVertical: 6 }} accessible accessibilityLabel={t("m.common.working")} accessibilityLiveRegion="polite">
          <Thinking />
        </View>
      ) : null}
      {a?.text ? (
        <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, paddingTop: 16, paddingHorizontal: 16, paddingBottom: x.state === "asking" ? 16 : 6, gap: 12 }}>
          <RichText text={a.text} sources={x.state === "asking" ? undefined : a.citations.length} citeLabel={(n) => t("aix.page", { page: a.citations[n - 1]?.page ?? n })} onCite={(n) => a.citations[n - 1] && onPage((a.citations[n - 1] as { page: number }).page, a.citations[n - 1]?.quote)} />
          {pages.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {pages.map((q) => (
                <PageLink key={q.page} page={q.page} onPress={() => onPage(q.page, q.quote)} />
              ))}
            </View>
          ) : null}
          {warn || x.state === "stopped" ? <Quiet icon={warn ? "info" : "stop"} text={warn ?? t("aix.ask.stopped")} /> : null}
          {x.state === "asking" ? null : (
            <View style={{ flexDirection: "row", alignItems: "center", marginLeft: -12, marginRight: -8 }}>
              <IconButton icon="copy" label={t("common.copy")} onPress={onCopy} color={c.textSecondary} size={44} />
              <IconButton icon="note" label={t("aix.ask.note")} onPress={onNote} color={c.textSecondary} size={44} />
              <View style={{ flex: 1 }} />
              <View style={{ paddingRight: 10, flexShrink: 1 }}>
                <AiNote text={x.meta?.notice} />
              </View>
            </View>
          )}
        </Surface>
      ) : null}
      {x.state === "failed" && x.problem ? <AiProblemCard problem={x.problem} onRetry={onRetry} /> : null}
      {(x.state === "local" && (x.passages.length > 0 || !x.suggested)) || (x.state === "failed" && !a?.text && x.passages.length > 0) ? <Found passages={x.passages} onPage={onPage} /> : null}
      {x.state === "local" && !connected ? <AiOffer title={t("aix.ask.offer")} text={t("aix.ask.offer.d")} onHandOff={onHandOff} /> : null}
      {x.state === "local" && connected && x.declined ? <Quiet icon="lock" text={t("aix.ask.declined")} /> : null}
    </View>
  );
}

function Quiet({ icon, text }: { icon: IconName; text: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 7, alignItems: "center" }}>
      <Icon name={icon} size={16} color={c.textTertiary} />
      <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
        {text}
      </Txt>
    </View>
  );
}

function PageLink({ page, onPress }: { page: number; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <Press ground="surface" accessibilityRole="link" accessibilityLabel={t("aix.page", { page })} onPress={onPress} hitSlop={{ top: 7, bottom: 7 }} style={{ height: 30, borderRadius: 15, backgroundColor: c.primarySubtle, paddingHorizontal: 11, flexDirection: "row", alignItems: "center", gap: 5 }}>
      <Icon name="doc" size={14} color={c.primaryText} />
      <Txt v="label" color={c.primaryText} tabular>
        {t("aix.page", { page })}
      </Txt>
    </Press>
  );
}

/** Passages with the words of the question marked. */
function Found({ passages, onPage }: { passages: Passage[]; onPage: (page: number, quote?: string) => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  return (
    <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, overflow: "hidden" }}>
      <Txt v="label" color={c.textTertiary} style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: passages.length ? 2 : 14 }}>
        {t(passages.length ? "aix.ask.found" : "aix.ask.found.none")}
      </Txt>
      {passages.map((p, i) => (
        <Press key={i} accessibilityRole="link" accessibilityLabel={`${t("aix.page", { page: p.page })}, ${p.text}`} onPress={() => onPage(p.page, p.quote)} feedback="highlight" style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6, borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: c.border }}>
          <Txt v="callout" lines={5}>
            {markHits(p.text, p.marks).map((s, k) => (
              <Txt key={k} v="callout" style={s.hit ? { backgroundColor: c.warningBg, fontWeight: "600" } : undefined}>
                {s.text}
              </Txt>
            ))}
          </Txt>
          <Txt v="label" color={c.primaryText} tabular>
            {t("aix.page", { page: p.page })}
          </Txt>
        </Press>
      ))}
    </Surface>
  );
}

// Summary -----------------------------------------------------------------------------------------

interface Digest {
  /** `waiting`: the text is still being read; `local`: only what the phone finds by itself. */
  state: "waiting" | "asking" | "done" | "stopped" | "failed" | "local";
  length?: "short" | "long";
  result?: SummarizeResult;
  meta?: WithMeta<SummarizeResult>["meta"];
  problem?: AiProblem;
}

function Summary({ digest: d, text, ai, open, onPage, onPlace, onRetry, onLong, onHandOff, onCopy, onNote }: { digest: Digest; text: DocText; ai: Ai; open: OpenDocument; onPage: (page: number, quote?: string) => void; onPlace: (p: Place) => void; onRetry: () => void; onLong: () => void; onHandOff: () => void; onCopy: (s: string) => void; onNote: (s: string) => void }) {
  const { t, i18n } = useApp();
  const { c, shadow } = useTheme();
  const r = d.result;
  if (d.state === "waiting") return <Waiting text={t("aix.ask.reading", { done: text.pages.length, total: text.total })} />;
  if (d.state === "local" || (d.state === "failed" && !r)) {
    return (
      <View style={{ gap: 14 }}>
        {d.problem ? <AiProblemCard problem={d.problem} onRetry={onRetry} /> : null}
        <Facts text={text} onPlace={onPlace} />
        {ai.account ? null : <AiOffer title={t("aix.sum.offer")} text={t("aix.sum.offer.d")} onHandOff={onHandOff} />}
      </View>
    );
  }
  if (!r?.summary) return <AiWorking text={t("aix.sum.working")} onStop={ai.stop} />;
  const markdown = () =>
    [`# ${open.doc.title}`, r.summary, ...(r.points.length ? [`## ${t("aix.sum.points")}`, r.points.map((p) => `- ${p.text}${p.page ? ` (${t("aix.page", { page: p.page })})` : ""}`).join("\n")] : []), ...(r.todos.length ? [`## ${t("aix.sum.todos")}`, r.todos.map((p) => `- ${p.date ? `${i18n.date(p.date)}: ` : ""}${p.text}`).join("\n")] : [])].join("\n\n");
  const working = d.state === "asking";
  return (
    <View style={{ gap: 12 }}>
      <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 18, paddingBottom: working ? 18 : 6, gap: 16 }}>
        <Txt v="body" weight="600" selectable style={{ fontSize: 17, lineHeight: 27 }}>
          {r.summary}
        </Txt>
        {r.points.length > 0 ? (
          <View style={{ gap: 12 }}>
            {r.points.map((p, i) => (
              <View key={i} style={{ flexDirection: "row", gap: 11 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.primary, marginTop: 10 }} />
                <View style={{ flex: 1, gap: 6, alignItems: "flex-start" }}>
                  <Txt v="body" selectable>
                    {p.text}
                  </Txt>
                  {p.page ? <PageLink page={p.page} onPress={() => onPage(p.page as number, p.text)} /> : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}
        {r.todos.length > 0 ? (
          <View style={{ gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 14 }}>
            <Txt v="subhead" weight="600" style={{ marginBottom: 6 }}>
              {t("aix.sum.todos")}
            </Txt>
            {r.todos.map((x, i) => (
              <Todo key={i} todo={x} open={open} onPage={onPage} />
            ))}
          </View>
        ) : null}
        {working ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Thinking />
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center", marginLeft: -12, marginRight: -8 }}>
            <IconButton icon="copy" label={t("common.copy")} onPress={() => onCopy(markdown().replace(/^#+ /gm, ""))} color={c.textSecondary} size={44} />
            <IconButton icon="note" label={t("aix.ask.note")} onPress={() => onNote(markdown())} color={c.textSecondary} size={44} />
            {d.length === "long" ? null : (
              <Press accessibilityRole="button" accessibilityLabel={t("aix.sum.more")} onPress={onLong} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}>
                <Txt v="footnote" color={c.primaryText} weight="600">
                  {t("aix.sum.more")}
                </Txt>
              </Press>
            )}
            <View style={{ flex: 1 }} />
            <View style={{ paddingRight: 10, flexShrink: 1 }}>
              <AiNote text={d.meta?.notice} />
            </View>
          </View>
        )}
      </Surface>
      {d.problem ? <AiProblemCard problem={d.problem} onRetry={onRetry} /> : null}
      {d.meta?.warnings.includes("partly_read") || d.meta?.warnings.includes("incomplete") ? <Quiet icon="info" text={t("aix.ask.partly")} /> : null}
    </View>
  );
}

function Waiting({ text }: { text: string }): ReactNode {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 10, paddingHorizontal: 4 }}>
      <Thinking />
      <Txt v="callout" color={c.textSecondary}>
        {text}
      </Txt>
    </View>
  );
}

function Todo({ todo, open, onPage }: { todo: SummarizeResult["todos"][number]; open: OpenDocument; onPage: (page: number, quote?: string) => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const date = todo.date && /^\d{4}-\d{2}-\d{2}$/.test(todo.date) ? todo.date : null;
  const coming = date !== null && date >= isoDate(new Date());
  const spec: ReminderSpec | null = coming ? { kind: "custom", title: todo.text.slice(0, 200), dueDate: date, leadTimes: [{ days: 1 }, { days: 0 }], enabled: true } : null;
  const on = spec !== null && open.doc.meta.reminders.some((r) => sameReminder(r, spec));
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 }}>
      <Press accessibilityRole={todo.page ? "link" : undefined} accessibilityLabel={[date ? i18n.date(date) : "", todo.text].filter(Boolean).join(", ")} disabled={!todo.page} onPress={() => todo.page && onPage(todo.page, todo.text)} ripple={false} style={{ flex: 1, paddingVertical: 6, gap: 1 }}>
        <Txt v="callout">{todo.text}</Txt>
        {date ? (
          <Txt v="footnote" color={coming ? c.warning : c.textTertiary} tabular>
            {i18n.date(date)}
          </Txt>
        ) : null}
      </Press>
      {spec ? <IconButton icon={on ? "check" : "alarm"} tone="tonal" size={40} label={on ? t("rm.done", { date: i18n.date(spec.dueDate) }) : `${t("aix.sum.remind")}, ${todo.text}`} disabled={on} onPress={() => void keepReminder(app, open.doc.id, null, spec)} /> : null}
    </View>
  );
}

/** Dates and amounts, found by the phone. */
function Facts({ text, onPlace }: { text: DocText; onPlace: (p: Place) => void }) {
  const { t, i18n } = useApp();
  const { c, shadow } = useTheme();
  const facts = useMemo(() => quickFacts(text.pages.map((p) => p.core)), [text.pages]);
  const groups = [
    { key: "aix.sum.dates", icon: "calendar" as IconName, list: facts.dates, show: (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? i18n.date(v) : v) },
    { key: "aix.sum.amounts", icon: "money" as IconName, list: facts.amounts, show: null },
  ].filter((g) => g.list.length > 0);
  if (groups.length === 0) return null;
  return (
    <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 16, gap: 16 }}>
      {groups.map((g) => (
        <View key={g.key} style={{ gap: 9 }}>
          <View style={{ flexDirection: "row", gap: 7, alignItems: "center" }}>
            <Icon name={g.icon} size={17} color={c.textTertiary} />
            <Txt v="label" color={c.textSecondary}>
              {t(g.key)}
            </Txt>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {g.list.map((f) => (
              <Press key={`${f.page}.${f.start}`} accessibilityRole="link" accessibilityLabel={`${f.text}, ${t("aix.page", { page: f.page })}`} onPress={() => onPlace({ page: f.page, boxes: f.box ? [f.box] : [], quote: lineAround(text, f.page, f.start) })} style={{ minHeight: 38, borderRadius: 12, backgroundColor: c.bgSecondary, paddingHorizontal: 12, justifyContent: "center" }}>
                <Txt v="callout" weight="600" tabular>
                  {g.show && f.value ? g.show(f.value) : f.text}
                </Txt>
              </Press>
            ))}
          </View>
        </View>
      ))}
    </Surface>
  );
}

function lineAround(text: DocText, page: number, at: number): string {
  const s = text.pages.find((p) => p.page === page)?.core.text ?? "";
  const from = s.lastIndexOf("\n", Math.max(0, at - 1)) + 1;
  const to = s.indexOf("\n", at);
  return s.slice(from, to < 0 ? undefined : to).trim().slice(0, 200);
}
