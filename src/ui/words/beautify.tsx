/** 美化排版: what was read from the pages, set anew in one of six looks. The phone makes the first version by itself; an AI can sort out paragraphs and headings. */
import type { AiProblem, BeautifyResult } from "@freedomscan/ai";
import type { DocumentType } from "@freedomscan/schema";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { blocksToDocx } from "../../lib/office/blocks-docx.ts";
import { isLook, isTextSize, LOOKS, SIZES, styledHtml, WORD_LOOK, type SheetLook, type TextSize } from "../../lib/words/sheet-html.ts";
import { styledBlocks, styledFromPages } from "../../lib/words/styled.ts";
import { source, useAi } from "../../native/ai.ts";
import { homePaper } from "../../native/country.ts";
import { MIME } from "../../native/deliver.ts";
import { isCancelled } from "../../native/engine/index.ts";
import { writeCacheFile } from "../../native/files.ts";
import { htmlToPdf, pdfPictures, type MadePdf } from "../../native/html-pdf.ts";
import { keepPdf } from "../../native/text-doc.ts";
import { useApp } from "../../state/app.tsx";
import { useDocText } from "../../state/doc-text.ts";
import type { OpenDocument } from "../../state/docs.ts";
import { usePref } from "../../state/prefs.ts";
import { AiNote, AiProblemCard, AiWorking, problemOf, Thinking, useAnswer } from "../ai.tsx";
import { useColumn } from "../column.tsx";
import { useDelivery } from "../deliver.tsx";
import { toastError } from "../errors.ts";
import { NoText } from "../read/no-text.tsx";
import { ActivityIndicator } from "../ground.tsx";
import { Button, Sheet, Txt } from "../kit.tsx";
import { BarPill, NavBar } from "../nav-bar.tsx";
import { PageChoice } from "../page-choice.tsx";
import { SheetPager, type SheetPicture } from "../pictures/sheet-pager.tsx";
import { OptionRows, OptionStrip, OptionTile, StagePill, Studio, WordChoice } from "../pictures/studio.tsx";
import { toast } from "../toast.tsx";
import { LookDrawing } from "./look-drawing.tsx";
import { Facts } from "./polish.tsx";

type Tab = "look" | "size" | "text";
type Run = { state: "running" } | { state: "done"; result: BeautifyResult; notice?: string } | { state: "failed"; problem: AiProblem };
interface Made {
  pdf: MadePdf;
  pages: SheetPicture[];
}
const isLookPref = (v: unknown): v is SheetLook | "" => v === "" || isLook(v);
/** The look a kind of paper usually has, until a look was chosen once. */
const USUAL: Partial<Record<DocumentType, SheetLook>> = { contract: "official", lease: "official", insurance_policy: "official", certificate: "official", tax_form: "official", form: "official" };
const SHEET = { a4: { width: 595, height: 842 }, letter: { width: 612, height: 792 } };

