/** A practice paper from the notebook: the finished pages first, a few choices below, then print or keep it. */
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, useWindowDimensions, View } from "react-native";
import { Image } from "expo-image";
import type { Mistake } from "../../lib/study/mistakes.ts";
import { columnsFor, paperHtml, type PaperOptions } from "../../lib/study/practice.ts";
import { isoDate } from "../../lib/time.ts";
import { isCancelled } from "../../native/engine/index.ts";
import { dataUri, htmlToPdf, pdfPictures, type MadePdf } from "../../native/html-pdf.ts";
import type { Picture } from "../../native/mistakes.ts";
import { printPdf } from "../../native/platform.ts";
import { shareFiles } from "../../native/share.ts";
import { keepPdf } from "../../native/text-doc.ts";
import { useApp } from "../../state/app.tsx";
import { questionPictures } from "../../state/mistakes.ts";
import { usePref } from "../../state/prefs.ts";
import { Panel } from "../art.tsx";
import { toastError } from "../errors.ts";
import { ActivityIndicator, Surface } from "../ground.tsx";
import { Button, Chip, ChipRow, IconButton, Segmented, Txt } from "../kit.tsx";
import { mathStyle, mathToHtml } from "../math-text.tsx";
import { SettingToggle } from "../setting-row.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { ToolScreen } from "../tool.tsx";

type Which = "all" | "due" | "open";
type Space = PaperOptions["space"];
const PREVIEW = 6;
const isSpace = (v: unknown): v is Space => v === "none" || v === "small" || v === "large";
const isColumns = (v: unknown): v is string => v === "" || v === "1" || v === "2";

