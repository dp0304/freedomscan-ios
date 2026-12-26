/** Several pages or photos on one sheet of paper (拼圖): choose a layout, hold and move pictures, save or print. */
import type { CollageLayout, CollageOptions, PaperId } from "@freedomscan/studio/compose";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { pageLang } from "../../../src/lib/pictures/lang.ts";
import { homePaper } from "../../../src/native/country.ts";
import { docs } from "../../../src/native/docs.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { keepAndOpen, printPictures, sharePictures, toAlbum, type OutPicture } from "../../../src/native/picture-out.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { toastError } from "../../../src/ui/errors.ts";
import { EmptyState, IconButton } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";
import { AddPictures } from "../../../src/ui/pictures/add-pictures.tsx";
import { CollageBoard, PlanDrawing, planCollage, type CollageItem, type CollageLook } from "../../../src/ui/pictures/collage-board.tsx";
import { CropModal } from "../../../src/ui/pictures/crop-modal.tsx";
import { ColorRow, OptionRows, OptionStrip, OptionTile, PAPER_COLORS, StagePill, Studio, ValueSlider, WordChoice } from "../../../src/ui/pictures/studio.tsx";
import { PictureTools } from "../../../src/ui/pictures/picture-tools.tsx";
import { useJob } from "../../../src/ui/pictures/use-render.ts";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { useTheme } from "../../../src/ui/theme.ts";

type LayoutId = "auto" | "g1" | "g2" | "g3" | "g4" | "g6" | "g9" | "mosaic" | "hero" | "masonry";
const LAYOUTS: readonly LayoutId[] = ["auto", "g2", "g4", "mosaic", "hero", "masonry", "g3", "g6", "g9", "g1"];
const isLayout = (v: unknown): v is LayoutId => LAYOUTS.includes(v as LayoutId);
const layoutOptions = (id: LayoutId): Partial<Pick<CollageOptions, "layout" | "perSheet">> => {
  if (id === "auto") return { layout: "auto" };
  if (id.startsWith("g")) return { layout: "grid", perSheet: Number(id.slice(1)) as 1 | 2 | 3 | 4 | 6 | 9 };
  return { layout: id as CollageLayout };
};
const PAPERS = ["a4", "a5", "letter", "4x6", "square"] as const satisfies readonly PaperId[];
type Paper = (typeof PAPERS)[number];
const isPaper = (v: unknown): v is Paper => PAPERS.includes(v as Paper);
const TURNS = ["auto", "portrait", "landscape"] as const;
type Turn = (typeof TURNS)[number];
const isTurn = (v: unknown): v is Turn => TURNS.includes(v as Turn);
const BORDERS = ["none", "hairline", "paper"] as const;
const isBorder = (v: unknown): v is CollageLook["border"] => BORDERS.includes(v as CollageLook["border"]);
type TabId = "layout" | "paper" | "space" | "look" | "numbers";

