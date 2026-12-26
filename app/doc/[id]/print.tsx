/** Pages on paper: the sheets as they will come out, then the system's print window, or a PDF of them. */
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { fileName } from "../../../src/lib/pictures/names.ts";
import { MARGINS, PAPER_NAMES, PER_SHEET, planSheets, sidesByHand, type Margin, type PaperName, type PaperOut, type PerSheet } from "../../../src/lib/print.ts";
import { homePaper } from "../../../src/native/country.ts";
import { MIME } from "../../../src/native/deliver.ts";
import { docs } from "../../../src/native/docs.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { printPdf } from "../../../src/native/platform.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { ArtIcon } from "../../../src/ui/art.tsx";
import { useDelivery } from "../../../src/ui/deliver.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Button, EmptyState, Sheet, Txt } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";
import { PageChoice } from "../../../src/ui/page-choice.tsx";
import { OptionRows, OptionStrip, OptionTile, StagePill, Studio, WordChoice } from "../../../src/ui/pictures/studio.tsx";
import { useJob } from "../../../src/ui/pictures/use-render.ts";
import { PerSheetDrawing, PrintSheet, type Tone } from "../../../src/ui/print-sheet.tsx";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { useTheme } from "../../../src/ui/theme.ts";
import { fitBox, ZoomPager } from "../../../src/ui/zoom.tsx";

type TabId = "per" | "paper" | "color" | "sides";
type Sides = "auto" | PaperOut;
const TONES = ["color", "gray", "eco"] as const;
const PAPER_LABEL: Record<PaperName, string> = { a4: "A4", letter: "Letter", a5: "A5", b5: "B5", "4x6": "4×6" };
const oneOf =
  <T extends string | number>(list: readonly T[]) =>
  (v: unknown): v is T =>
    list.includes(v as T);

