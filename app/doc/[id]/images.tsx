/** Pages as pictures: one per page, or all of them in one long picture. Into the album, a folder or another app. */
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import type { OutFile } from "../../../src/native/deliver.ts";
import type { PageState } from "../../../src/native/docs.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { named, pageFiles, pagePictures } from "../../../src/native/page-images.ts";
import { toAlbum } from "../../../src/native/picture-out.ts";
import { useApp } from "../../../src/state/app.tsx";
import { usePageUri, useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { useColumn } from "../../../src/ui/column.tsx";
import { useDelivery } from "../../../src/ui/deliver.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Canvas, Surface } from "../../../src/ui/ground.tsx";
import { Button, EmptyState, Segmented } from "../../../src/ui/kit.tsx";
import { longPlan, LongPreview, type LongLook } from "../../../src/ui/long-preview.tsx";
import { goBack, NavBar } from "../../../src/ui/nav-bar.tsx";
import { PageChoice, PageGrid, toggled } from "../../../src/ui/page-choice.tsx";
import { OptionRows, OptionStrip, OptionTile, StagePill, Studio, ValueSlider, WordChoice } from "../../../src/ui/pictures/studio.tsx";
import { useJob } from "../../../src/ui/pictures/use-render.ts";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { pageInset, useTheme } from "../../../src/ui/theme.ts";
import { useMade } from "../../../src/ui/use-made.ts";
import { ZoomPaper } from "../../../src/ui/zoom.tsx";

const FORMATS = ["jpg", "png"] as const;
type Format = (typeof FORMATS)[number];
const SIDES = { full: undefined, large: 2400, medium: 1600, small: 1000 } as const;
type Size = keyof typeof SIDES;
const SIZES = Object.keys(SIDES) as Size[];
/** Missing: the page's own picture, not encoded once more. */
const QUALITY = { best: undefined, good: 0.82, small: 0.6 } as const;
type Quality = keyof typeof QUALITY;
const QUALITIES = Object.keys(QUALITY) as Quality[];
const LOOKS = ["plain", "gap", "paper"] as const;
type Look = (typeof LOOKS)[number];
/** Space between pages in % of the width that suits each look. */
const SPACE: Record<Look, number> = { plain: 0, gap: 3, paper: 4.5 };
const WIDTHS = [720, 1080, 1440, 2160] as const;
type LongTab = "look" | "size" | "numbers";
const oneOf =
  <T extends string | number>(list: readonly T[]) =>
  (v: unknown): v is T =>
    list.includes(v as T);
const BAR = 54;

export default function Images() {
  const { id, as, keys, album } = useLocalSearchParams<{ id: string; as?: string; keys?: string; album?: string }>();
  const app = useApp();
  const { t } = app;
  const { side } = useColumn();
  const open = useDocument(id);
  const delivery = useDelivery(open?.doc);
  const job = useJob();
  const made = useMade<OutFile[]>();
  const [mode, setMode] = useState<"pages" | "long">(as === "long" ? "long" : "pages");
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(keys ? new Set(keys.split(",")) : null);
  const [choosing, setChoosing] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  const [format, setFormat] = usePref<Format>("images.format", "jpg", oneOf(FORMATS));
  const [size, setSize] = usePref<Size>("images.size", "full", oneOf(SIZES));
  const [quality, setQuality] = usePref<Quality>("images.quality", "best", oneOf(QUALITIES));
  const [look, setLook] = usePref<Look>("long.look", "plain", oneOf(LOOKS));
  const [space, setSpace] = usePref<number>("long.space", SPACE.plain);
  const [width, setWidth] = usePref<number>("long.width", 1080, oneOf(WIDTHS));
  const [numbers, setNumbers] = usePref<boolean>("long.numbers", false);
  const [tab, setTab] = useState<LongTab>("look");

  const pages = open?.state.pages ?? [];
  const title = open?.doc.title ?? "";
  const picked = useMemo(() => pages.filter((p) => !chosen || chosen.has(p.key)), [pages, chosen]);
  const many = pages.length > 1;
  const long: LongLook = { look, width, gap: space / 100, pageNumbers: numbers };
  const plan = useMemo(() => longPlan(picked, long), [picked, look, width, space, numbers]);
  const count = mode === "long" ? (picked.length > 0 ? plan.parts.length : 0) : picked.length;

  const make = (signal: AbortSignal): Promise<OutFile[]> => {
    const onProgress = (done: number, total: number) => setProgress(total > 1 ? done / total : null);
    const what = picked.map((p) => `${p.key}${p.image}`).join();
    if (mode === "pages") {
      const side = SIDES[size];
      const q = QUALITY[quality];
      return made(`${what}|${format}|${size}|${quality}`, () =>
        pageFiles(id, title, picked.map((p) => ({ key: p.key, index: pages.indexOf(p) })), pages.length, { format, ...(side ? { maxSide: side } : {}), ...(format === "jpg" && q ? { quality: q } : {}) }, { signal, onProgress }),
      );
    }
    return made(`${what}|${JSON.stringify(long)}`, async () => {
      const pictures = await pagePictures(id, picked.map((p) => p.key), { signal, onProgress });
      setProgress(null);
      const parts = await engine.call("image.long", { pages: pictures, options: long, quality: 0.9 }, { lane: "bg", signal });
      return named(parts.map((p) => p.uri), title);
    });
  };
  const run = (what: "album" | "folder" | "share"): Promise<boolean> => {
    let done = false;
    return job
      .run(what, async (signal) => {
        setMaking(true);
        try {
          const files = await make(signal);
          if (signal.aborted) return;
          if (what === "album") done = await toAlbum(app, files.map((f) => f.uri));
          else {
            // The system's window comes next; the overlay would stay in front of our own question.
            setMaking(false);
            if (what === "folder") done = await delivery.save(files);
            else await delivery.share(files);
          }
        } finally {
          setMaking(false);
          setProgress(null);
        }
      })
      .catch((e: unknown) => toastError(t, e, title))
      .then(() => done);
  };

  // "Save to album" from the menu: no questions, straight there and back.
  const straight = useRef(album === "1");
  useEffect(() => {
    if (!straight.current || !open || pages.length === 0) return;
    straight.current = false;
    void run("album").then((ok) => (ok ? goBack() : undefined));
  }, [open]);

  if (open === null)
    return (
      <Canvas>
        <NavBar title={t("cv.img")} />
        <EmptyState icon="doc" title={t("er.gone")} />
      </Canvas>
    );

  const same = picked.every((p) => p.width === picked[0]?.width && p.height === picked[0]?.height);
  const pixels = (p: PageState): string => {
    const k = Math.min(1, (SIDES[size] ?? Infinity) / Math.max(p.width, p.height));
    return `${Math.round(p.width * k)} × ${Math.round(p.height * k)}`;
  };
  const hint = picked.length === 0 ? t("cv.img.choose") : mode === "long" ? (plan.parts.length > 1 ? t("cv.long.parts", { size: `${plan.width} × ${plan.height}`, count: plan.parts.length }) : `${plan.width} × ${plan.height}`) : same && picked[0] ? pixels(picked[0]) : t("cv.img.count", { count: picked.length });
  const all = picked.length === pages.length;

  return (
    <>
      <Studio<LongTab>
        title={t("cv.img")}
        subtitle={title}
        actions={
          mode === "pages" && many ? <Button kind="text" size="sm" title={t(all ? "cv.pages.none" : "common.selectAll")} onPress={() => setChosen(all ? new Set() : null)} style={{ marginRight: 8 }} /> : undefined
        }
        stage={(box) => (
          <View style={{ flex: 1 }}>
            {many ? (
              <View style={{ height: BAR, paddingHorizontal: pageInset + side, paddingTop: 4 }}>
                <Segmented
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: "pages", label: t("cv.img.pages") },
                    { value: "long", label: t("cv.img.long") },
                  ]}
                />
              </View>
            ) : null}
            {pages.length === 0 ? null : mode === "long" ? (
              <LongPreview docId={id} pages={picked} look={long} width={box.width} height={box.height - (many ? BAR : 0)} top={8} cut={(n) => t("cv.long.cut", { n })} />
            ) : many ? (
              <PageGrid docId={id} pages={pages} chosen={new Set(picked.map((p) => p.key))} bottom={56} onToggle={(key) => setChosen(toggled(new Set(picked.map((p) => p.key)), key))} />
            ) : (
              <OnePage docId={id} page={pages[0]!} width={box.width} height={box.height} />
            )}
          </View>
        )}
        wait={open === undefined}
        float={pages.length > 0 ? <StagePill text={hint} /> : null}
        tabs={
          mode === "long"
            ? [
                { id: "look", icon: "palette", label: t("cv.long.look") },
                { id: "size", icon: "size", label: t("cv.img.size") },
                { id: "numbers", icon: "numbers", label: t("cv.long.numbers"), dot: numbers },
              ]
            : undefined
        }
        tab={tab}
        onTab={setTab}
        optionsHeight={mode === "long" ? undefined : 146}
        options={
          mode === "pages" ? (
            <OptionRows>
              <WordChoice label={t("cv.img.format")} value={format} onChange={setFormat} options={FORMATS.map((v) => ({ value: v, label: v.toUpperCase() }))} />
              <WordChoice label={t("cv.img.size")} value={size} onChange={setSize} options={SIZES.map((v) => ({ value: v, label: t(`cv.img.size.${v}`) }))} />
              {format === "jpg" ? <WordChoice label={t("cv.img.quality")} value={quality} onChange={setQuality} options={QUALITIES.map((v) => ({ value: v, label: t(`cv.img.quality.${v}`) }))} /> : null}
            </OptionRows>
          ) : tab === "look" ? (
            <OptionStrip>
              {LOOKS.map((v) => (
                <OptionTile
                  key={v}
                  label={t(`cv.long.${v}`)}
                  width={86}
                  on={look === v}
                  onPress={() => {
                    setLook(v);
                    setSpace(SPACE[v]);
                  }}
                >
                  <LookDrawing look={v} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : tab === "size" ? (
            <OptionRows>
              <WordChoice label={t("cv.long.width")} value={width} onChange={setWidth} options={WIDTHS.map((v) => ({ value: v as number, label: String(v) }))} />
              <ValueSlider label={t("cv.long.space")} value={space} min={0} max={12} step={0.5} onChange={setSpace} format={(v) => `${Math.round((v * width) / 100)} px`} />
            </OptionRows>
          ) : (
            <WordChoice
              label={t("cv.long.numbers")}
              value={numbers ? "on" : "off"}
              onChange={(v) => setNumbers(v === "on")}
              options={(["off", "on"] as const).map((v) => ({ value: v, label: t(`cv.long.numbers.${v}`) }))}
            />
          )
        }
        side={[
          ...(mode === "long" && many ? [{ icon: "pages" as const, label: t("cv.pages"), onPress: () => setChoosing(true) }] : []),
          { icon: "folder", label: t("cv.folder"), disabled: count === 0, busy: job.running === "folder", onPress: () => void run("folder") },
          { icon: "share", label: t("common.share"), disabled: count === 0, busy: job.running === "share", onPress: () => void run("share") },
        ]}
        main={{ title: t("cv.img.album", { count: Math.max(1, count) }), icon: "photos", disabled: count === 0, onPress: () => void run("album") }}
      />
      <PageChoice visible={choosing} docId={id} pages={pages} value={picked.map((p) => p.key)} onDone={(k) => setChosen(new Set(k))} onClose={() => setChoosing(false)} />
      <BusyOverlay visible={making} art={mode === "long" ? "long_image" : "pages_to_images"} title={t("cv.img.making")} value={progress} cancelLabel={t("common.cancel")} onCancel={job.stop} />
      {delivery.sheet}
    </>
  );
}

function OnePage({ docId, page, width, height }: { docId: string; page: PageState; width: number; height: number }) {
  const uri = usePageUri(docId, page, "image");
  return <ZoomPaper uri={uri} aspect={page.width / page.height} width={width} height={height} pad={{ top: 14, bottom: 48, left: 28, right: 28 }} seed={page.key} />;
}

/** Two pages, joined the way the tile says. */
function LookDrawing({ look }: { look: Look }) {
  const { c, shadow } = useTheme();
  const gap = look === "plain" ? 0 : 5;
  const sheet = (i: number) => (
    <Surface key={i} style={{ width: look === "paper" ? 28 : 34, height: 22, backgroundColor: c.paper, paddingHorizontal: 5, paddingTop: 5, gap: 3, ...(look === "paper" ? { boxShadow: shadow.xs } : {}), ...(look === "gap" && i > 0 ? { borderTopWidth: 1, borderTopColor: c.border } : {}) }}>
      {[1, 0.75, 0.9].map((w) => (
        <View key={w} style={{ width: `${w * 100}%`, height: 2, borderRadius: 1, backgroundColor: c.borderStrong }} />
      ))}
    </Surface>
  );
  return <Surface on={look === "paper" ? undefined : "surface"} style={{ borderRadius: 3, overflow: "hidden", alignItems: "center", gap, backgroundColor: look === "paper" ? c.bgSecondary : c.paper, paddingVertical: look === "paper" ? 3 : 0, paddingHorizontal: look === "paper" ? 5 : 0 }}>{[0, 1].map(sheet)}</Surface>;
}
