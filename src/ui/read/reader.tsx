/**
 * 提取文字: the page above, its text below. What is picked in one is marked in the other, so that a
 * doubtful word is checked at a glance. Corrections belong to the page: search and the PDF follow.
 */
import { detectLanguages } from "@freedomscan/ocr/documents";
import type { ScriptId } from "@freedomscan/ocr/scripts";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import { GestureDetector, ScrollView, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { contactOf } from "../../lib/read/contact.ts";
import { distinct, findEntities, type Entity } from "../../lib/read/entities.ts";
import { findIn } from "../../lib/read/find.ts";
import { allPlaces, around, corrected, headings, offsetAt, placesOf, plain, showText, unsure, wholeWords, wordAt, type Shown, type Wrap } from "../../lib/read/page-text.ts";
import { latinVoice, sentences } from "../../lib/read/sentences.ts";
import { withLayout } from "../../lib/words/layout.ts";
import { doWith } from "../../native/do-with.ts";
import { docs, type PageOcr } from "../../native/docs.ts";
import { offlineModels } from "../../native/models.ts";
import { packOf } from "../../native/script-models.ts";
import { canSpeak, openVoiceSettings, useSpeaker } from "../../native/speech.ts";
import { useApp } from "../../state/app.tsx";
import { useDocText } from "../../state/doc-text.ts";
import { usePageUri, type OpenDocument } from "../../state/docs.ts";
import { usePref } from "../../state/prefs.ts";
import { Thinking } from "../ai.tsx";
import { ask } from "../ask.tsx";
import { useColumn } from "../column.tsx";
import { copyWords, systemShowsCopies } from "../copy.ts";
import { useDelivery } from "../deliver.tsx";
import { toastError } from "../errors.ts";
import { Button, Chip, EmptyState, IconButton, MenuList, SearchField, Sheet, Txt, useKeyboardHeight } from "../kit.tsx";
import { isReducedMotion } from "../motion.ts";
import { NavBar } from "../nav-bar.tsx";
import { BusyOverlay } from "../progress.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { useBack } from "../use-back.ts";
import { EntityChip, ReadBar, SpeakBar, type BarAction } from "./bars.tsx";
import { ContactSheet } from "./contact-sheet.tsx";
import { PageStepper } from "./page-stepper.tsx";
import { ScriptCard, ScriptLine, ScriptSheet, useScriptOffer } from "./script-offer.tsx";
import { ShareText } from "./share-text.tsx";
import { TextBody, type Styled, type TextBodyHandle } from "./text-body.tsx";
import { TextPicture, type Grip, type Mark } from "./text-picture.tsx";

/** The strip with the grip above the text. */
const GRIP = 26;
const MS = 240;
const isWrap = (v: unknown): v is Wrap => v === "flow" || v === "lines";
const CARDS: ReadonlySet<string> = new Set(["business_card", "id_card", "passport", "drivers_license", "insurance_card"]);
const isShare = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1;
const isRate = (v: unknown): v is number => typeof v === "number" && v >= 0.5 && v <= 3;

interface Pick {
  start: number;
  end: number;
  from: "text" | "picture";
}

export function Reader({ open: { doc, state }, first, contactFirst = false }: { open: OpenDocument; first?: string; contactFirst?: boolean }) {
  const app = useApp();
  const { t, i18n, locale, region } = app;
  const { c, scheme } = useTheme();
  const { side, window: width } = useColumn();
  const keyboard = useKeyboardHeight();
  const delivery = useDelivery(doc);
  const pages = state.pages;
  const [at, setAt] = useState(() => Math.max(0, pages.findIndex((p) => p.key === first)));
  const page = pages[Math.min(at, pages.length - 1)]!;
  useEffect(() => {
    if (at >= pages.length) setAt(pages.length - 1);
  }, [pages.length]);
  const all = useDocText(doc.id, state, at);
  const uri = usePageUri(doc.id, page, "image");
  const thumb = usePageUri(doc.id, page, "thumb");
  // On a card every line is something of its own.
  const byLine = CARDS.has(doc.type);
  const [wrap, setWrap] = usePref<Wrap>(byLine ? "text.wrap.card" : "text.wrap", byLine ? "lines" : "flow", isWrap);

  // What was just corrected stands there until it has been read back.
  const latest = useRef<{ key: string; ocr: PageOcr | null } | null>(null);
  const found = all.pages.find((p) => p.key === page.key);
  if (found) latest.current = { key: page.key, ocr: found.ocr };
  const ocr = found ? found.ocr : latest.current?.key === page.key ? latest.current.ocr : undefined;
  const shown = useMemo<Shown | null>(() => (ocr ? showText(ocr, wrap) : null), [ocr, wrap]);
  const text = shown?.text ?? "";
  // A script nobody on this phone can read yet. When its reader has arrived the page is read once more.
  const offer = useScriptOffer(ocr?.layout?.wants, doc.id);
  const reading = ocr === undefined || (!found && page.ocr === null) || offer?.here === true;
  const empty = !reading && text.trim() === "";

  const [pick, setPick] = useState<Pick | null>(null);
  /** Correcting: where the cursor starts, and the text the field starts with. */
  const [editing, setEditing] = useState<{ from: number; text: string } | null>(null);
  const draft = useRef("");
  const [live, setLive] = useState<Shown | null>(null);
  const body = useRef<TextBodyHandle>(null);
  const [menu, setMenu] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [adding, setAdding] = useState(contactFirst);
  const [again, setAgain] = useState<{ stop: AbortController; script?: ScriptId } | null>(null);
  const [asking, setAsking] = useState(false);
  const coming = useScriptOffer(again?.script);
  const chosen = pick && pick.end > pick.start ? pick : null;
  const [finding, setFinding] = useState<string | null>(null);

  const goTo = useCallback((i: number) => {
    setAt(i);
    setPick(null);
    setEditing(null);
  }, []);

  // The divider -------------------------------------------------------------------------------------
  const [area, setArea] = useState(0);
  const [share, setShare] = usePref<number>("text.split", 0.42, isShare);
  const split = useSharedValue(0);
  const from = useSharedValue(0);
  const [rested, setRested] = useState(0);
  const typing = (editing !== null || finding !== null) && keyboard > 0;
  const most = Math.max(0, area - 150);
  const settled = typing ? Math.min(170, area * 0.36) : Math.round(share * area) < 60 ? 0 : Math.min(most, Math.round(share * area));
  useEffect(() => {
    if (area === 0) return;
    split.value = split.value === 0 && share > 0 && rested === 0 ? settled : withTiming(settled, { duration: isReducedMotion() ? 0 : MS });
    setRested((n) => n + 1);
  }, [area, settled]);
  const dropped = (y: number, v: number) => {
    const stops = [0, 0.28, 0.42, 0.62, 0.8].map((k) => k * area).filter((s) => s <= most + 1);
    const aim = y + v * 0.12;
    const to = stops.reduce((a, b) => (Math.abs(b - aim) < Math.abs(a - aim) ? b : a), 0);
    split.value = withTiming(to, { duration: MS });
    setShare(area > 0 ? to / area : 0.42);
    setRested((n) => n + 1);
  };
  const drag = usePanGesture({
    enabled: !typing,
    minDistance: 3,
    onActivate: () => {
      "worklet";
      from.value = split.value;
    },
    onUpdate: (e) => {
      "worklet";
      split.value = Math.min(most, Math.max(0, from.value + e.translationY));
    },
    onDeactivate: (e) => {
      "worklet";
      scheduleOnRN(dropped, split.value, e.velocityY);
    },
  });
  const panel = useAnimatedStyle(() => ({ top: split.value }));

  // What stands out -----------------------------------------------------------------------------------
  const entities = useMemo(() => (text ? findEntities(text, { locale, region }) : []), [text, locale, region]);
  const buttons = useMemo(() => distinct(entities), [entities]);
  const doubts = useMemo(() => (shown ? unsure(shown) : []), [shown]);
  const doubt = useRef(-1);
  useEffect(() => void (doubt.current = -1), [shown]);

  const [hit, setHit] = useState(0);
  const texts = useMemo(() => (finding === null ? [] : all.pages.map((p) => ({ page: p.page - 1, text: p.key === page.key ? text : p.ocr ? (showText(p.ocr, wrap)?.text ?? "") : "" }))), [finding === null, all.pages, wrap, text]);
  const hits = useMemo(() => (finding ? findIn(texts.map((x) => x.text), finding).map((h) => ({ ...h, page: texts[h.at]!.page })) : []), [texts, finding]);
  const current = hits[Math.min(hit, hits.length - 1)];
  useEffect(() => {
    // The next place from here on.
    const n = hits.findIndex((h) => h.page >= at);
    setHit(Math.max(0, n));
  }, [finding]);
  useEffect(() => {
    if (!current) return;
    if (current.page !== at) goTo(current.page);
    else body.current?.show(current.start);
  }, [current?.page, current?.start, at, text]);

  // The voice -----------------------------------------------------------------------------------------
  const [rate, setRate] = usePref<number>("text.rate", 1, isRate);
  const spoken = useMemo(() => {
    const own = ocr?.layout ? detectLanguages(text) : [];
    return sentences(text, { chinese: locale === "zh-Hans" || own[0] === "zh-Hans" ? "zh-CN" : "zh-TW", latin: latinVoice(own, locale) });
  }, [text, locale]);
  /** The voice has come to the end of a page and goes on with the next one that has text. */
  const goesOn = useRef(false);
  const speaker = useSpeaker(spoken, text, rate, {
    onMissing: () => toast(t("rd.say.none"), { tone: "warning", action: { label: t("rd.say.get"), onPress: () => void openVoiceSettings() } }),
    onEnd: () => {
      if (at + 1 >= pages.length) return;
      goesOn.current = true;
      goTo(at + 1);
    },
  });
  useEffect(() => {
    if (!goesOn.current || reading) return;
    if (spoken.length > 0) {
      goesOn.current = false;
      speaker.start(0);
    } else if (at + 1 < pages.length) goTo(at + 1);
    else goesOn.current = false;
  }, [spoken, reading, at]);
  const said = speaker.state === "off" ? undefined : spoken[speaker.at];
  useEffect(() => {
    if (said) body.current?.show(said.start);
  }, [said]);
  useEffect(() => {
    if (speaker.state !== "off") speaker.stop();
  }, [page.key, wrap]);

  // Marks ---------------------------------------------------------------------------------------------
  const base = editing ? (live ?? shown) : shown;
  const lines = useMemo(() => (shown ? allPlaces(shown) : []), [shown]);
  const here = pick && !chosen && base ? wordAt(base.text, pick.start) : null;
  const marks = useMemo<Mark[]>(() => {
    if (!base) return [];
    const of = (kind: Mark["kind"], start: number, end: number): Mark[] => placesOf(base, start, end).map((at) => ({ kind, at }));
    return [
      ...(editing ? [] : doubts.slice(0, 80).flatMap((d) => of("unsure", d.start, d.end))),
      ...(editing ? [] : hits.filter((h) => h.page === at).flatMap((h) => of(h === current ? "hitNow" : "hit", h.start, h.end))),
      ...(said ? of("spoken", said.start, said.end) : []),
      ...(chosen ? of("chosen", chosen.start, chosen.end) : []),
      ...(here ? of("here", here.start, here.end) : []),
    ];
  }, [base, doubts, hits, current, said, pick, editing, at]);
  const titles = useMemo(() => (shown ? headings(shown) : []), [shown]);
  const looks = useMemo<Styled[]>(
    () => [
      ...titles.map((h) => ({ ...h, look: "title" as const })),
      ...entities.map((e) => ({ start: e.start, end: e.end, look: "entity" as const })),
      ...doubts.map((d) => ({ ...d, look: "unsure" as const })),
      ...hits.filter((h) => h.page === at).map((h) => ({ start: h.start, end: h.end, look: h === current ? ("hitNow" as const) : ("hit" as const) })),
      ...(said ? [{ start: said.start, end: said.end, look: "spoken" as const }] : []),
    ],
    [titles, entities, doubts, hits, current, said, at],
  );
  const ends = useMemo(() => {
    if (!chosen || !base) return null;
    const list = placesOf(base, chosen.start, chosen.end);
    return list.length > 0 ? { start: list[0]!, end: list[list.length - 1]! } : null;
  }, [chosen?.start, chosen?.end, base]);
  const target = said ?? (current && current.page === at && finding ? current : null) ?? (pick?.from === "text" ? (chosen ? { start: chosen.start, end: Math.min(chosen.end, chosen.start + 12) } : here) : null);
  const look = useMemo(() => {
    const box = target && base ? around(placesOf(base, target.start, target.end)) : null;
    return box ? { key: `${page.key}:${target!.start}:${typing}:${said ? "s" : ""}`, box, close: typing } : null;
  }, [target?.start, target?.end, base, typing, page.key]);

  // Picking -------------------------------------------------------------------------------------------
  const choose = useCallback((start: number, end: number) => {
    setPick((p) => (p && p.start === start && p.end === end ? p : { start, end, from: "text" }));
  }, []);
  const tap = (x: number, y: number, reach: number) => {
    if (!base) return;
    const hitAt = offsetAt(base, x, y, reach);
    if (!hitAt) {
      setPick(null);
      body.current?.leave();
      return;
    }
    if (editing) return body.current?.choose(hitAt.offset, hitAt.offset);
    const { start, end } = hitAt.printed;
    setPick({ start, end, from: "picture" });
    body.current?.choose(start, end);
  };
  const anchor = useRef<{ start: number; end: number } | null>(null);
  const grip = (g: Grip, phase: "begin" | "move" | "done", x: number, y: number, reach: number) => {
    if (!base || editing) return;
    const p = offsetAt(base, x, y, phase === "begin" && g === "new" ? reach : 0.5);
    if (phase === "begin") {
      anchor.current = g === "new" ? (p ? wordAt(base.text, p.offset) : null) : chosen ? (g === "start" ? { start: chosen.end, end: chosen.end } : { start: chosen.start, end: chosen.start }) : null;
      if (anchor.current && g === "new") {
        void Haptics.selectionAsync().catch(() => undefined);
        setPick({ ...anchor.current, from: "picture" });
      }
      return;
    }
    const a = anchor.current;
    if (!a || !p) return;
    const next = wholeWords(base.text, Math.min(a.start, p.offset), Math.max(a.end, p.offset));
    if (next.end > next.start) setPick((old) => (old && old.start === next.start && old.end === next.end ? old : { ...next, from: "picture" }));
    if (phase === "done") {
      anchor.current = null;
      if (next.end > next.start) body.current?.choose(next.start, next.end);
    }
  };
  const nextDoubt = () => {
    doubt.current = (doubt.current + 1) % doubts.length;
    const d = doubts[doubt.current]!;
    setPick({ ...d, from: "text" });
    body.current?.choose(d.start, d.end);
  };

  // Correcting ----------------------------------------------------------------------------------------
  const edit = () => {
    speaker.stop();
    setFinding(null);
    draft.current = text;
    setLive(null);
    const from = pick?.start ?? body.current?.first() ?? 0;
    setPick({ start: from, end: from, from: "text" });
    setEditing({ from, text });
  };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const type = (now: string) => {
    draft.current = now;
    // Cut or pasted with the phone's own menu.
    if (!editing) {
      if (now === text) return;
      speaker.stop();
      setFinding(null);
      setEditing({ from: Math.min(now.length, pick?.start ?? 0), text: now });
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (ocr && shown) setLive(showText(corrected(ocr, shown, draft.current), wrap));
    }, 260);
  };
  const changed = () => shown !== null && draft.current !== shown.text;
  const finish = async (keep: boolean) => {
    clearTimeout(timer.current);
    Keyboard.dismiss();
    const said = draft.current;
    setEditing(null);
    setLive(null);
    setPick(null);
    if (!keep || !ocr || !shown || said === shown.text) return;
    const next = corrected(ocr, shown, said);
    latest.current = { key: page.key, ocr: next };
    try {
      await docs.setPageText(doc.id, page.key, next);
      toast(t("rd.saved"), { tone: "success", action: { label: t("common.undo"), onPress: () => void docs.undoLast(doc.id) } });
    } catch (e) {
      latest.current = { key: page.key, ocr };
      toastError(t, e, doc.title);
    }
  };
  const leaveEdit = () => {
    if (!changed()) return void finish(false);
    ask(t("rd.keep"), undefined, [
      { text: t("rd.keep.no"), style: "destructive", onPress: () => void finish(false) },
      { text: t("rd.keep.yes"), onPress: () => void finish(true) },
    ]);
  };
  useBack(editing ? leaveEdit : finding !== null ? () => setFinding(null) : speaker.state !== "off" ? speaker.stop : chosen ? () => (setPick(null), body.current?.leave()) : null);

  const reread = async (script?: ScriptId | "base") => {
    const stop = new AbortController();
    const pack = script && script !== "base" ? packOf(script) : null;
    setAgain({ stop, ...(pack ? { script: script as ScriptId } : {}) });
    const cancel = () => pack && offlineModels.cancel(pack);
    stop.signal.addEventListener("abort", cancel);
    try {
      if (pack) await offlineModels.fetch(pack);
      await docs.readPageAgain(doc.id, page.key, { signal: stop.signal, ...(script ? { script } : {}) });
      toast(t("rd.again.done"), { tone: "success", action: { label: t("common.undo"), onPress: () => void docs.undoLast(doc.id) } });
    } catch (e) {
      if (stop.signal.aborted) return;
      const state = pack ? offlineModels.state(pack) : null;
      if (state?.kind === "absent" && state.failed) toast(t(`aix.model.${state.failed}`), { tone: "warning" });
      else toastError(t, e, doc.title);
    } finally {
      stop.signal.removeEventListener("abort", cancel);
      setAgain(null);
    }
  };
  const readAgain = () => {
    setMenu(false);
    setTimeout(() => ask(t("rd.again"), t("rd.again.d"), [{ text: t("common.cancel"), style: "cancel" }, { text: t("rd.again.go"), onPress: () => void reread() }]), 320);
  };

  // Taking it along -----------------------------------------------------------------------------------
  const textOf = async (keys: readonly string[], signal?: AbortSignal): Promise<string> => {
    const out: string[] = [];
    for (const k of keys) {
      if (signal?.aborted) throw signal.reason;
      const known = all.pages.find((p) => p.key === k)?.ocr ?? null;
      const p = pages.find((x) => x.key === k)!;
      const o = known ?? (await docs.pageText(doc.id, k).catch(() => null));
      const s = o ? (showText(withLayout(o, { width: p.width, height: p.height }), wrap)?.text ?? o.text) : "";
      if (s.trim()) out.push(plain(s).trim());
    }
    return out.join("\n\n");
  };
  const copy = async () => {
    if (chosen) return copyWords(plain(text.slice(chosen.start, chosen.end)), t("aix.hand.copied"));
    await copyWords(plain(text).trim(), t("aix.hand.copied"));
    if (pages.length === 1) return;
    // The system's picture shows the first lines, the same as before: nobody could see that it is everything now.
    const whole = async () => copyWords(await textOf(pages.map((p) => p.key)), t("rd.copied.all", { count: pages.length }), true);
    toast(t("rd.copied.page", { page: at + 1 }), { tone: "success", aboveCopy: systemShowsCopies, action: { label: t("rd.copied.rest", { count: pages.length }), onPress: () => void whole() } });
  };
  const use = async (e: Entity) => {
    if (!(await doWith(e, { title: doc.title, locale }))) toast(t("rd.do.none"), { tone: "warning" });
  };

  // A business card: the side in view first, then the back of it.
  const isCard = doc.type === "business_card";
  const contact = useMemo(() => {
    const front = isCard ? all.pages.find((p) => p.key === page.key) : undefined;
    return front ? contactOf([front.core, ...(pages.length === 2 ? all.pages.filter((p) => p !== front).map((p) => p.core) : [])], doc.meta.fields, { locale, region, fax: t("rd.ct.fax") }) : null;
  }, [isCard, all.pages, page.key, doc.meta.fields]);

  const listen: BarAction[] = canSpeak ? [{ icon: "speak", label: t("rd.listen"), disabled: empty || reading, onPress: () => speaker.start(chosen ? Math.max(0, spoken.findIndex((s) => s.end > chosen.start)) : 0) }] : [];
  const copyLabel = t(chosen ? "rd.copy.some" : pages.length > 1 ? "rd.copy.page" : "rd.copy.all");
  const actions: BarAction[] = [
    { icon: "edit", label: t("common.edit"), disabled: empty || reading, onPress: edit },
    ...(isCard ? [{ icon: "copy" as const, label: t("common.copy"), disabled: empty || reading, onPress: () => void copy() }] : listen),
    { icon: "translate", label: t("rd.translate"), disabled: empty || reading, onPress: () => router.push(`/doc/${doc.id}/translate?page=${page.key}` as never) },
    { icon: "share", label: t("common.share"), disabled: empty || reading, onPress: () => setSharing(true) },
  ];
  const subtitle = pages.length > 1 && all.reading ? t("aix.ask.reading", { done: all.pages.length, total: all.total }) : text ? t("aix.ask.chars", { count: i18n.number(Array.from(text.replace(/\s/g, "")).length) }) : doc.title;

  return (
    <View style={{ flex: 1, paddingBottom: typing ? keyboard : 0 }}>
      {editing ? (
        <NavBar title={t("rd.edit.title")} icon="close" onBack={leaveEdit} actions={<Button size="sm" title={t("common.done")} onPress={() => void finish(true)} style={{ marginRight: 8 }} />} />
      ) : finding !== null ? (
        <FindBar value={finding} onChange={setFinding} count={hits.length} at={hits.length > 0 ? Math.min(hit, hits.length - 1) : -1} onStep={(by) => hits.length > 0 && setHit((n) => (Math.min(n, hits.length - 1) + by + hits.length) % hits.length)} onClose={() => setFinding(null)} />
      ) : (
        <NavBar
          title={t("tool2.text")}
          subtitle={subtitle}
          busy={all.reading}
          actions={
            <>
              <IconButton icon="search" label={t("rd.find")} disabled={empty && !all.hasText} onPress={() => setFinding("")} size={44} />
              <IconButton icon="moreVert" label={t("common.more")} onPress={() => setMenu(true)} size={44} />
            </>
          }
        />
      )}
      <View style={{ flex: 1, overflow: "hidden" }} onLayout={(e) => setArea(e.nativeEvent.layout.height)}>
        {area > 0 ? (
          <TextPicture
            uri={uri}
            placeholder={thumb}
            aspect={page.width / Math.max(1, page.height)}
            width={width}
            height={area}
            room={split}
            rested={rested}
            lines={lines}
            marks={marks}
            ends={editing ? null : ends}
            look={look}
            onTap={tap}
            onGrip={editing ? undefined : grip}
            label={t("rd.picture", { page: at + 1 })}
          />
        ) : null}
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: c.surface,
              borderTopLeftRadius: radius.xl,
              borderTopRightRadius: radius.xl,
              boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.08)" : "0 -6px 22px -6px rgba(31,45,92,0.18)",
            },
            panel,
          ]}
        >
          <GestureDetector gesture={drag}>
            <View
              collapsable={false}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={t("rd.divider")}
              accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
              onAccessibilityAction={(e) => dropped(split.value + (e.nativeEvent.actionName === "increment" ? 0.18 : -0.18) * area, 0)}
              style={{ height: GRIP, alignItems: "center", justifyContent: "center" }}
            >
              <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.borderStrong }} />
            </View>
          </GestureDetector>
          {!editing && (pages.length > 1 || doubts.length > 0 || buttons.length > 0) ? (
            <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: (pages.length > 1 ? 6 : 0) + side, paddingRight: side, minHeight: 44, marginTop: -4 }}>
              {pages.length > 1 ? <PageStepper docId={doc.id} pages={pages} at={at} onPage={goTo} /> : null}
              <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingLeft: pages.length > 1 ? 4 : pageInset, paddingRight: pageInset, alignItems: "center" }}>
                {doubts.length > 0 ? <Chip icon="eye" label={t("rd.unsure", { count: doubts.length })} onPress={nextDoubt} /> : null}
                {buttons.map((e) => (
                  <EntityChip key={`${e.kind}${e.start}`} entity={e} onPress={() => void use(e)} />
                ))}
              </ScrollView>
            </View>
          ) : null}
          {reading ? (
            <View style={{ alignItems: "center", gap: 12, paddingTop: 36 }}>
              <Thinking />
              <Txt v="secondary" color={c.textSecondary}>
                {t("rd.reading")}
              </Txt>
            </View>
          ) : all.failed.has(page.key) ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingBottom: 24 }}>
              <EmptyState icon="text" compact title={t("rd.failed", { count: 1 })}>
                <Button kind="tonal" size="sm" icon="refresh" title={t("common.retry")} style={{ alignSelf: "center" }} onPress={all.again} />
              </EmptyState>
            </ScrollView>
          ) : empty ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingBottom: 24 }}>
              {offer ? (
                <ScriptCard offer={offer} />
              ) : (
                <EmptyState icon="text" compact title={t("rd.none")} body={t("rd.none.d")}>
                  <Button kind="tonal" size="sm" icon="crop" title={t("rd.none.crop")} style={{ alignSelf: "center" }} onPress={() => router.push(`/doc/${doc.id}/crop?page=${page.key}` as never)} />
                </EmptyState>
              )}
            </ScrollView>
          ) : (
            <>
              {offer && !editing ? (
                <View style={{ paddingHorizontal: pageInset, paddingBottom: 10 }}>
                  <ScriptLine offer={offer} />
                </View>
              ) : null}
              <TextBody key={page.key} ref={body} text={editing?.text ?? text} now={live?.text} looks={looks} editing={editing !== null} startAt={editing?.from} onChoose={choose} onType={type} label={t("rd.text", { page: at + 1 })} />
            </>
          )}
        </Animated.View>
      </View>
      {editing || typing ? null : speaker.state !== "off" ? (
        <SpeakBar speaker={speaker} count={spoken.length} rate={rate} onRate={setRate} />
      ) : (
        <ReadBar actions={actions} main={isCard && !chosen ? { icon: "personAdd", label: t("rd.ct.add"), disabled: empty || reading, onPress: () => setAdding(true) } : { icon: "copy", label: copyLabel, disabled: empty || reading, onPress: () => void copy() }} />
      )}
      {/* Behind the keyboard, which may be see-through or no more than a narrow bar. */}
      {editing || typing ? <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: keyboard + 10, backgroundColor: c.surface }} /> : null}
      <Sheet visible={menu} onClose={() => setMenu(false)} title={t("common.more")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: wrap === "lines" ? "check" : "alignLeft", label: t("rd.lines"), onPress: () => (setMenu(false), setPick(null), setWrap(wrap === "lines" ? "flow" : "lines")) },
            { icon: "selectAll", label: t("dl.selectAll"), disabled: empty || reading, onPress: () => (setMenu(false), setTimeout(() => body.current?.choose(0, text.length), 320)) },
            { icon: "language", label: t("rd.script"), disabled: reading, onPress: () => (setMenu(false), setTimeout(() => setAsking(true), 320)) },
            { icon: "refresh", label: t("rd.again"), disabled: reading, onPress: readAgain },
          ]}
        />
      </Sheet>
      <ScriptSheet visible={asking} onPick={(script) => setTimeout(() => void reread(script), 320)} onClose={() => setAsking(false)} />
      <ShareText visible={sharing} onClose={() => setSharing(false)} doc={doc} keys={pages.map((p) => p.key)} at={at} textOf={textOf} delivery={delivery} />
      {isCard ? <ContactSheet contact={contact} visible={adding && !reading && !empty} onClose={() => setAdding(false)} delivery={delivery} /> : null}
      {delivery.sheet}
      <BusyOverlay
        visible={again !== null}
        art="text"
        title={coming?.share != null ? t("rd.want.loading", { percent: `${Math.floor(coming.share * 100)}%` }) : t("rd.reading")}
        value={coming?.share ?? null}
        cancelLabel={t("common.cancel")}
        onCancel={() => again?.stop.abort()}
      />
    </View>
  );
}

