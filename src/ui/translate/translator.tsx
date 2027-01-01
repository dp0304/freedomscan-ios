/**
 * 拍照翻譯: the page as it is, in another language. The user's AI account translates, or the phone itself
 * once it has the language pack; without either the text goes to a translation app and its answer comes
 * back to the same place on the page.
 */
import { readAnswer, translatable, type AiInputs } from "@freedomscan/ai";
import { detectLanguages } from "@freedomscan/ocr/documents";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import type { PageOcr } from "../../lib/library/pages.ts";
import type { OfficePage } from "../../lib/office/types.ts";
import { fileName } from "../../lib/pictures/names.ts";
import { pageLang } from "../../lib/pictures/lang.ts";
import { headings, isUnread, plain, showText } from "../../lib/read/page-text.ts";
import { sentences } from "../../lib/read/sentences.ts";
import type { Said } from "../../lib/translate/engine.ts";
import { likelyTarget, spelled, spokenAs, tongueName, tongueOf } from "../../lib/translate/languages.ts";
import { jobsOf, ocrIn, pageIn } from "../../lib/translate/page.ts";
import { source, useAi } from "../../native/ai.ts";
import { MIME, type OutFile } from "../../native/deliver.ts";
import { docs } from "../../native/docs.ts";
import { engine } from "../../native/engine/index.ts";
import { writeCacheFile } from "../../native/files.ts";
import { readPage } from "../../native/office.ts";
import { keepAndStay, pdfOf, type OutPicture } from "../../native/picture-out.ts";
import { canSpeak, openVoiceSettings, speakOnce, useSpeaker } from "../../native/speech.ts";
import { openInTranslator } from "../../native/translate-app.ts";
import { useApp } from "../../state/app.tsx";
import { useDocText } from "../../state/doc-text.ts";
import type { OpenDocument } from "../../state/docs.ts";
import { usePref } from "../../state/prefs.ts";
import { AiNote, AiProblemCard, AiWorking, Thinking } from "../ai.tsx";
import { ask } from "../ask.tsx";
import { useColumn } from "../column.tsx";
import { copyWords } from "../copy.ts";
import { useDelivery } from "../deliver.tsx";
import { toastError } from "../errors.ts";
import { Surface } from "../ground.tsx";
import { HoldPill } from "../hold-pill.tsx";
import { Banner, BottomBar, Button, IconButton, MenuList, Segmented, Sheet, TextLink, Txt } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { BusyOverlay } from "../progress.tsx";
import { Bar, ReadBar, SpeakBar, type BarAction } from "../read/bars.tsx";
import { PageStepper } from "../read/page-stepper.tsx";
import { MAIN_WAY, Panel, WAY, Ways } from "../read/panel.tsx";
import { ScriptLine, useScriptOffer } from "../read/script-offer.tsx";
import { ShareSheet, type ShareFormat } from "../read/share-sheet.tsx";
import { TextBody, type Styled, type TextBodyHandle } from "../read/text-body.tsx";
import { pageInset, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { useBack } from "../use-back.ts";
import { ZoomPager } from "../zoom.tsx";
import { OfferBar, useOffer } from "./offline.tsx";
import { Pairs } from "./pairs.tsx";
import { TongueBar } from "./tongue-bar.tsx";
import { PieceCard, TranslatedPaper } from "./translated-paper.tsx";
import { isComplete, sheetOf, useTranslation, type Sheet as PageSheet, type Translated } from "./use-translation.ts";

type Look = "page" | "pairs" | "text";
const isLook = (v: unknown): v is Look => v === "page" || v === "pairs" || v === "text";
const isRate = (v: unknown): v is number => typeof v === "number" && v >= 0.5 && v <= 3;

const FORMATS: readonly ShareFormat<"jpg" | "pdf" | "docx" | "message">[] = [
  { id: "jpg", label: "tl.out.picture", icon: "photo", hue: "emerald" },
  { id: "pdf", label: "tl.out.pdf", icon: "imagesToPdf", hue: "coral" },
  { id: "docx", label: "rd.out.word", icon: "word", hue: "cobalt" },
  { id: "message", label: "rd.out.message", icon: "send", hue: "sky", message: true },
];

/** There are words, and they all are what they were: the page speaks that language already, or nobody translated it. */
const isSame = (s: PageSheet, d: Translated): boolean => jobsOf(s.ocr.layout, s.pieces, d.texts).length === 0;
const tonguePrinted = (ocr: PageOcr): string | undefined => tongueOf(ocr.languages?.length ? ocr.languages : detectLanguages(ocr.text));
const isReady = (s: PageSheet, d: Translated | undefined): d is Translated => isComplete(s, d) && (d!.picture !== null || isSame(s, d!));

export function TranslatorView({ open: { doc, state }, first }: { open: OpenDocument; first?: string }) {
  const app = useApp();
  const { t, i18n, locale } = app;
  const { c } = useTheme();
  const { side, window: width } = useColumn();
  const ai = useAi();
  const delivery = useDelivery(doc);
  const pages = state.pages;
  const [at, setAt] = useState(() => Math.max(0, pages.findIndex((p) => p.key === first)));
  const page = pages[Math.min(at, pages.length - 1)]!;
  useEffect(() => {
    if (at >= pages.length) setAt(pages.length - 1);
  }, [pages.length]);
  const all = useDocText(doc.id, state, at);
  const sheets = useMemo(() => new Map(all.pages.map((p) => [p.key, sheetOf(p)])), [all.pages]);
  const sheet = sheets.get(page.key);
  const ocr = all.pages.find((p) => p.key === page.key)?.ocr;
  // A script nobody on this phone can read yet: with next to nothing read there is nothing to translate.
  const script = useScriptOffer(ocr?.layout?.wants, doc.id);
  const reading = sheet === undefined || script?.here === true;
  const empty = !reading && (sheet === null || sheet!.pieces.length === 0 || isUnread(ocr));

  // The languages -------------------------------------------------------------------------------------
  const known = useRef<string | undefined>(undefined);
  // Found out once, so that the target doesn't change from page to page.
  known.current ??= [all.pages.find((p) => p.key === page.key), ...all.pages].map((p) => p?.ocr && !isUnread(p.ocr) && tonguePrinted(p.ocr)).find(Boolean) || undefined;
  const detected = known.current;
  const [saved, setSaved] = usePref<string>("translate.to", "");
  const [from, setFrom] = useState<string | undefined>();
  const [mine, setMine] = useState<string | null>(null);
  const to = mine ?? (saved && saved !== (from ?? detected) ? saved : likelyTarget(from ?? detected, locale));
  const name = tongueName(to, locale);
  const chooseTo = (code: string) => {
    if (code === from) setFrom(to);
    setMine(code);
    setSaved(code);
  };
  const swap = () => {
    const was = from ?? detected;
    if (!was) return;
    setFrom(to);
    setMine(was);
    setSaved(was);
  };

  // The work ------------------------------------------------------------------------------------------
  const tr = useTranslation({ doc, state, ai, from, detected, to, all });
  const offer = useOffer(tr.models);
  const done = sheet ? tr.of(sheet) : undefined;
  const ready = sheet ? isReady(sheet, done) : false;
  const same = ready && isSame(sheet!, done!);
  const isPrivate = doc.sensitivity === "sensitive";
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!sheet || empty || ready || tr.running || tr.problem) return;
    const id = [page.key, to, from].join("|");
    if (asked.current.has(id)) return;
    // Only the picture is missing: nothing is sent. Otherwise somebody has to be there to ask, and private papers wait for a tap.
    if (!isComplete(sheet, done) && (!tr.translator || (isPrivate && !tr.translator.offline))) return;
    const timer = setTimeout(() => {
      asked.current.add(id);
      void tr.go([page.key]);
    }, 350);
    return () => clearTimeout(timer);
  }, [sheet, ready, tr.running, tr.problem, to, from, tr.translator?.id]);

  // What is on the screen -----------------------------------------------------------------------------
  const [look, setLook] = usePref<Look>("translate.look", "page", isLook);
  const [area, setArea] = useState(0);
  const [original, setOriginal] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [sharing, setSharing] = useState(false);
  const body = useRef<TextBodyHandle>(null);
  const [part, setPart] = useState<{ start: number; end: number } | null>(null);
  useEffect(() => {
    setChosen(null);
    setPart(null);
    setOriginal(false);
  }, [page.key, to, look]);
  const shown = useMemo(() => (sheet && done ? showText({ ...sheet.ocr, layout: pageIn(sheet.ocr.layout, sheet.pieces, done.texts) }, "flow") : null), [sheet, done?.texts]);
  const text = shown?.text ?? "";
  // Numbers and names are the same in every language: they are no translation yet.
  const started = useMemo(() => Boolean(sheet && done && jobsOf(sheet.ocr.layout, sheet.pieces, done.texts).length > 0), [sheet, done?.texts]);
  const view: Look = started ? look : "page";
  const goTo = (i: number) => setAt(Math.min(pages.length - 1, Math.max(0, i)));

  const [rate, setRate] = usePref<number>("text.rate", 1, isRate);
  const spoken = useMemo(() => sentences(text, { chinese: "zh-TW", latin: spokenAs(to) }).map((s) => ({ ...s, language: spokenAs(to) })), [text, to]);
  const noVoice = () => toast(t("rd.say.none"), { tone: "warning", action: { label: t("rd.say.get"), onPress: () => void openVoiceSettings() } });
  const speaker = useSpeaker(spoken, text, rate, { onMissing: noVoice });
  const said = speaker.state === "off" ? undefined : spoken[speaker.at];
  useEffect(() => {
    if (said) body.current?.show(said.start);
  }, [said]);
  useEffect(() => {
    if (speaker.state !== "off") speaker.stop();
  }, [page.key, to]);
  const looks = useMemo<Styled[]>(() => [...(shown ? headings(shown) : []).map((h) => ({ ...h, look: "title" as const })), ...(said ? [{ start: said.start, end: said.end, look: "spoken" as const }] : [])], [shown, said]);
  const speak = (words: string) => void speakOnce(words, spokenAs(to)).then((ok) => ok || noVoice());
  const copy = (words: string) => copyWords(words, t("aix.hand.copied"));

  // Without an account --------------------------------------------------------------------------------
  const [waiting, setWaiting] = useState<"app" | "ai" | null>(null);
  useEffect(() => setWaiting(null), [page.key, to, ready]);
  const input = (s: PageSheet): AiInputs["translate"] => ({ blocks: s.pieces.map((p) => ({ id: p.id, text: p.text, kind: p.kind, page: s.page })), to: spelled(to), ...(from ? { from: spelled(from) } : {}), ...(doc.type === "other" ? {} : { about: i18n.docType(doc.type) }), sources: [source(doc)] });
  const take = async (s: PageSheet, answer: string): Promise<boolean> => {
    const r = readAnswer("translate", input(s), answer);
    if (!r) return false;
    setWaiting(null);
    await tr.take(s, r.blocks.map((b): Said => ({ id: b.id, text: b.text, ...(b.status === "failed" ? { skipped: true } : {}) })));
    return true;
  };
  const toApp = async () => {
    if (!sheet) return;
    // The same question as before every other hand-over of a private paper.
    if (isPrivate) {
      const yes = await new Promise<boolean>((resolve) => ask(t("tl.app"), t("aix.hand.sensitive"), [{ text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) }, { text: t("m.common.continue"), onPress: () => resolve(true) }]));
      if (!yes) return;
    }
    try {
      if (await openInTranslator(translatable(input(sheet)).map((b) => b.text.trim()).join("\n\n"), t("tl.app"))) setWaiting("app");
    } catch (e) {
      toastError(t, e, doc.title);
    }
  };
  const toAi = async () => {
    if (sheet && (await ai.handOff("translate", input(sheet)))) setWaiting("ai");
  };
  const paste = async () => {
    if (sheet && !(await take(sheet, await Clipboard.getStringAsync()))) toast(t("tl.back.none"), { tone: "warning" });
  };

  // Taking it along -----------------------------------------------------------------------------------
  const pictureOf = async (key: string, signal: AbortSignal): Promise<OutPicture> => {
    const p = pages.find((x) => x.key === key)!;
    const s = await tr.load(key, signal);
    const d = s ? tr.now(s) : undefined;
    if (s && d?.picture) return { ...d.picture, dpi: Math.round((p.dpi * d.picture.width) / Math.max(1, p.width)), ocr: ocrIn(s.ocr, s.ocr.layout, s.pieces, d.texts, d.places, to) };
    const own = await docs.ensurePageImage(doc.id, key);
    return { uri: own.uri, width: p.width, height: p.height, dpi: p.dpi, ocr: s?.ocr ?? null };
  };
  const title = t("tl.title", { title: doc.title, name });
  /** Every page is there or can be asked for. */
  const whole = pages.length > 1 && (tr.translator !== null || pages.every((p) => { const s = sheets.get(p.key); return s === null || (s !== undefined && (s.pieces.length === 0 || isReady(s, tr.of(s)))); }));
  const make = async (format: (typeof FORMATS)[number]["id"], scope: "page" | "all", signal: AbortSignal, onProgress: (v: number | null) => void): Promise<readonly OutFile[] | string | null> => {
    const keys = scope === "page" ? [page.key] : pages.map((p) => p.key);
    if (!(await tr.go(keys, { signal, onProgress: (v) => onProgress(v * (keys.length > 1 ? 0.8 : 0.1)) }))) return null;
    const base = fileName(scope === "page" && pages.length > 1 ? `${title} ${at + 1}` : title);
    if (format === "message") {
      const out: string[] = [];
      for (const key of keys) {
        const s = await tr.load(key, signal);
        const d = s ? tr.now(s) : undefined;
        const words = s ? (showText({ ...s.ocr, layout: d ? pageIn(s.ocr.layout, s.pieces, d.texts) : s.ocr.layout }, "flow")?.text ?? "") : "";
        if (words.trim()) out.push(plain(words).trim());
      }
      return out.join("\n\n");
    }
    if (format === "docx") {
      const list: OfficePage[] = [];
      for (const key of keys) {
        const s = await tr.load(key, signal);
        const d = s ? tr.now(s) : undefined;
        if (!s || !d) {
          list.push((await readPage(doc.id, key)).page);
          continue;
        }
        // Pictures and stamps are cut out of the page, the words come from the translation.
        const image = d.picture ?? (await docs.ensurePageImage(doc.id, key));
        const words: PageOcr = { ...s.ocr, text: plain(showText({ ...s.ocr, layout: pageIn(s.ocr.layout, s.pieces, d.texts) }, "flow")?.text ?? ""), languages: [to], layout: pageIn(s.ocr.layout, s.pieces, d.texts) };
        list.push({ image: image.uri, width: image.width, height: image.height, text: { uri: await writeCacheFile(JSON.stringify(words), "texts", `${key}-${to}.json`) } });
      }
      const f = await engine.call("office.write", { pages: list, format: "docx", title, word: "flow", sheets: "pages", ground: "none", language: pageLang(to) }, { lane: "bg", signal, onProgress: (v) => onProgress(0.8 + 0.2 * v) });
      return [{ uri: f.uri, name: `${base}.docx`, mime: MIME.docx }];
    }
    const pictures: OutPicture[] = [];
    for (const key of keys) pictures.push(await pictureOf(key, signal));
    if (format === "jpg") return pictures.map((p, i) => ({ uri: p.uri, name: `${base}${pictures.length > 1 ? ` ${i + 1}` : ""}.jpg`, mime: "image/jpeg" }));
    return [{ uri: await pdfOf(app, title, pictures, signal), name: `${base}.pdf`, mime: MIME.pdf }];
  };
  const [saving, setSaving] = useState<AbortController | null>(null);
  const save = async (keys: readonly string[]) => {
    const stop = new AbortController();
    setSaving(stop);
    try {
      if (!(await tr.go(keys, { signal: stop.signal }))) return;
      const list: OutPicture[] = [];
      for (const key of keys) list.push(await pictureOf(key, stop.signal));
      const folder = await app.library?.repo.getFolder(doc.folderId);
      stop.signal.throwIfAborted();
      await keepAndStay(app, { title, type: doc.type, pages: list, source: doc.meta.source.kind, folder: folder ?? null, sensitive: isPrivate });
    } catch (e) {
      if (!stop.signal.aborted) toastError(t, e, doc.title);
    } finally {
      setSaving(null);
    }
  };
  const keep = () => {
    if (!whole) return void save([page.key]);
    ask(t("tl.save.ask"), undefined, [
      { text: t("rd.out.page"), onPress: () => void save([page.key]) },
      { text: t("rd.out.all", { count: pages.length }), onPress: () => void save(pages.map((p) => p.key)) },
    ]);
  };

  useBack(speaker.state !== "off" ? speaker.stop : chosen ? () => setChosen(null) : part ? () => (setPart(null), body.current?.leave()) : waiting ? () => setWaiting(null) : null);

  const running = tr.running;
  const finished = running ? running.filter((k) => { const s = sheets.get(k); return s ? isReady(s, tr.of(s)) : false; }).length : 0;
  const painting = running && sheet && isComplete(sheet, done) && !ready;
  const piece = chosen && sheet ? sheet.pieces.find((p) => p.id === chosen) : undefined;
  const actions: BarAction[] = [
    ...(canSpeak ? [{ icon: "speak" as const, label: t("rd.listen"), onPress: () => (setLook("text"), setTimeout(() => speaker.start(part ? Math.max(0, spoken.findIndex((s) => s.end > part.start)) : 0), 60)) }] : []),
    { icon: "copy", label: t(part ? "rd.copy.some" : "common.copy"), onPress: () => void copy(part ? plain(text.slice(part.start, part.end)) : plain(text).trim()) },
    { icon: "importFile", label: t("tl.save"), onPress: keep },
  ];
  const items = [
    ...(pages.length > 1 && tr.translator ? [{ icon: "layers" as const, label: t("tl.all", { count: pages.length }), onPress: () => (setMenu(false), void tr.go(pages.map((p) => p.key))) }] : []),
    ...((started || same) && tr.translator ? [{ icon: "refresh" as const, label: t("tl.again"), onPress: () => (setMenu(false), void tr.go([page.key], { again: true })) }] : []),
    // Where the screen itself offers it there is no need for a second way.
    ...(offer && tr.translator ? [offer.share === null ? { icon: "download" as const, label: t("tl.off.more", { size: offer.size }), onPress: () => (setMenu(false), offer.get()) } : { icon: "close" as const, label: t("tl.off.stop", { percent: `${Math.round(offer.share * 100)}%` }), onPress: () => (setMenu(false), offer.stop()) }] : []),
    { icon: "translate" as const, label: t("tl.app"), onPress: () => (setMenu(false), setTimeout(() => void toApp(), 320)) },
    ...(offer && !tr.translator ? [{ icon: "sparkle" as const, label: t("tl.way.ai"), onPress: () => (setMenu(false), setTimeout(() => void toAi(), 320)) }] : []),
  ];
  const skipped = ready && done ? done.skipped.length : 0;

  return (
    <View style={{ flex: 1 }}>
      <NavBar title={t("tool2.translate")} subtitle={doc.title} actions={empty || reading ? undefined : <IconButton icon="moreVert" label={t("common.more")} onPress={() => setMenu(true)} size={44} />} />
      <TongueBar from={from} detected={detected} to={to} onFrom={(code) => (code === to ? swap() : setFrom(code))} onTo={chooseTo} onSwap={swap} />
      <View style={{ flex: 1, overflow: "hidden" }} onLayout={(e) => setArea(e.nativeEvent.layout.height)}>
        {area > 0 && view === "page" ? (
          <ZoomPager
            items={pages}
            index={at}
            onIndex={goTo}
            width={width}
            height={area}
            render={(p, i, more) => {
              const s = sheets.get(p.key);
              return (
                <TranslatedPaper
                  docId={doc.id}
                  page={p}
                  sheet={s}
                  done={s ? tr.of(s) : undefined}
                  active={more.active}
                  width={width}
                  height={area}
                  original={original}
                  onOriginal={setOriginal}
                  chosen={more.active ? chosen : null}
                  onChoose={setChosen}
                  onZoomed={more.onZoomed}
                  label={s && isReady(s, tr.of(s)) ? t("tl.page", { page: i + 1, name }) : t("common.pageOf", { page: i + 1, total: pages.length })}
                />
              );
            }}
          />
        ) : null}
        {view === "pairs" && sheet && done ? <Pairs pieces={sheet.pieces} texts={done.texts} note={!waiting} onSpeak={canSpeak ? speak : undefined} onCopy={(x) => void copy(x)} /> : null}
        {view === "text" && shown ? (
          <Surface style={{ flex: 1, backgroundColor: c.surface }}>
            <TextBody key={`${page.key}${to}`} ref={body} text={text} looks={looks} editing={false} onChoose={(start, end) => setPart(end > start ? { start, end } : null)} onType={() => undefined} label={t("tl.view.text")} footer={<AiNote />} />
          </Surface>
        ) : null}
        {view === "page" && ready && !same && !piece ? <HoldPill title={t("tl.hold")} held={t("tl.original")} on={original} onHold={setOriginal} /> : null}
        {view === "page" && piece && done ? <PieceCard key={piece.id} text={done.texts[piece.id] ?? piece.text} source={piece.text} onSpeak={canSpeak ? () => speak(done.texts[piece.id] ?? piece.text) : undefined} onCopy={() => void copy(done.texts[piece.id] ?? piece.text)} onClose={() => setChosen(null)} /> : null}
      </View>

      {pages.length > 1 || started ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: (pages.length > 1 ? 4 : pageInset) + side, paddingRight: pageInset + side, paddingVertical: 8 }}>
          {pages.length > 1 ? <PageStepper docId={doc.id} pages={pages} at={at} onPage={goTo} /> : null}
          {started ? (
            <Segmented
              style={{ flex: 1 }}
              options={[
                { value: "page", label: t("tl.view.page") },
                { value: "pairs", label: t("tl.view.pairs") },
                { value: "text", label: t("tl.view.text") },
              ]}
              value={view}
              onChange={setLook}
            />
          ) : null}
        </View>
      ) : null}

      {script && !empty && !reading ? (
        <View style={{ paddingHorizontal: pageInset + side, paddingBottom: 8 }}>
          <ScriptLine offer={script} />
        </View>
      ) : null}
      {running ? (
        <Bar>
          <View style={{ flex: 1 }}>
            <AiWorking flat text={[t(painting ? "tl.setting" : "tl.working"), running.length > 1 ? t("tl.progress", { done: finished, total: running.length }) : ""].filter(Boolean).join(" · ")} onStop={tr.stop} />
          </View>
        </Bar>
      ) : tr.problem ? (
        <BottomBar>
          <AiProblemCard problem={tr.problem} onRetry={() => void tr.go([page.key])} />
          {tr.phone && !tr.translator?.offline ? <Button icon="translate" title={t("tl.off.use")} onPress={() => void tr.go([page.key], { own: true })} /> : null}
          {tr.problem.kind !== "offline" ? <Button kind="ghost" size="sm" title={t("tl.way.app")} onPress={() => (tr.dismiss(), void toApp())} /> : null}
        </BottomBar>
      ) : speaker.state !== "off" ? (
        <SpeakBar speaker={speaker} count={spoken.length} rate={rate} onRate={setRate} />
      ) : reading ? (
        <Bar>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 }}>
            <Thinking />
            <Txt v="callout" color={c.textSecondary}>
              {t("rd.reading")}
            </Txt>
          </View>
        </Bar>
      ) : empty ? (
        <BottomBar>
          {all.failed.has(page.key) ? <Banner kind="warning" text={t("rd.failed", { count: 1 })} action={{ label: t("common.retry"), onPress: all.again }} /> : script ? <ScriptLine offer={script} /> : <Banner title={t("rd.none")} text={t("rd.none.d")} />}
        </BottomBar>
      ) : waiting ? (
        <Panel title={t("tl.back")} text={t(waiting === "ai" ? "aix.back.text" : "tl.back.d")} onClose={() => setWaiting(null)}>
          <Button kind="secondary" title={t("aix.back.again")} onPress={() => void (waiting === "ai" ? toAi() : toApp())} style={WAY} />
          <Button icon="paste" title={t("tl.back.paste")} onPress={() => void paste()} style={MAIN_WAY} />
        </Panel>
      ) : same ? (
        <BottomBar>
          {(from ?? tonguePrinted(sheet!.ocr) ?? to) === to ? (
            <Banner text={t("tl.same", { name })} />
          ) : (
            <Banner kind="warning" text={t("tl.failed")} action={tr.translator ? { label: t("common.retry"), onPress: () => void tr.go([page.key], { again: true }) } : undefined} />
          )}
        </BottomBar>
      ) : ready ? (
        <>
          {skipped > 0 ? (
            <View style={{ paddingHorizontal: pageInset + side, paddingBottom: 8 }}>
              {/* The one on the phone would say the same again. */}
              <Banner kind="warning" text={t("tl.skipped", { count: skipped })} action={tr.translator && !tr.translator.offline ? { label: t("common.retry"), onPress: () => void tr.go([page.key]) } : undefined} />
            </View>
          ) : null}
          <ReadBar actions={actions} main={{ icon: "share", label: t("common.share"), onPress: () => setSharing(true) }} />
        </>
      ) : offer && offer.share !== null && (isPrivate || !tr.translator) ? (
        <OfferBar offer={{ ...offer, share: offer.share }} />
      ) : tr.translator ? (
        <BottomBar>
          {/* A private paper needn't leave the phone. */}
          {isPrivate && offer && !tr.translator.offline ? <Button icon="download" title={t("tl.off.use.get", { size: offer.size })} onPress={offer.get} /> : null}
          <Ways>
            {pages.length > 1 ? <Button kind="secondary" title={t("rd.out.all", { count: pages.length })} onPress={() => void tr.go(pages.map((p) => p.key))} style={WAY} /> : null}
            <Button kind={isPrivate && offer && !tr.translator.offline ? "secondary" : "primary"} icon="translate" title={t("tl.go")} onPress={() => void tr.go([page.key])} style={MAIN_WAY} />
          </Ways>
        </BottomBar>
      ) : offer ? (
        <Panel title={t("tl.go")} text={offer.failed ? t(`aix.model.${offer.failed}`) : t("tl.off.d")} footer={<TextLink label={t("tl.way.account")} onPress={() => router.push("/me/ai" as never)} />}>
          <Button kind="secondary" title={t("tl.way.app")} onPress={() => void toApp()} style={WAY} />
          <Button icon="download" title={t("tl.off.get", { size: offer.size })} onPress={offer.get} style={MAIN_WAY} />
        </Panel>
      ) : (
        <Panel title={t("tl.go")} text={t("tl.way.d")} footer={<TextLink label={t("tl.way.account")} onPress={() => router.push("/me/ai" as never)} />}>
          <Button kind="secondary" icon="sparkle" title={t("tl.way.ai")} onPress={() => void toAi()} style={WAY} />
          <Button icon="translate" title={t("tl.way.app")} onPress={() => void toApp()} style={MAIN_WAY} />
        </Panel>
      )}

      <Sheet visible={menu} onClose={() => setMenu(false)} title={t("common.more")} closeLabel={t("common.close")}>
        <MenuList items={items} />
      </Sheet>
      <ShareSheet visible={sharing} onClose={() => setSharing(false)} title={t("tl.out")} formats={FORMATS} doc={doc} count={pages.length} whole={whole} delivery={delivery} art="translate" make={make} />
      {delivery.sheet}
      <BusyOverlay visible={saving !== null} art="translate" title={t("tl.save")} cancelLabel={t("common.cancel")} onCancel={() => saving?.abort()} />
    </View>
  );
}