export default function PrintScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const app = useApp();
  const { t } = app;
  const { c } = useTheme();
  const open = useDocument(id);
  const delivery = useDelivery(open?.doc);
  const job = useJob();
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [tab, setTab] = useState<TabId>("per");
  const [at, setAt] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  /** Sheets whose backs are still to be printed. */
  const [backs, setBacks] = useState<(number | null)[] | null>(null);
  const [perSheet, setPerSheet] = usePref<PerSheet>("print.per", 1, oneOf(PER_SHEET));
  const [paper, setPaper] = usePref<PaperName>("print.paper", homePaper(), oneOf(PAPER_NAMES));
  const [margin, setMargin] = usePref<Margin>("print.margin", "narrow", oneOf(MARGINS));
  const [tone, setTone] = usePref<Tone>("print.tone", "color", oneOf(TONES));
  const [border, setBorder] = usePref<boolean>("print.border", false);
  const [sides, setSides] = usePref<Sides>("print.sides", "auto", oneOf(["auto", "up", "down"] as const));

  const title = open?.doc.title ?? "";
  const all = open?.state.pages ?? [];
  const pages = useMemo(() => all.filter((p) => !chosen || chosen.includes(p.key)), [all, chosen]);
  const shape = pages.map((p) => `${p.width}x${p.height}`).join();
  const plan = useMemo(() => planSheets(pages, { perSheet, paper, margin }), [shape, perSheet, paper, margin]);
  const count = plan.sheets.length;
  const sheet = Math.min(at, Math.max(0, count - 1));
  const byHand = sides !== "auto" && count > 1;

  const make = async (order: (number | null)[] | null, signal: AbortSignal): Promise<string> => {
    const pdf = await docs.ensurePdf(id);
    const r = await engine.call(
      "pdf.print",
      { uri: pdf.uri, pages: pages.map((p) => all.indexOf(p)), plan, ...(order ? { sides: order } : {}), tone, ...(border ? { border } : {}) },
      { lane: "bg", signal, onProgress: setProgress },
    );
    return r.uri;
  };
  const run = (what: string, fn: (signal: AbortSignal) => Promise<unknown>) =>
    void job
      .run(what, async (signal) => {
        await fn(signal);
      })
      .catch((e: unknown) => toastError(t, e, title))
      .finally(() => setProgress(null));
  const print = () =>
    run("print", async (signal) => {
      const hand = byHand ? sidesByHand(count, sides) : null;
      const uri = await make(hand ? hand.fronts : null, signal);
      if (signal.aborted) return;
      await printPdf(uri, plan.width > plan.height);
      if (hand) setBacks(hand.backs);
    });
  const printBacks = () => {
    const order = backs;
    setBacks(null);
    if (order)
      run("print", async (signal) => {
        const uri = await make(order, signal);
        if (!signal.aborted) await printPdf(uri, plan.width > plan.height);
      });
  };
  const keep = () =>
    run("pdf", async (signal) => {
      const uri = await make(null, signal);
      if (!signal.aborted) await delivery.save([{ uri, name: `${fileName(t("cv.print.file", { name: title }))}.pdf`, mime: MIME.pdf }]);
    });

  if (open === null)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={t("common.print")} />
        <EmptyState icon="doc" title={t("er.gone")} />
      </View>
    );
  return (
    <>
      <Studio<TabId>
        title={t("common.print")}
        subtitle={title}
        stage={(box) => {
          if (count === 0) return null;
          const fit = fitBox(plan.width / plan.height, box.width - 64, box.height - 66);
          return (
            <ZoomPager
              items={plan.sheets.map((_, i) => ({ key: String(i) }))}
              index={sheet}
              onIndex={setAt}
              width={box.width}
              height={box.height}
              render={(_, i) => (
                <View style={{ width: box.width, height: box.height, alignItems: "center", paddingTop: 12 + Math.max(0, (box.height - 66 - fit.h) / 2) }}>
                  <PrintSheet docId={id} plan={plan} sheet={i} pages={pages} tone={tone} border={border} width={fit.w} />
                </View>
              )}
            />
          );
        }}
        wait={open === undefined}
        float={count > 0 ? <StagePill text={t("cv.print.sheets", { at: sheet + 1, total: count })} /> : null}
        tabs={[
          { id: "per", icon: "pages", label: t("cv.print.per") },
          { id: "paper", icon: "doc", label: t("cv.print.paper") },
          { id: "color", icon: "palette", label: t("cv.print.color"), dot: tone !== "color" || border },
          { id: "sides", icon: "duplicate", label: t("cv.print.sides"), dot: sides !== "auto" },
        ]}
        tab={tab}
        onTab={setTab}
        options={
          tab === "per" ? (
            <OptionStrip>
              {PER_SHEET.map((n) => (
                <OptionTile key={n} label={t("cv.print.per.n", { count: n })} on={perSheet === n} onPress={() => setPerSheet(n)}>
                  <PerSheetDrawing count={n} on={perSheet === n} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : tab === "paper" ? (
            <OptionRows>
              <WordChoice label={t("cv.img.size")} value={paper} onChange={setPaper} options={PAPER_NAMES.map((v) => ({ value: v, label: PAPER_LABEL[v] }))} />
              <WordChoice label={t("cv.print.margin")} value={margin} onChange={setMargin} options={MARGINS.map((v) => ({ value: v, label: t(`cv.print.margin.${v}`) }))} />
            </OptionRows>
          ) : tab === "color" ? (
            <OptionRows>
              <WordChoice label={t("cv.print.color")} value={tone} onChange={setTone} options={TONES.map((v) => ({ value: v, label: t(`cv.print.color.${v}`) }))} />
              <WordChoice label={t("cv.print.border")} value={border ? "on" : "off"} onChange={(v) => setBorder(v === "on")} options={(["off", "on"] as const).map((v) => ({ value: v, label: t(`cv.print.border.${v}`) }))} />
            </OptionRows>
          ) : (
            <OptionRows>
              <WordChoice label={t("cv.print.sides")} value={sides === "auto" ? "auto" : "hand"} onChange={(v) => setSides(v === "auto" ? "auto" : "up")} options={(["auto", "hand"] as const).map((v) => ({ value: v, label: t(`cv.print.sides.${v}`) }))} />
              {sides === "auto" ? null : <WordChoice label={t("cv.print.out")} value={sides} onChange={setSides} options={(["up", "down"] as const).map((v) => ({ value: v, label: t(`cv.print.out.${v}`) }))} />}
            </OptionRows>
          )
        }
        side={[
          ...(all.length > 1 ? [{ icon: "selectAll" as const, label: t("cv.pages"), onPress: () => setChoosing(true) }] : []),
          { icon: "download", label: t("cv.print.pdf"), disabled: count === 0, busy: job.running === "pdf", onPress: keep },
        ]}
        main={{ title: t(byHand ? "cv.print.front" : "common.print"), icon: "print", disabled: count === 0, onPress: print }}
      />
      <PageChoice visible={choosing} docId={id} pages={all} value={pages.map((p) => p.key)} onDone={(k) => setChosen(k.length === all.length ? null : k)} onClose={() => setChoosing(false)} />
      <Sheet visible={backs !== null} onClose={() => setBacks(null)} title={t("cv.print.back")} closeLabel={t("common.close")} footer={<Button kind="hero" icon="print" title={t("cv.print.back.go")} onPress={printBacks} />}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 16, paddingVertical: 6 }}>
          <ArtIcon name="print" size={60} />
          <Txt v="body" style={{ flex: 1 }}>
            {`${t(sides === "down" ? "cv.print.back.down" : "cv.print.back.up")}${backs?.includes(null) ? ` ${t("cv.print.back.empty")}` : ""}`}
          </Txt>
        </View>
      </Sheet>
      <BusyOverlay visible={job.running !== null && progress !== null && progress < 1} art="print" title={t("cv.print.making")} value={progress} cancelLabel={t("common.cancel")} onCancel={job.stop} />
      {delivery.sheet}
    </>
  );
}
