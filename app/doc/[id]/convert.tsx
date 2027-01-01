/**
 * Pages as Word, Excel, PowerPoint or text (`?to=docx|xlsx|pptx|txt|md|html|csv`). The stage shows
 * the file as it will be; pages that are still being read join in as they are ready.
 */
import { File } from "expo-file-system";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";

import { OFFICE_FORMATS, type OfficeFormat, type OfficeJob, type SheetMode, type WordMode } from "../../../src/lib/office/types.ts";
import { fileName } from "../../../src/lib/pictures/names.ts";
import { pageLang } from "../../../src/lib/pictures/lang.ts";
import { MIME, type OutFile } from "../../../src/native/deliver.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { pageMark, type ReadPage } from "../../../src/native/office.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { useAround, useReadPages } from "../../../src/state/office.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { useColumn } from "../../../src/ui/column.tsx";
import { useDelivery } from "../../../src/ui/deliver.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Canvas, Surface, View } from "../../../src/ui/ground.tsx";
import { Icon, type IconName } from "../../../src/ui/icons.tsx";
import { Button, Chip, ChipRow, EmptyState, IconButton, Segmented } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";
import { PageChoice } from "../../../src/ui/page-choice.tsx";
import { OptionStrip, OptionTile, StagePill, StageWait, Studio } from "../../../src/ui/pictures/studio.tsx";
import { useJob, useRender } from "../../../src/ui/pictures/use-render.ts";
import { PreviewPage, TextPreview, WebPreview } from "../../../src/ui/preview-page.tsx";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { ScriptLine, useScriptOffer } from "../../../src/ui/read/script-offer.tsx";
import { SheetGrid } from "../../../src/ui/sheet-grid.tsx";
import { pageInset, useTheme } from "../../../src/ui/theme.ts";
import { useMade } from "../../../src/ui/use-made.ts";
import { ZoomPager } from "../../../src/ui/zoom.tsx";

type Group = "docx" | "xlsx" | "pptx" | "other";
const PLAIN = ["txt", "md", "html", "csv"] as const;
type Plain = (typeof PLAIN)[number];
const NAME: Record<OfficeFormat, string> = { docx: "Word", xlsx: "Excel", pptx: "PPT", txt: "TXT", md: "Markdown", html: "HTML", csv: "CSV" };
const oneOf =
  <T extends string>(list: readonly T[]) =>
  (v: unknown): v is T =>
    list.includes(v as T);
const isPlain = oneOf(PLAIN);
const BAR = 54;