function FindBar({ value, onChange, count, at, onStep, onClose }: { value: string; onChange: (v: string) => void; count: number; at: number; onStep: (by: 1 | -1) => void; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  return (
    <View style={{ backgroundColor: c.bg }}>
      <NavBar
        title=""
        onBack={onClose}
        actions={
          <View style={{ position: "absolute", left: 46 + side, right: 4 + side, top: 0, bottom: 0, flexDirection: "row", alignItems: "center", gap: 2 }}>
            <View style={{ flex: 1 }}>
              <SearchField value={value} onChangeText={onChange} placeholder={t("rd.find")} label={t("rd.find")} autoFocus onSubmit={() => onStep(1)} />
            </View>
            {value.trim() ? (
              <Txt v="footnote" color={count > 0 ? c.textSecondary : c.danger} tabular style={{ minWidth: 48, textAlign: "center" }}>
                {count > 0 ? `${at + 1} / ${count}` : t("rd.find.none")}
              </Txt>
            ) : null}
            <IconButton icon="moveUp" label={t("rd.find.prev")} size={40} disabled={count < 2} onPress={() => onStep(-1)} />
            <IconButton icon="moveDown" label={t("rd.find.next")} size={40} disabled={count < 2} onPress={() => onStep(1)} />
          </View>
        }
      />
    </View>
  );
}
