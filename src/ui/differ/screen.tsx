/** 比對文件: two papers are chosen, read and compared; then a list of what differs, and the pages themselves. */
import { router, Stack, useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GROUPS, inOrder, OTHER, pairOf, paperKey, toldOf, verdictOf, type PairParams, type PaperRef, type Side } from "../../lib/differ.ts";
import type { Step } from "../../native/differ.ts";
import { useApp } from "../../state/app.tsx";
import { ColumnLimit, useBeside, useColumn } from "../column.tsx";
import { errorText } from "../errors.ts";
import { BottomBar, Button, EmptyState, IconButton, Txt } from "../kit.tsx";
import { goBack, NavBar, useUnder } from "../nav-bar.tsx";
import { comparisonWaits, openCamera } from "../navigate.ts";
import { ProgressBar } from "../progress.tsx";
import { MAIN_WAY, WAY, Ways } from "../read/panel.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { useBack } from "../use-back.ts";
import { Chooser, type From } from "./chooser.tsx";
import { groupOf, PagesStage, PlaceBar, viewOf, type View2 } from "./pages.tsx";
import { Cover, type Papers } from "./parts.tsx";
import { useReport } from "./report.tsx";
import { ResultList } from "./result.tsx";
import { useDiffer, usePaper } from "./use-differ.ts";

/** The list beside the pages. */
const LIST = 408;
const START: View2 = { side: "b", page: 0, chosen: null };