export default function Convert() {
  const { id, to } = useLocalSearchParams<{ id: string; to?: string }>();
  const app = useApp();
  const { t } = app;
  const { c } = useTheme();
  const { side, width: column } = useColumn();
  const open = useDocument(id);
  const delivery = useDelivery(open?.doc);
  const job = useJob();
  const made = useMade<OutFile>();
  const asked = oneOf(OFFICE_FORMATS)(to) ? to : "docx";
  const [group, setGroup] = useState<Group>(isPlain(asked) ? "other" : asked);
  const [lastPlain, setPlain] = usePref<Plain>("convert.plain", "txt", isPlain);
  const [first, setFirst] = useState<Plain | null>(isPlain(asked) ? asked : null);
  const plain = first ?? lastPlain;
  const [word, setWord] = usePref<WordMode>("convert.word", "flow", oneOf(["flow", "exact"]));
  const [sheets, setSheets] = usePref<SheetMode>("convert.sheets", "tables", oneOf(["tables", "pages", "single"]));
  const [ground, setGround] = usePref<"auto" | "none">("convert.ground", "auto", oneOf(["auto", "none"]));
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [at, setAt] = useState(0);
  const [sheetAt, setSheetAt] = useState(0);
  const [original, setOriginal] = useState(false);
  const [step, setStep] = useState<{ what: "read" | "write"; value: number | null } | null>(null);

  const format: OfficeFormat = group === "other" ? plain : group;
  const title = open?.doc.title ?? "";
  const all = open?.state.pages ?? [];
  const pages = useMemo(() => all.filter((p) => !chosen || chosen.includes(p.key)), [all, chosen]);
  const keys = useMemo(() => pages.map((p) => p.key), [pages]);
  const read = useReadPages(id, open?.state, keys);
  const script = useScriptOffer(keys.map((k) => read.pages.get(k)?.wants).find(Boolean), id);
  const offer = script && !script.here ? script : null;
  const [offerH, setOfferH] = useState(0);
  const index = Math.min(at, Math.max(0, pages.length - 1));

  // Word and slides: page by page, the ones around the visible one.
  const drawn = group === "docx" || group === "pptx";
  const drafts = pages.map((p) => read.pages.get(p.key));
  const ids = drafts.map((r) => (drawn && r ? `${r.mark}|${group}|${group === "pptx" ? ground : ""}` : null));
  const pictures = useAround(ids, index, (_, i, signal) => engine.call("office.page", { page: drafts[i]!.page, ...(group === "pptx" ? { slide: true, ground } : {}) }, { signal }));

  const jobFor = (list: readonly ReadPage[]): OfficeJob => ({ pages: list.map((r) => r.page), format, title, word, sheets, ground, language: pageLang(app.locale) });
  // The others are quick to write: the file itself is shown, first of the first page, then of all.
  const now = read.ready ? pages.map((p) => read.pages.get(p.key)!) : read.pages.get(keys[0] ?? "") ? [read.pages.get(keys[0]!)!] : [];
  const file = useRender(
    !drawn && now.length > 0
      ? async (signal) => {
          const f = await engine.call("office.write", jobFor(now), { signal });
          if (format === "xlsx") return { format, ...f, book: await engine.call("office.sheets", { uri: f.uri }, { signal }), text: "" };
          return { format, ...f, book: [], text: format === "html" ? "" : await new File(f.uri).text() };
        }
      : null,
    [format, now.map((r) => r.mark).join(), sheets],
    80,
  );
  const shown = file.value?.format === format ? file.value : null;

  const mute = read.ready && [...read.pages.values()].every((r) => !r.hasText);
  /** Nothing to put into a table or a text file. */
  const empty = mute && !drawn && format !== "html";

  const make = (signal: AbortSignal) =>
    made(`${pages.map(pageMark).join()}|${format}|${word}|${sheets}|${ground}`, async () => {
      setStep({ what: "read", value: read.ready ? 1 : read.done / pages.length });
      const list = await read.all(signal);
      setStep({ what: "write", value: null });
      const f = await engine.call("office.write", jobFor(list), { lane: "bg", signal, onProgress: (value) => setStep({ what: "write", value }) });
      return { uri: f.uri, name: `${fileName(title)}.${format}`, mime: MIME[format] };
    });
  const run = (what: "save" | "share") =>
    void job
      .run(what, async (signal) => {
        const f = await make(signal);
        setStep(null);
        if (!signal.aborted) await (what === "save" ? delivery.save([f]) : delivery.share([f]));
      })
      .catch((e: unknown) => toastError(t, e, title))
      .finally(() => setStep(null));

  if (open === null)
    return (
      <Canvas>
        <NavBar title={t("cv.conv.docx")} />
        <EmptyState icon="doc" title={t("er.gone")} />
      </Canvas>
    );

  const page = pages[index];
  const picture = page && ids[index] ? pictures.get(ids[index]!) : undefined;
  const reading = !read.ready && pages.length > 0;
  const hint = reading
    ? pages.length > 1
      ? t("cv.conv.reading", { page: Math.min(pages.length, read.done + 1), total: pages.length })
      : t("cv.conv.reading.short")
    : original
      ? t("cv.conv.original.on")
      : drawn
        ? picture && picture.lines === 0
          ? t("cv.conv.picture")
          : pages.length > 1
            ? `${index + 1} / ${pages.length}`
            : null
        : format === "xlsx" && shown && shown.tables === 0 && !empty
          ? t("cv.conv.noTable")
          : null;

  const stage = (width: number, height: number): ReactNode => {
    if (pages.length === 0) return null;
    if (drawn)
      return (
        <ZoomPager
          items={pages}
          index={index}
          onIndex={setAt}
          width={width}
          height={height}
          render={(p, i, more) => <PreviewPage docId={id} page={p} preview={ids[i] ? pictures.get(ids[i]!) : undefined} original={original} active={more.active} onZoomed={more.onZoomed} width={width} height={height} />}
        />
      );
    if (empty)
      return (
        <View style={{ flex: 1, justifyContent: "center", paddingBottom: 40 }}>
          <EmptyState icon="text" title={t("cv.conv.nothing")}>
            <Button kind="tonal" icon="photos" title={t("cv.conv.images")} onPress={() => router.replace({ pathname: "/doc/[id]/images", params: { id } })} />
          </EmptyState>
        </View>
      );
    if (!shown) return <StageWait text={hint ?? t("cv.conv.writing", { name: NAME[format] })} value={reading && pages.length > 1 ? read.done / pages.length : null} />;
    const w = width - pageInset * 2;
    if (format === "xlsx") {
      const n = Math.min(sheetAt, shown.book.length - 1);
      const sheet = shown.book[n];
      const many = shown.book.length > 1;
      return (
        <View style={{ flex: 1, gap: 8 }}>
          {many ? (
            <View style={{ height: 44, paddingHorizontal: pageInset }}>
              <ChipRow scroll>
                {shown.book.map((s, i) => (
                  <Chip key={i} label={s.name} selected={i === n} onPress={() => setSheetAt(i)} />
                ))}
              </ChipRow>
            </View>
          ) : null}
          <View style={{ paddingHorizontal: pageInset, paddingTop: 4 }}>{sheet ? <SheetGrid sheet={sheet} width={w} height={height - (many ? 52 : 0) - (hint ? 60 : 24)} more={(count) => t("cv.conv.rows", { count })} /> : null}</View>
        </View>
      );
    }
    // Running text is no easier to read across a whole tablet; a table is.
    const measure = Math.min(w, column - pageInset * 2);
    return (
      <View style={{ alignItems: "center", paddingTop: 4 }}>
        {format === "html" ? <WebPreview uri={shown.uri} width={measure} height={height - 24} /> : <TextPreview text={shown.text} mono={format !== "txt"} width={measure} height={height - 24} more={t("cv.conv.more")} />}
      </View>
    );
  };

  return (
    <>
      <Studio
        title={t(group === "other" ? "cv.conv.other" : `cv.conv.${group}`)}
        subtitle={title}
        actions={drawn ? <IconButton icon="compare" size={44} label={t("cv.conv.original")} color={original ? c.primary : c.text} onPress={() => setOriginal((v) => !v)} /> : undefined}
        stage={(box) => (
          <View style={{ flex: 1 }}>
            <View style={{ height: BAR, paddingHorizontal: pageInset + side, paddingTop: 4 }}>
              <Segmented<Group>
                value={group}
                onChange={(g) => {
                  setGroup(g);
                  setOriginal(false);
                }}
                options={[
                  { value: "docx", label: "Word" },
                  { value: "xlsx", label: "Excel" },
                  { value: "pptx", label: "PPT" },
                  { value: "other", label: t("cv.conv.tab.other") },
                ]}
              />
            </View>
            {offer ? (
              <View onLayout={(e) => setOfferH(e.nativeEvent.layout.height)} style={{ paddingHorizontal: pageInset + side, paddingBottom: 10 }}>
                <ScriptLine offer={offer} />
              </View>
            ) : null}
            {stage(box.width, box.height - BAR - (offer ? offerH : 0))}
          </View>
        )}
        float={hint && (drawn || shown) ? <StagePill text={hint} /> : null}
        optionsHeight={104}
        options={
          group === "docx" ? (
            <OptionStrip>
              {(["flow", "exact"] as const).map((v) => (
                <OptionTile key={v} label={t(`cv.conv.${v}`)} width={116} height={60} on={word === v} onPress={() => setWord(v)}>
                  <WordDrawing mode={v} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : group === "xlsx" ? (
            <OptionStrip>
              {(["tables", "pages", "single"] as const).map((v) => (
                <OptionTile key={v} label={t(`cv.conv.sheets.${v}`)} width={104} height={60} on={sheets === v} onPress={() => setSheets(v)}>
                  <SheetsDrawing mode={v} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : group === "pptx" ? (
            <OptionStrip>
              {(["auto", "none"] as const).map((v) => (
                <OptionTile key={v} label={t(`cv.conv.ground.${v}`)} width={104} height={60} on={ground === v} onPress={() => setGround(v)}>
                  <SlideDrawing filled={v === "auto"} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : (
            <OptionStrip>
              {PLAIN.map((v) => (
                <OptionTile
                  key={v}
                  label={v === "html" ? t("cv.conv.web") : NAME[v]}
                  width={76}
                  height={60}
                  on={plain === v}
                  onPress={() => {
                    setFirst(null);
                    setPlain(v);
                  }}
                >
                  <Icon name={PLAIN_ICON[v]} size={26} color={plain === v ? c.primaryText : c.textSecondary} />
                </OptionTile>
              ))}
            </OptionStrip>
          )
        }
        side={[
          ...(all.length > 1 ? [{ icon: "pages" as const, label: t("cv.pages"), onPress: () => setChoosing(true) }] : []),
          { icon: "share", label: t("common.share"), disabled: pages.length === 0 || empty, busy: job.running === "share", onPress: () => run("share") },
        ]}
        main={{ title: t("cv.conv.save", { name: NAME[format] }), icon: "download", disabled: pages.length === 0 || empty, onPress: () => run("save") }}
      />
      <PageChoice visible={choosing} docId={id} pages={all} value={keys} onDone={(k) => setChosen(k.length === all.length ? null : k)} onClose={() => setChoosing(false)} />
      <BusyOverlay
        visible={step !== null}
        art={group === "xlsx" ? "excel" : group === "pptx" ? "ppt" : "word"}
        title={step?.what === "write" ? t("cv.conv.writing", { name: NAME[format] }) : t("cv.conv.reading.short")}
        detail={step?.what === "read" && pages.length > 1 ? `${read.done} / ${pages.length}` : undefined}
        value={step?.what === "read" ? read.done / Math.max(1, pages.length) : (step?.value ?? null)}
        cancelLabel={t("common.cancel")}
        onCancel={job.stop}
      />
      {delivery.sheet}
    </>
  );
}

const PLAIN_ICON: Record<Plain, IconName> = { txt: "text", md: "code", html: "language", csv: "table" };

/** Lines that flow with a cursor in them, or blocks that stay where they are. */
function WordDrawing({ mode }: { mode: WordMode }) {
  const { c } = useTheme();
  const line = (w: number, key: number) => <View key={key} style={{ width: w, height: 3, borderRadius: 1.5, backgroundColor: c.borderStrong }} />;
  if (mode === "flow")
    return (
      <View style={{ width: 62, gap: 5 }}>
        {line(38, 0)}
        {line(62, 1)}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2, height: 3 }}>
          {line(30, 2)}
          <View style={{ width: 2, height: 13, borderRadius: 1, backgroundColor: c.accent }} />
          {line(22, 3)}
        </View>
        {line(48, 4)}
      </View>
    );
  const block = { position: "absolute", borderWidth: 1.2, borderColor: c.primary, borderRadius: 2, borderStyle: "dashed", padding: 3, gap: 3 } as const;
  return (
    <View style={{ width: 66, height: 44 }}>
      <View style={[block, { left: 0, top: 0, width: 36 }]}>{[26, 18].map(line)}</View>
      <View style={[block, { right: 0, top: 5, width: 24 }]}>{[14].map(line)}</View>
      <View style={[block, { left: 0, bottom: 0, right: 8 }]}>{[46, 32].map(line)}</View>
    </View>
  );
}

/** Which tables end up together: small grids over the tabs of a workbook. */
function SheetsDrawing({ mode }: { mode: SheetMode }) {
  const { c } = useTheme();
  const grid = (rows: number, key: number) => (
    <Surface key={key} style={{ borderWidth: 1, borderColor: c.borderStrong, borderRadius: 2, overflow: "hidden", backgroundColor: c.paper }}>
      {Array.from({ length: rows }, (_, i) => (
        <Surface on={i === 0 ? "surface" : undefined} key={i} style={{ flexDirection: "row", height: 6, borderTopWidth: i > 0 ? 1 : 0, borderTopColor: c.borderStrong, backgroundColor: i === 0 ? c.primarySubtleStrong : undefined }}>
          <View style={{ width: 13, borderRightWidth: 1, borderRightColor: c.borderStrong }} />
          <View style={{ width: 13 }} />
        </Surface>
      ))}
    </Surface>
  );
  const tabs = mode === "tables" ? 3 : mode === "pages" ? 2 : 1;
  return (
    <View style={{ alignItems: "center", gap: 6 }}>
      <View style={{ height: 28, flexDirection: mode === "tables" ? "row" : mode === "pages" ? "row" : "column", alignItems: "center", justifyContent: "center", gap: mode === "single" ? 2 : 5 }}>{mode === "tables" ? grid(4, 0) : [grid(mode === "pages" ? 4 : 2, 0), grid(2, 1)]}</View>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {Array.from({ length: tabs }, (_, i) => (
          <View key={i} style={{ width: 16, height: 5, borderRadius: 2, backgroundColor: i === 0 ? c.accent : c.borderStrong }} />
        ))}
      </View>
    </View>
  );
}

/** Text on the page's own background, or on white. */
function SlideDrawing({ filled }: { filled: boolean }) {
  const { c } = useTheme();
  return (
    <Surface style={{ width: 62, height: 38, borderRadius: 3, borderWidth: 1, borderColor: c.borderStrong, backgroundColor: c.paper, overflow: "hidden", padding: 7, gap: 5 }}>
      {filled ? <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundImage: `linear-gradient(135deg, ${c.primarySubtle} 0%, ${c.primarySubtleStrong} 100%)` }} /> : null}
      <View style={{ width: 30, height: 4, borderRadius: 2, backgroundColor: c.accent }} />
      <View style={{ width: 44, height: 3, borderRadius: 1.5, backgroundColor: c.textTertiary, opacity: 0.6 }} />
      <View style={{ width: 36, height: 3, borderRadius: 1.5, backgroundColor: c.textTertiary, opacity: 0.6 }} />
    </Surface>
  );
}