export function PracticePaper({ all, onClose }: { all: readonly Mistake[]; onClose: () => void }) {
  const app = useApp();
  const { t, i18n, locale } = app;
  const { c, shadow } = useTheme();
  const { width } = useWindowDimensions();
  const today = isoDate();
  const lists: Record<Which, readonly Mistake[]> = {
    all,
    due: all.filter((m) => m.schedule.status !== "mastered" && (m.schedule.nextReviewDate ?? "") <= today),
    open: all.filter((m) => m.schedule.status !== "mastered"),
  };
  const choices = (["all", "due", "open"] as const).filter((w) => w === "all" || (lists[w].length > 0 && lists[w].length < all.length));
  const [which, setWhich] = useState<Which>("all");
  const chosen = lists[which];
  const [columns, setColumns] = usePref<string>("paper.columns", "", isColumns);
  const [space, setSpace] = usePref<Space>("paper.space", "small", isSpace);
  const [answers, setAnswers] = usePref<boolean>("paper.answers", true);
  const [auto, setAuto] = useState<1 | 2>(2);
  const [made, setMade] = useState<{ pdf: MadePdf; pages: Picture[] } | null>(null);
  const [working, setWorking] = useState(true);
  const [busy, setBusy] = useState<"keep" | "print" | "share" | null>(null);
  const pictures = useRef(new Map<string, { image: string; wide: number }>());
  const title = t("aix.paper.title");
  const known = chosen.some((m) => m.answer);

  useEffect(() => {
    const stop = new AbortController();
    setWorking(true);
    const wait = setTimeout(() => {
      void (async () => {
        const questions = [];
        for (const m of chosen) {
          stop.signal.throwIfAborted();
          let p = pictures.current.get(m.id);
          if (!p) {
            const { question } = await questionPictures(m);
            p = { image: await dataUri(question.uri, 1500, stop.signal), wide: (question.width / Math.max(50, question.dpi ?? 200)) * 25.4 };
            pictures.current.set(m.id, p);
          }
          questions.push(p);
        }
        const best = columnsFor(questions);
        setAuto(best);
        const html = known && answers ? await mathToHtml(chosen.map((m) => m.answer || " ")) : [];
        const page = paperHtml(
          questions.map((q, i) => ({ ...q, answer: chosen[i]!.answer ? (html[i] ?? "") : "" })),
          { columns: columns === "" ? best : columns === "2" ? 2 : 1, space, answers: answers && known },
          { title, name: t("aix.paper.name"), date: t("aix.paper.date"), score: t("aix.paper.score"), answers: t("aix.solve.answer"), unknown: t("aix.paper.unknown") },
          { lang: locale, css: html.some((h) => h.includes("katex")) ? await mathStyle() : "" },
        );
        stop.signal.throwIfAborted();
        const pdf = await htmlToPdf(page);
        stop.signal.throwIfAborted();
        const pages = await pdfPictures(pdf.uri, Array.from({ length: Math.min(PREVIEW, pdf.pages) }, (_, i) => i), { signal: stop.signal });
        if (stop.signal.aborted) return;
        setMade({ pdf, pages });
        setWorking(false);
      })().catch((e: unknown) => {
        if (stop.signal.aborted || isCancelled(e)) return;
        setWorking(false);
        toastError(t, e);
      });
    }, 250);
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [which, columns, space, answers, all.length]);

  const act = async (what: "keep" | "print" | "share", fn: (uri: string) => Promise<unknown>) => {
    if (!made || busy) return;
    setBusy(what);
    try {
      await fn(made.pdf.uri);
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(null);
    }
  };
  const name = `${title} ${isoDate()}`;
  const keep = () =>
    act("keep", async (uri) => {
      const doc = await keepPdf(app, uri, { title: name, type: "exam_paper", folder: "study" });
      toast(t("aix.paper.kept"), { tone: "success", action: { label: t("common.open"), onPress: () => router.push(`/document/${doc.id}` as never) } });
    });

  const high = Math.min(430, Math.round((width - 96) * Math.SQRT2));
  const ready = made !== null && !working;
  return (
    <ToolScreen
      title={title}
      subtitle={made ? t("aix.paper.size", { count: i18n.number(chosen.length), pages: i18n.number(made.pdf.pages) }) : undefined}
      onBack={onClose}
      actions={<IconButton size={44} icon="share" label={t("common.share")} disabled={!ready} onPress={() => void act("share", (uri) => shareFiles([{ uri, name: `${name}.pdf`, mime: "application/pdf" }]))} />}
      bar={
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button kind="secondary" icon="folderAdd" title={t("aix.paper.keep")} disabled={!ready} loading={busy === "keep"} onPress={() => void keep()} style={{ flex: 1 }} />
          <Button kind="hero" icon="print" title={t("aix.paper.print")} disabled={!ready} loading={busy === "print"} onPress={() => void act("print", printPdf)} style={{ flex: 1 }} />
        </View>
      }
    >
      <View style={{ height: high + 16, marginHorizontal: -pageInset, justifyContent: "center" }}>
        {made ? (
          <FlatList
            horizontal
            data={made.pages}
            keyExtractor={(p) => p.uri}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ flexGrow: 1, justifyContent: made.pages.length === 1 ? "center" : "flex-start", paddingHorizontal: 32, gap: 16, paddingVertical: 8 }}
            style={{ opacity: working ? 0.45 : 1 }}
            renderItem={({ item, index }) => (
              <Surface style={{ height: high, width: high * (item.width / item.height), borderRadius: radius.paper, backgroundColor: c.paper, boxShadow: shadow.paper, overflow: "hidden" }}>
                <Image source={{ uri: item.uri }} style={{ flex: 1 }} contentFit="contain" accessibilityLabel={t("aix.page", { page: index + 1 })} accessibilityIgnoresInvertColors />
              </Surface>
            )}
          />
        ) : null}
        {working ? (
          <View style={{ position: "absolute", alignSelf: "center" }}>
            <ActivityIndicator size="large" color={c.primary} />
          </View>
        ) : null}
      </View>
      {choices.length > 1 ? (
        <ChipRow scroll>
          {choices.map((w) => (
            <Chip key={w} label={`${t(`aix.paper.${w}`)} ${i18n.number(lists[w].length)}`} selected={which === w} onPress={() => setWhich(w)} />
          ))}
        </ChipRow>
      ) : null}
      <Panel style={{ padding: 16, gap: 16 }}>
        <Choice label={t("aix.paper.columns")}>
          <Segmented
            options={[
              { value: "1", label: t("aix.paper.columns.1") },
              { value: "2", label: t("aix.paper.columns.2") },
            ]}
            value={columns === "" ? String(auto) : columns}
            onChange={setColumns}
          />
        </Choice>
        <Choice label={t("aix.paper.space")}>
          <Segmented
            options={[
              { value: "none", label: t("aix.paper.space.none") },
              { value: "small", label: t("aix.paper.space.small") },
              { value: "large", label: t("aix.paper.space.large") },
            ]}
            value={space}
            onChange={setSpace}
          />
        </Choice>
      </Panel>
      {known ? (
        <Panel style={{ overflow: "hidden" }}>
          <SettingToggle icon="checkCircle" hue="emerald" label={t("aix.paper.answers")} desc={t("aix.paper.answers.d")} value={answers} onChange={setAnswers} />
        </Panel>
      ) : null}
    </ToolScreen>
  );
}

function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Txt v="subhead" weight="600">
        {label}
      </Txt>
      {children}
    </View>
  );
}