export default function Collage() {
  const { id, keys } = useLocalSearchParams<{ id: string; keys?: string }>();
  const app = useApp();
  const { t } = app;
  const { c } = useTheme();
  const open = useDocument(id);
  const [items, setItems] = useState<CollageItem[]>([]);
  const [at, setAt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [cutting, setCutting] = useState<{ id: string; uri: string; width: number; height: number } | null>(null);
  const [tab, setTab] = useState<TabId>("layout");
  const [layout, setLayout] = usePref<LayoutId>("collage.layout", "auto", isLayout);
  const [paper, setPaper] = usePref<Paper>("collage.paper", homePaper(), isPaper);
  const [turn, setTurn] = usePref<Turn>("collage.turn", "auto", isTurn);
  const [margin, setMargin] = usePref<number>("collage.margin", 10);
  const [gap, setGap] = usePref<number>("collage.gap", 5);
  const [border, setBorder] = usePref<CollageLook["border"]>("collage.border", "none", isBorder);
  const [background, setBackground] = usePref<string>("collage.back", "#FFFFFF");
  const [numbers, setNumbers] = usePref<boolean>("collage.numbers", false);
  const [pageNumbers, setPageNumbers] = usePref<boolean>("collage.pages", false);
  const job = useJob();
  const serial = useRef(0);
  const title = open?.doc.title ?? "";
  const name = t("pi.collage.name", { name: title });

  const ready = open !== undefined && open !== null;
  useEffect(() => {
    if (!open || items.length > 0) return;
    const wanted = keys ? keys.split(",") : null;
    const pages = wanted ? wanted.flatMap((k) => open.state.pages.filter((p) => p.key === k)) : open.state.pages;
    setItems(pages.map((p) => ({ id: p.key, uri: null, width: p.width, height: p.height, docId: id, page: p })));
  }, [ready]);

  const sizes = items.map((i) => ({ width: i.width, height: i.height }));
  const shape = sizes.map((s) => (s.width / s.height).toFixed(3)).join();
  const common: CollageOptions = { paper, orientation: turn, marginMm: margin, gapMm: gap, border, background, numbers, pageNumbers };
  const plan = useMemo(() => planCollage(sizes, { ...common, ...layoutOptions(layout) }), [shape, layout, paper, turn, margin, gap, numbers, pageNumbers]);
  const drawings = useMemo(() => LAYOUTS.map((l) => ({ id: l, plan: planCollage(sizes.slice(0, 9), { paper, orientation: turn, marginMm: 12, gapMm: 9, ...layoutOptions(l) }) })), [shape, paper, turn]);
  const sheet = Math.min(at, plan.sheets.length - 1);

  const move = (itemId: string, to: number) =>
    setItems((all) => {
      const from = all.findIndex((i) => i.id === itemId);
      if (from < 0 || from === to) return all;
      const next = [...all];
      const [it] = next.splice(from, 1);
      if (it) next.splice(to, 0, it);
      return next;
    });
  /** The picture as a file: a page of a document is drawn first if need be. */
  const fileOf = async (it: CollageItem) => {
    if (it.uri || !it.docId || !it.page) return { uri: it.uri ?? "", width: it.width, height: it.height };
    const r = await docs.ensurePageImage(it.docId, it.page.key);
    return { uri: r.uri, width: r.width, height: r.height };
  };
  const change = async (it: CollageItem, how: { turn?: 90; quad?: Parameters<typeof engine.call<"photo.cut">>[1]["quad"] }) => {
    try {
      const file = await fileOf(it);
      const r = await engine.call("photo.cut", { uri: file.uri, ...how });
      setItems((all) => all.map((x) => (x.id === it.id ? { ...x, uri: r.uri, width: r.width, height: r.height } : x)));
    } catch (e) {
      toastError(t, e, title);
    }
  };
  const chosen = items.find((i) => i.id === selected);

  const make = async (signal: AbortSignal): Promise<OutPicture[]> => {
    const pictures: { uri: string; width: number; height: number }[] = [];
    for (const it of items) {
      if (signal.aborted) throw new DOMException("stopped", "AbortError");
      pictures.push(await fileOf(it));
    }
    return engine.call("compose.collage", { pictures, options: { ...common, ...layoutOptions(layout), dpi: plan.perSheet <= 2 ? 300 : 240, lang: pageLang(app.locale) } }, { lane: "bg", signal });
  };
  const run = (what: string, fn: (pages: OutPicture[], signal: AbortSignal) => Promise<unknown>) =>
    job
      .run(what, async (signal) => {
        await fn(await make(signal), signal);
      })
      .catch((e: unknown) => toastError(t, e, title));
  const save = () =>
    run("save", async (pages, signal) => {
      if (!open) return;
      const folder = await app.library?.repo.getFolder(open.doc.folderId);
      await keepAndOpen(app, { title: name, type: open.doc.type, pages, source: open.doc.meta.source.kind, folder: folder ?? null, sensitive: open.doc.sensitivity === "sensitive" }, signal);
    });

  if (open === null)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={t("tool2.collage")} />
        <EmptyState icon="doc" title={t("er.gone")} />
      </View>
    );
  const slides = plan.sheets.length;
  return (
    <>
      <Studio<TabId>
        title={t("tool2.collage")}
        subtitle={items.length > 0 ? t("pi.collage.count", { pictures: items.length, sheets: slides }) : undefined}
        actions={<IconButton icon="plus" label={t("pi.add")} size={44} onPress={() => setAdding(true)} />}
        stage={(box) =>
          items.length > 0 ? (
            <CollageBoard items={items} plan={plan} look={{ border, background, numbers, pageNumbers }} width={box.width} height={box.height} at={sheet} onAt={setAt} selected={selected} onSelect={setSelected} onMove={move} />
          ) : null
        }
        wait={items.length === 0}
        float={
          chosen ? (
            <PictureTools
              tools={[
                { icon: "rotate", label: t("pi.turn"), onPress: () => void change(chosen, { turn: 90 }) },
                { icon: "crop", label: t("pi.cut"), onPress: () => void fileOf(chosen).then((f) => setCutting({ id: chosen.id, ...f }), (e: unknown) => toastError(t, e, title)) },
                { icon: "left", label: t("pi.earlier"), disabled: items[0]?.id === chosen.id, onPress: () => move(chosen.id, Math.max(0, items.indexOf(chosen) - 1)) },
                { icon: "right", label: t("pi.later"), disabled: items.at(-1)?.id === chosen.id, onPress: () => move(chosen.id, Math.min(items.length - 1, items.indexOf(chosen) + 1)) },
                {
                  icon: "trash",
                  label: t("common.remove"),
                  disabled: items.length < 2,
                  onPress: () => {
                    setSelected(null);
                    setItems((all) => all.filter((i) => i.id !== chosen.id));
                  },
                },
              ]}
            />
          ) : slides > 1 ? (
            <StagePill text={`${sheet + 1} / ${slides}`} label={t("common.pageOf", { page: sheet + 1, total: slides })} />
          ) : null
        }
        tabs={[
          { id: "layout", icon: "collage", label: t("pi.tab.layout") },
          { id: "paper", icon: "doc", label: t("pi.tab.paper") },
          { id: "space", icon: "gridLines", label: t("pi.tab.space") },
          { id: "look", icon: "palette", label: t("pi.tab.look") },
          { id: "numbers", icon: "numbers", label: t("pi.numbers") },
        ]}
        tab={tab}
        onTab={setTab}
        options={
          tab === "layout" ? (
            <OptionStrip>
              {drawings.map((d) => (
                <OptionTile key={d.id} label={layoutName(t, d.id)} on={layout === d.id} onPress={() => setLayout(d.id)}>
                  <PlanDrawing plan={d.plan} height={48} on={layout === d.id} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : tab === "paper" ? (
            <OptionRows>
              <WordChoice label={t("pi.size")} value={paper} onChange={setPaper} options={PAPERS.map((p) => ({ value: p, label: paperName(t, p) }))} />
              <WordChoice label={t("pi.way")} value={turn} onChange={setTurn} options={TURNS.map((v) => ({ value: v, label: t(`pi.way.${v}`) }))} />
            </OptionRows>
          ) : tab === "space" ? (
            <OptionRows>
              <ValueSlider label={t("pi.margin")} value={margin} min={0} max={25} onChange={setMargin} format={(v) => `${Math.round(v)} mm`} />
              <ValueSlider label={t("pi.gap")} value={gap} min={0} max={20} onChange={setGap} format={(v) => `${Math.round(v)} mm`} />
            </OptionRows>
          ) : tab === "look" ? (
            <OptionRows>
              <WordChoice label={t("pi.border")} value={border} onChange={setBorder} options={BORDERS.map((v) => ({ value: v, label: t(`pi.border.${v}`) }))} />
              <ColorRow label={t("pi.back")} colors={PAPER_COLORS} value={background} onChange={setBackground} />
            </OptionRows>
          ) : (
            <WordChoice
              value={numbers && pageNumbers ? "both" : numbers ? "pictures" : pageNumbers ? "pages" : "none"}
              onChange={(v) => {
                setNumbers(v === "pictures" || v === "both");
                setPageNumbers(v === "pages" || v === "both");
              }}
              options={(["none", "pictures", "pages", "both"] as const).map((v) => ({ value: v, label: t(`pi.numbers.${v}`) }))}
            />
          )
        }
        side={[
          { icon: "print", label: t("common.print"), disabled: items.length === 0, busy: job.running === "print", onPress: () => void run("print", (pages, signal) => printPictures(app, name, pages, signal)) },
          { icon: "photos", label: t("pi.out.album"), disabled: items.length === 0, busy: job.running === "album", onPress: () => void run("album", (pages) => toAlbum(app, pages.map((p) => p.uri), name)) },
          { icon: "share", label: t("common.share"), disabled: items.length === 0, busy: job.running === "share", onPress: () => void run("share", (pages, signal) => sharePictures(app, name, pages, slides > 1 ? "pdf" : "jpg", signal)) },
        ]}
        main={{ title: t("pi.save.doc"), disabled: items.length === 0, onPress: () => void save() }}
      />
      <AddPictures
        visible={adding}
        onClose={() => setAdding(false)}
        onAdd={(more) => {
          setItems((all) => [...all, ...more.map((p) => ({ id: `new-${++serial.current}`, uri: p.uri, width: p.width, height: p.height }))]);
          setAt(999);
        }}
      />
      <CropModal
        photo={cutting}
        onClose={() => setCutting(null)}
        onDone={(quad) => {
          const it = items.find((i) => i.id === cutting?.id);
          setCutting(null);
          if (it) void change(it, { quad });
        }}
      />
      <BusyOverlay visible={job.running !== null} art="collage" title={t("pi.making")} cancelLabel={t("common.cancel")} onCancel={job.stop} />
    </>
  );
}

type T = ReturnType<typeof useApp>["t"];
const layoutName = (t: T, l: LayoutId): string => (l.startsWith("g") ? t("pi.collage.per", { count: Number(l.slice(1)) }) : t(`pi.collage.${l}`));
const paperName = (t: T, p: Paper): string => (p === "square" ? t("pi.paper.square") : p === "4x6" ? "4×6" : p === "letter" ? "Letter" : p.toUpperCase());