export function Comparison(params: PairParams & { with?: string }) {
  const { t } = useApp();
  const { c, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { side: free, width } = useColumn();
  const wide = useBeside();
  const { under, onScroll } = useUnder();
  const pair = pairOf({ ...params, ...(params.two === undefined && params.with ? { two: params.with } : {}) });
  const [one, two] = [usePaper(pair[0]), usePaper(pair[1])];

  // What the screen's address says is what is compared: it outlives the screen when the system takes that away.
  const set = (first: PaperRef | null, second: PaperRef | null) => router.setParams({ one: first ? paperKey(first) : "", two: second ? paperKey(second) : "" } as never);
  const pick = (ref: PaperRef) => {
    fresh();
    if (pair[0]) set(pair[0], ref);
    else set(ref, pair[1]);
  };
  const from = (way: From) => {
    const there = pair[0] ?? pair[1];
    comparisonWaits((id) => ({ pathname: params.id ? "/doc/[id]/compare" : "/tools/compare", params: { ...(params.id ? { id: params.id } : {}), one: there ? paperKey(there) : id, two: there ? id : "" } }) as never);
    if (way === "camera") openCamera("document", { then: "compare" });
    else router.push({ pathname: "/import", params: { from: way, then: "compare" } } as never);
  };
  // Back here without a new paper: nothing is waited for any more.
  useFocusEffect(useCallback(() => comparisonWaits(null), []));

  // The two, and what was found ----------------------------------------------------------------------
  const [swapped, setSwapped] = useState(false);
  const [answers, setAnswers] = useState<ReadonlyMap<string, "same" | "other">>(new Map());
  const [anyway, setAnyway] = useState(false);
  const [view, setView] = useState<View2>(START);
  const [paging, setPaging] = useState(false);
  const fresh = () => {
    setSwapped(false);
    setAnswers(new Map());
    setAnyway(false);
    setView(START);
    setPaging(false);
  };
  const papers = useMemo((): Papers | null => {
    if (!one || !two) return null;
    const [a, b] = inOrder(one, two);
    return swapped ? { a: b, b: a } : { a, b };
  }, [one, two, swapped]);
  const { result, step, error, again } = useDiffer(papers?.a ?? null, papers?.b ?? null);
  const told = useMemo(() => (result ? toldOf(result.changes, answers) : null), [result, answers]);
  const verdict = result && told ? verdictOf(result, told) : null;
  const report = useReport({ papers, told });

  const another = () => {
    fresh();
    // The newer one stays: it is the one somebody is about to sign.
    set(papers?.b.ref ?? pair[0], null);
  };
  const swap = () => {
    setSwapped((s) => !s);
    setView((v) => ({ ...v, side: OTHER[v.side] }));
  };
  const open = (id: string | null, side: Side = "b") => {
    const x = id ? result?.changes.find((y) => y.id === id) : undefined;
    setView(x ? viewOf(x, side) : { side, page: 0, chosen: null });
    if (!wide) setPaging(true);
  };
  /** Whole, with everything that is marked on it; ‹ and › or a finger on a mark go closer. */
  const openPages = () => {
    const first = told && GROUPS.flatMap((g) => told[g])[0];
    setView(first ? { ...viewOf(first, "b"), chosen: null } : START);
    setPaging(true);
  };
  const answer = (id: string, said: "same" | "other") => {
    if (told && view.chosen === id && (paging || wide)) {
      // On to the next one that is open.
      const group = groupOf(told, id);
      const at = group.findIndex((x) => x.id === id);
      const next = group[at + 1] ?? group[at - 1];
      if (said === "same" || next) setView(next ? viewOf(next, view.side) : { ...view, chosen: null });
    }
    setAnswers((m) => new Map(m).set(id, said));
    toast(t(`df.said.${said}`), {
      action: {
        label: t("common.undo"),
        onPress: () =>
          setAnswers((m) => {
            const back = new Map(m);
            back.delete(id);
            return back;
          }),
      },
    });
  };

  // Somebody who has just chosen the second one keeps looking at the two until that one is open.
  const missing = !pair[0] || !pair[1] || one === null || two === null;
  const [choosing, setChoosing] = useState(missing);
  const still = missing || (choosing && !papers);
  if (still !== choosing) setChoosing(still);

  const chosenHere = Boolean(params.two) && Boolean(pair[0] && pair[1]);
  const back = paging && !wide ? () => setPaging(false) : chosenHere ? () => (fresh(), set(pair[0], null)) : null;
  useBack(back);

  const bar = (title: string, subtitle?: string, actions?: React.ReactNode, line?: boolean) => <NavBar title={title} subtitle={subtitle} actions={actions} onBack={back ?? goBack} line={line} />;
  const screen = (children: React.ReactNode) => (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      {children}
    </View>
  );

  if (still)
    return screen(
      <>
        {bar(t("tool2.compare"), undefined, undefined, under)}
        <Chooser
          slots={[
            { ref: pair[0], paper: one },
            { ref: pair[1], paper: two },
          ]}
          onTake={(slot) => set(slot === 0 ? null : pair[0], slot === 1 ? null : pair[1])}
          onPick={pick}
          onFrom={from}
          onScroll={onScroll}
        />
      </>,
    );
  if (!papers || !result || !told || !verdict)
    return screen(
      <>
        {bar(t("tool2.compare"))}
        {error ? (
          <EmptyState icon="warning" title={errorText(t, error) ?? t("df.noText")}>
            <Button icon="compare" title={t("common.retry")} onPress={again} />
          </EmptyState>
        ) : papers ? (
          <Working papers={papers} step={step} onCancel={back ?? goBack} />
        ) : null}
      </>,
    );

  const listed = verdict === "differs" || verdict === "maybe" || (verdict === "strangers" && anyway);
  const buttons = listed ? (
    <Ways>
      {wide ? null : <Button kind="secondary" icon="pages" title={t("df.pages")} onPress={openPages} style={WAY} />}
      <Button kind="hero" icon="share" title={t("df.share")} onPress={report.open} style={MAIN_WAY} />
    </Ways>
  ) : verdict === "same" ? (
    <Ways>
      {wide ? null : <Button kind="secondary" icon="pages" title={t("df.pages")} onPress={openPages} style={WAY} />}
      <Button kind="hero" icon="compare" title={t("df.again")} onPress={another} style={MAIN_WAY} />
    </Ways>
  ) : null;
  const list = (
    <ResultList
      papers={papers}
      result={result}
      told={told}
      verdict={verdict}
      width={wide ? LIST : width}
      side={wide ? 0 : free}
      chosen={wide || paging ? view.chosen : null}
      beside={wide}
      onOpen={open}
      onAnswer={answer}
      anyway={anyway}
      onAnyway={() => setAnyway(true)}
      onAnother={another}
      onScroll={onScroll}
      bottom={buttons ? 20 : insets.bottom + 24}
    />
  );
  const swapButton = verdict === "noText" ? undefined : <IconButton icon="swapSides" label={t("df.swap")} size={44} onPress={swap} />;
  const stage = <PagesStage papers={papers} result={result} told={told} view={view} onView={setView} />;
  const shown = papers[view.side];
  const pageTitle = shown.state.pages.length > 1 ? t("pi.pageOf", { n: view.page + 1, count: shown.state.pages.length }) : t("df.at", { page: 1 });

  if (wide)
    return screen(
      <>
        {/* From edge to edge, like the two parts below it. */}
        <ColumnLimit max={Infinity}>{bar(t("df.result"), `${shown.doc.title} · ${pageTitle}`, swapButton)}</ColumnLimit>
        <View style={{ flex: 1, flexDirection: "row" }}>
          <View style={{ flex: 1 }}>{stage}</View>
          <View style={{ width: LIST, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.border }}>
            {list}
            {buttons ? (
              <ColumnLimit max={LIST} framed>
                <BottomBar>{buttons}</BottomBar>
              </ColumnLimit>
            ) : null}
          </View>
        </View>
        {report.ui}
      </>,
    );
  // The list stays where it is below the page: back from there one stands at the same place.
  return screen(
    <>
      <View style={{ flex: 1 }} pointerEvents={paging ? "none" : "auto"} accessibilityElementsHidden={paging} importantForAccessibility={paging ? "no-hide-descendants" : "auto"}>
        {bar(t("df.result"), undefined, swapButton, under)}
        <Animated.View entering={FadeIn.duration(220)} style={{ flex: 1 }}>
          {list}
        </Animated.View>
        {buttons ? <BottomBar>{buttons}</BottomBar> : null}
      </View>
      {paging ? (
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(130)} style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
          {bar(pageTitle, shown.doc.title, swapButton)}
          <View style={{ flex: 1 }}>{stage}</View>
          {GROUPS.some((g) => told[g].length > 0) ? (
            <View style={{ backgroundColor: c.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.08)" : "0 -6px 22px -6px rgba(31,45,92,0.18)", paddingTop: 10, paddingBottom: Math.max(insets.bottom, 12) + 6, paddingHorizontal: free }}>
              <PlaceBar told={told} read={result.read.a || result.read.b} view={view} onView={setView} onAnswer={answer} />
            </View>
          ) : (
            <View style={{ height: insets.bottom, backgroundColor: c.bgSecondary }} />
          )}
        </Animated.View>
      ) : null}
      {report.ui}
    </>,
  );
}

function Working({ papers, step, onCancel }: { papers: Papers; step: Step | null; onCancel: () => void }) {
  const { t, i18n } = useApp();
  const { width, height } = useColumn();
  const reading = step?.what === "read" ? step : null;
  const first = reading ? reading.page <= papers.a.state.pages.length : true;
  const w = Math.min(200, (width - 2 * pageInset - 28) / 2);
  return (
    <Animated.View entering={FadeIn.duration(160)} style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 34, paddingHorizontal: pageInset, paddingBottom: 40 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 28 }}>
        <Cover paper={papers.a} width={w} maxHeight={height * 0.36} light={!reading || first} bare />
        <Cover paper={papers.b} width={w} maxHeight={height * 0.36} light={!reading || !first} bare />
      </View>
      <View accessibilityLiveRegion="polite" style={{ alignItems: "center", gap: 14 }}>
        <Txt v="headline" center tabular>
          {reading ? t("df.reading", { page: i18n.number(reading.page), total: i18n.number(reading.total) }) : t("df.comparing")}
        </Txt>
        <ProgressBar value={reading ? (reading.page - 1) / (reading.total + 1) : step ? 0.97 : 0} width={220} />
        <Button kind="text" title={t("common.cancel")} onPress={onCancel} />
      </View>
    </Animated.View>
  );
}