export function Beautify({ open }: { open: OpenDocument }) {
  const { doc, state } = open;
  const app = useApp();
  const { side } = useColumn();
  const { t, i18n, locale } = app;
  const ai = useAi();
  const text = useDocText(doc.id, state);
  const delivery = useDelivery(doc);
  const paper = homePaper();
  const [saved, setLook] = usePref<SheetLook | "">("beautify.look", "", isLookPref);
  const look = saved || USUAL[doc.type] || "clean";
  const [size, setSize] = usePref<TextSize>("beautify.size", "normal", isTextSize);
  const [tab, setTab] = useState<Tab>("look");
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [byAi, setByAi] = useState(false);
  const [checking, setChecking] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const [working, setWorking] = useState(true);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState<"keep" | "word" | "share" | null>(null);

  const written = text.pages.filter((p) => p.text.trim());
  const pages = chosen ? written.filter((p) => chosen.includes(p.key)) : written;
  const mark = text.reading ? "" : pages.map((p) => p.key).join();
  const whole = pages.map((p) => p.text.trim()).join("\n\n");
  const own = useMemo(() => (mark ? styledFromPages(pages.flatMap((p) => p.ocr?.layout ?? []), doc.title) : null), [mark, whole]);
  const pictures = useMemo(() => pages.some((p) => p.ocr?.layout?.blocks.some((b) => b.type === "figure" || b.type === "stamp")), [mark]);
  const arranged = run?.state === "done" ? run.result : null;
  const styled = byAi && arranged ? arranged.document : own;
  const html = useMemo(() => (styled ? styledHtml(styled, { look, size, lang: locale, paper }) : null), [styled, look, size, locale, paper]);

  // Other pages: what the AI made of the first ones is about another text.
  useEffect(() => {
    ai.stop();
    setRun(null);
    setByAi(false);
  }, [mark, whole]);

  useEffect(() => {
    if (!html) return;
    const stop = new AbortController();
    setWorking(true);
    const wait = setTimeout(
      () =>
        void (async () => {
          const pdf = await htmlToPdf(html, paper);
          stop.signal.throwIfAborted();
          const from = Math.min(at, pdf.pages - 1);
          const look = near(from, pdf.pages);
          const drawn = await pdfPictures(pdf.uri, look, { maxSide: 1700, signal: stop.signal });
          if (stop.signal.aborted) return;
          setMade({ pdf, pages: Array.from({ length: pdf.pages }, (_, i) => drawn[look.indexOf(i)] ?? { uri: null, ...SHEET[paper] }) });
          setAt(from);
          setWorking(false);
        })().catch((e: unknown) => {
          if (stop.signal.aborted || isCancelled(e)) return;
          setWorking(false);
          toastError(t, e);
        }),
      made ? 140 : 0,
    );
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [html]);

  // Further pages are drawn when one comes near them.
  useEffect(() => {
    if (!made || working) return;
    const missing = near(at, made.pages.length).filter((i) => !made.pages[i]?.uri);
    if (missing.length === 0) return;
    const stop = new AbortController();
    void pdfPictures(made.pdf.uri, missing, { maxSide: 1700, signal: stop.signal })
      .then((drawn) => setMade((m) => (m?.pdf === made.pdf ? { ...m, pages: m.pages.map((p, i) => drawn[missing.indexOf(i)] ?? p) } : m)))
      .catch(() => undefined);
    return () => stop.abort();
  }, [at, made?.pdf, working]);

  const arrange = async () => {
    setRun({ state: "running" });
    try {
      const r = await ai.run("beautify", { text: whole, template: "auto", sources: [source(doc)] });
      setRun(r ? { state: "done", result: r, notice: r.meta.notice } : null);
      setByAi(r !== null);
    } catch (e) {
      const problem = problemOf(e, t);
      setRun(problem ? { state: "failed", problem } : null);
    }
  };

  const back = useAnswer(
    () => ai.handOff("beautify", { text: whole, template: "auto", sources: [source(doc)] }),
    async () => {
      const r = await ai.answer("beautify", { text: whole, template: "auto" });
      if (r) setRun({ state: "done", result: r }), setByAi(true);
      return r !== null;
    },
  );

  const title = t("aix.be.copy", { title: doc.title });
  const act = async (what: "keep" | "word" | "share", fn: (m: Made) => Promise<unknown>) => {
    if (!made || busy) return;
    setBusy(what);
    try {
      await fn(made);
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(null);
    }
  };
  const keep = () =>
    act("keep", async (m) => {
      const kept = await keepPdf(app, m.pdf.uri, { title, type: doc.type, folder: { of: doc }, sensitive: doc.sensitivity === "sensitive" });
      toast(t("aix.po.kept"), { tone: "success", action: { label: t("common.open"), onPress: () => router.push(`/document/${kept.id}` as never) } });
    });
  const word = () =>
    act("word", async () => {
      if (!styled) return;
      const w = WORD_LOOK[look];
      const file = blocksToDocx(styledBlocks(styled), { title: styled.title || doc.title, lang: locale, paper, accent: w.accent, serif: w.serif, size: w.size * SIZES[size] });
      await delivery.save([{ uri: await writeCacheFile(file, "words", `${Date.now()}.docx`), name: `${title}.docx`, mime: MIME.docx }]);
    });
  const share = () => act("share", (m) => delivery.share([{ uri: m.pdf.uri, name: `${title}.pdf`, mime: MIME.pdf }]));

  if (!text.reading && written.length === 0)
    return (
      <>
        <NavBar title={t("tool2.beautify")} subtitle={doc.title} />
        <NoText text={text} compact={false} />
      </>
    );

  const unsure = arranged && byAi ? arranged.facts.missing.length + arranged.facts.added.length : 0;
  const ready = made !== null && !working;
  return (
    <>
      <Studio<Tab>
        title={t("tool2.beautify")}
        subtitle={[made ? t("common.pages", { count: made.pages.length }) : doc.title, pictures ? t("aix.be.nopics") : ""].filter(Boolean).join(" · ")}
        actions={written.length > 1 ? <BarPill title={pages.length === written.length ? t("aix.po.pages.all") : t("common.pages", { count: pages.length })} disabled={text.reading} onPress={() => setChoosing(true)} /> : undefined}
        stage={(box) =>
          made ? (
            <View style={{ opacity: working ? 0.5 : 1 }}>
              <SheetPager pages={made.pages} at={Math.min(at, made.pages.length - 1)} onAt={setAt} width={box.width} height={box.height} />
              {working ? <ActivityIndicator size="large" style={{ position: "absolute", alignSelf: "center", top: box.height / 2 - 18 }} /> : null}
            </View>
          ) : (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14 }}>
              <Thinking />
              <Txt v="callout">{text.reading ? t("aix.ask.reading", { done: i18n.number(text.pages.length), total: i18n.number(text.total) }) : t("aix.be.setting")}</Txt>
            </View>
          )
        }
        float={
          run?.state === "failed" ? (
            <View style={{ width: "92%", maxWidth: 480 }}>
              <AiProblemCard problem={run.problem} onRetry={() => void arrange()} />
            </View>
          ) : unsure > 0 ? (
            <StagePill icon="warning" text={t("aix.be.facts", { count: unsure })} onPress={() => setChecking(true)} />
          ) : made && made.pages.length > 1 ? (
            <StagePill text={`${i18n.number(at + 1)} / ${i18n.number(made.pages.length)}`} label={t("aix.page", { page: i18n.number(at + 1) })} />
          ) : null
        }
        tabs={[
          { id: "look", icon: "palette", label: t("aix.be.tab.look") },
          { id: "size", icon: "textSize", label: t("aix.be.tab.size") },
          { id: "text", icon: "sparkle", label: t("aix.be.tab.text"), dot: byAi },
        ]}
        tab={tab}
        onTab={(next) => {
          setTab(next);
          if (run?.state === "failed") setRun(null);
        }}
        options={
          tab === "look" ? (
            <OptionStrip>
              {LOOKS.map((x) => (
                <OptionTile key={x} label={t(`aix.be.look.${x}`)} on={look === x} onPress={() => setLook(x)}>
                  <LookDrawing look={x} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : tab === "size" ? (
            <WordChoice<TextSize> label={t("aix.be.tab.size")} value={size} onChange={setSize} options={(["small", "normal", "large"] as const).map((value) => ({ value, label: t(`aix.be.size.${value}`) }))} />
          ) : run?.state === "running" ? (
            <AiWorking flat text={t("aix.be.working")} onStop={ai.stop} />
          ) : arranged ? (
            <OptionRows>
              <WordChoice<string>
                label={t("aix.be.tab.text")}
                value={byAi ? "ai" : "own"}
                onChange={(v) => setByAi(v === "ai")}
                options={[
                  { value: "ai", label: t("aix.be.by.ai") },
                  { value: "own", label: t("aix.be.by.page") },
                ]}
              />
              <AiNote text={run?.state === "done" ? run.notice : undefined} />
            </OptionRows>
          ) : (
            <View style={{ gap: 10, paddingHorizontal: 18 + side }}>
              <Txt v="subhead" weight="600" lines={1}>
                {t(back.waiting ? "aix.back.text" : "aix.be.ai")}
              </Txt>
              <View style={{ flexDirection: "row", gap: 10 }}>
                {ai.account ? (
                  <Button size="sm" kind="tonal" icon="sparkle" title={t("aix.be.ai.start")} disabled={!own} onPress={() => void arrange()} style={{ flex: 1 }} />
                ) : back.waiting ? (
                  <>
                    <Button size="sm" kind="secondary" title={t("aix.back.again")} onPress={() => void back.hand()} style={{ flex: 1 }} />
                    <Button size="sm" kind="primary" title={t("aix.back.paste")} onPress={() => void back.paste()} style={{ flex: 1 }} />
                  </>
                ) : (
                  <>
                    <Button size="sm" kind="tonal" title={t("aix.offer.app")} disabled={!own} onPress={() => void back.hand()} style={{ flex: 1 }} />
                    <Button size="sm" kind="secondary" title={t("aix.offer.account")} onPress={() => router.push("/me/ai" as never)} style={{ flex: 1 }} />
                  </>
                )}
              </View>
            </View>
          )
        }
        side={[
          { icon: "share", label: t("common.share"), onPress: () => void share(), busy: busy === "share", disabled: !ready },
          { icon: "word", label: "Word", onPress: () => void word(), busy: busy === "word", disabled: !ready },
        ]}
        main={{ title: t("aix.be.keep"), icon: "folderAdd", onPress: () => void keep(), busy: busy === "keep", disabled: !ready }}
      />
      {delivery.sheet}
      <PageChoice visible={choosing} docId={doc.id} pages={state.pages.filter((p) => written.some((w) => w.key === p.key))} value={pages.map((p) => p.key)} onDone={setChosen} onClose={() => setChoosing(false)} />
      <Sheet visible={checking} onClose={() => setChecking(false)} title={t("aix.po.facts")} closeLabel={t("common.close")}>
        {arranged ? <Facts plain facts={arranged.facts} /> : null}
      </Sheet>
    </>
  );
}

/** The page in view and its neighbours. */
const near = (at: number, count: number): number[] => [at, at + 1, at - 1, at + 2].filter((i) => i >= 0 && i < count);
