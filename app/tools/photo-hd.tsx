/**
 * Photo HD (照片高清): small, blurry, grainy and faded photos made clear, scratches filled, prints cut
 * out of the picture they were photographed in. The result shows at once next to the photo as it was.
 * `?photo=<file uri>` opens with that picture (the camera's "old photo").
 */
import type { Quad } from "@freedomscan/imaging";
import { upscaleZoom } from "@freedomscan/vision/upscale";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import type { NormStroke } from "../../src/lib/pipeline/plan.ts";
import { isoDate } from "../../src/lib/time.ts";
import { engine } from "../../src/native/engine/index.ts";
import { keepAndStay, sharePictures, toAlbum, type OutPicture } from "../../src/native/picture-out.ts";
import { pickImages } from "../../src/native/platform.ts";
import { CLEAR_PACK } from "../../src/native/vision-models.ts";
import { vision, type Picture } from "../../src/native/vision.ts";
import { useApp } from "../../src/state/app.tsx";
import { usePref } from "../../src/state/prefs.ts";
import { ask } from "../../src/ui/ask.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { goBack } from "../../src/ui/nav-bar.tsx";
import { takeIn, type AddedPicture } from "../../src/ui/pictures/add-pictures.tsx";
import { Compare } from "../../src/ui/pictures/compare.tsx";
import { CropModal } from "../../src/ui/pictures/crop-modal.tsx";
import { OfferSheet, percent, useOffer } from "../../src/ui/pictures/model-offer.tsx";
import { ActionTile, OptionRows, OptionStrip, StagePill, Studio, ValueSlider, WordChoice } from "../../src/ui/pictures/studio.tsx";
import { ToolCamera } from "../../src/ui/pictures/tool-camera.tsx";
import { ToolStart } from "../../src/ui/pictures/tool-start.tsx";
import { useJob, useRender } from "../../src/ui/pictures/use-render.ts";
import { BusyOverlay } from "../../src/ui/progress.tsx";
import { BrushEditor } from "../../src/ui/review/brush-editor.tsx";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";
import { ZoomPaper } from "../../src/ui/zoom.tsx";

/** Long side of what is looked at, before doubling; saving takes the whole photo. */
const VIEW = 1400;

interface Start {
  photo: AddedPicture;
  /** The picture around a print that was cut out. */
  whole: AddedPicture | null;
}

export default function PhotoHd() {
  const { photo: given } = useLocalSearchParams<{ photo?: string }>();
  const { t } = useApp();
  const [start, setStart] = useState<Start | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(Boolean(given));

  /** `print`: the photo of a photo, so its edges are looked for. */
  const bring = async (uri: string, print: boolean) => {
    setBusy(true);
    try {
      const [whole] = await takeIn([{ uri }]);
      if (!whole) return;
      const found = print ? await engine.call("photo.edges", { uri: whole.uri }) : null;
      setStart(found ? { photo: await engine.call("photo.cut", { uri: whole.uri, quad: found.quad, quality: 0.96 }), whole } : { photo: whole, whole: null });
      setCamera(false);
    } catch (e) {
      toastError(t, e);
      if (given) goBack();
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (given) void bring(given, true);
  }, [given]);
  const album = async () => {
    try {
      const [p] = await pickImages(false);
      if (p) await bring(p.uri, false);
    } catch (e) {
      toastError(t, e);
    }
  };
  useBack(camera ? () => setCamera(false) : null);

  if (camera)
    return (
      <ToolCamera
        title={t("tool2.photo_hd")}
        name="photohd.cam"
        art="photo_hd"
        hint={t("pi.hd.take.hint")}
        left={{ icon: "photos", label: t("pi.out.album"), onPress: () => void album(), busy }}
        onShot={(p) => bring(p.uri, true)}
        onBack={() => setCamera(false)}
      />
    );
  if (start) return <Editor key={start.photo.uri} start={start} onBack={given ? goBack : () => setStart(null)} />;
  if (given)
    return (
      <ToolScreen title={t("tool2.photo_hd")} busy>
        {null}
      </ToolScreen>
    );
  return (
    <ToolStart
      title={t("tool2.photo_hd")}
      scene="photo_hd"
      headline={t("pi.hd.start")}
      line={t("pi.hd.start.d")}
      main={{ icon: "photos", label: t("pi.hd.choose"), busy, onPress: () => void album() }}
      ways={[{ icon: "camera", label: t("pi.hd.take"), onPress: () => setCamera(true) }]}
    />
  );
}

type Tab = "clear" | "old" | "cut";

function Editor({ start, onBack }: { start: Start; onBack: () => void }) {
  const app = useApp();
  const { t } = app;
  const job = useJob();
  const [photo, setPhoto] = useState(start.photo);
  const [tab, setTab] = useState<Tab>("clear");
  const [strength, setStrength] = usePref<number>("photohd.strength", 1, (v): v is number => typeof v === "number" && v >= 0 && v <= 2);
  const [sliding, setSliding] = useState<number | null>(null);
  const [double, setDouble] = useState<boolean | null>(null);
  const [colors, setColors] = useState<boolean | "auto">("auto");
  const [scratches, setScratches] = useState<boolean | "auto">("auto");
  const [strokes, setStrokes] = useState<NormStroke[]>([]);
  const [zoomed, setZoomed] = useState(false);
  const [crop, setCrop] = useState(false);
  const [brush, setBrush] = useState(false);
  /** Changed by hand since it was last saved. */
  const own = useRef(false);
  const full = useRef<{ key: string; made: OutPicture } | null>(null);
  const latest = useRef<{ redrawing: boolean; clean: Picture | null }>({ redrawing: false, clean: null });

  // Decided here, by the photo's own size: the preview is made from a smaller copy.
  const mayDouble = photo.width * photo.height <= 3_600_000;
  const doubled = mayDouble && (double ?? photo.width * photo.height <= 2_500_000);
  const settings = { double: doubled, strength, colors, scratches, strokes };
  const view = useRender((signal) => engine.call("photo.hd", { uri: photo.uri, ...settings, maxSide: VIEW }, { signal }), [photo.uri, doubled, strength, colors, scratches, strokes], 60);
  useEffect(() => {
    if (view.error) toastError(t, view.error);
  }, [view.error]);
  const seen = view.value;

  // With the network on the phone the photo is redrawn whole, which takes a while: the quick way shows first.
  const offer = useOffer(CLEAR_PACK);
  const [offering, setOffering] = useState(false);
  const [likesFine, setLikesFine] = usePref<boolean>("photohd.fine", true, (v): v is boolean => typeof v === "boolean");
  const fine = doubled && likesFine && offer?.state.kind === "ready";
  const [share, setShare] = useState(0);
  const redrawn = useRef(new Map<string, Picture>());
  const key = JSON.stringify([photo.uri, colors, scratches, strokes]);
  const clear = useRender(
    fine && seen
      ? async (signal) => {
          const known = redrawn.current.get(key);
          if (known) return { key, picture: known };
          setShare(0);
          const base = await engine.call("photo.hd", { uri: photo.uri, double: false, strength: 0, colors, scratches, strokes, quality: 0.97 }, { signal });
          const picture = (await vision().upscale?.(base, { signal, onProgress: (n) => !signal.aborted && setShare(n) })) ?? null;
          if (picture) redrawn.current.set(key, picture);
          return { key, picture };
        }
      : null,
    [key],
    200,
  );
  useEffect(() => {
    if (clear.error) toastError(t, clear.error);
  }, [clear.error]);
  const clean = fine && clear.value?.key === key ? clear.value.picture : null;
  const redrawing = fine && !clean && !clear.error;
  const zoom = (doubled ? 2 : 1) * (fine ? upscaleZoom(photo.width, photo.height) : 1);
  const size = clean ? `${clean.width} × ${clean.height}` : `${Math.round(photo.width * zoom)} × ${Math.round(photo.height * zoom)}`;
  const small = Math.max(photo.width, photo.height) <= VIEW;

  latest.current = { redrawing, clean };
  const done = seen ? seen.steps.filter((s) => s !== "scratches" || seen.damage > 0 || strokes.length > 0) : [];
  const note = !seen
    ? t("pi.hd.working")
    : redrawing
      ? t("pi.hd.fine.on", { n: Math.floor(share * 100) })
      : scratches === true && seen.damage === 0 && strokes.length === 0
        ? t("pi.hd.noscratch")
        : clean
          ? [...done.filter((s) => s === "colors" || s === "scratches").map((s) => t(`pi.hd.did.${s}`)), t("pi.hd.size.fine")].join(" · ")
          : done.length > 0
            ? done.map((s) => t(`pi.hd.did.${s}`)).join(" · ")
            : small
              ? t("pi.hd.fine")
              : null;

  const run = (name: string, fn: (signal: AbortSignal) => Promise<void>) =>
    void job.run(name, async (signal) => {
      try {
        await fn(signal);
      } catch (e) {
        if (!signal.aborted) toastError(t, e);
      }
    });
  /** The whole photo with these settings; made once for all that is done with it. */
  const whole = async (signal: AbortSignal): Promise<OutPicture> => {
    // The redrawn photo is whole already: at most it has to be waited for.
    while (latest.current.redrawing && !signal.aborted) await new Promise((r) => setTimeout(r, 80));
    if (latest.current.clean) return latest.current.clean;
    const as = JSON.stringify([photo.uri, settings]);
    if (full.current?.key === as) return full.current.made;
    const r = await engine.call("photo.hd", { uri: photo.uri, ...settings, quality: 0.95 }, { signal, lane: "bg" });
    const made: OutPicture = { uri: r.uri, width: r.width, height: r.height, thumbUri: r.thumbUri };
    full.current = { key: as, made };
    return made;
  };
  const title = t("pi.hd.file", { date: isoDate(new Date()) });
  const finish = (name: string, fn: (p: OutPicture, signal: AbortSignal) => Promise<unknown>) =>
    run(name, async (signal) => {
      const p = await whole(signal);
      if (signal.aborted) return;
      await fn(p, signal);
      own.current = false;
    });

  /** Cuts and turns the photo itself; spots painted over before go along. */
  const reshape = (how: { quad?: Quad; turn?: 90 | 270 }) =>
    run("shape", async (signal) => {
      const from = strokes.length > 0 ? (await engine.call("photo.hd", { uri: photo.uri, double: false, strength: 0, colors: false, scratches: false, strokes, quality: 0.97 }, { signal })).uri : photo.uri;
      const next = await engine.call("photo.cut", { uri: from, ...how, quality: 0.97 }, { signal });
      if (signal.aborted) return;
      setStrokes([]);
      setPhoto(next);
      own.current = true;
    });
  const back = () => {
    if (!own.current) return onBack();
    ask(t("pi.leave"), t("pi.hd.leave.d"), [
      { text: t("pi.leave.stay"), style: "cancel" },
      { text: t("pi.leave.go"), style: "destructive", onPress: onBack },
    ]);
  };
  useBack(back);
  const original = start.whole ?? start.photo;

  return (
    <>
      <Studio<Tab>
        title={t("tool2.photo_hd")}
        subtitle={size}
        busy={view.busy || redrawing}
        onBack={back}
        stage={(b) => (
          <ZoomPaper
            uri={clean?.uri ?? seen?.uri ?? photo.uri}
            aspect={photo.width / photo.height}
            width={b.width}
            height={b.height}
            pad={{ top: 14, bottom: 52, left: 16, right: 16 }}
            resetKey={photo.uri}
            onZoomed={setZoomed}
            accessibilityLabel={t("tool2.photo_hd")}
            overlay={(box, at) => <Compare key={photo.uri} before={seen?.before ?? photo.uri} box={box} view={at} ready={seen !== null} free={!zoomed} words={{ before: t("pi.hd.before"), after: t("pi.hd.after"), label: t("pi.hd.compare") }} />}
          />
        )}
        float={note ? <StagePill text={note} /> : null}
        tabs={[
          { id: "clear", icon: "hd", label: t("pi.hd.tab.clear") },
          { id: "old", icon: "history", label: t("pi.hd.tab.old") },
          { id: "cut", icon: "crop", label: t("pi.cut") },
        ]}
        tab={tab}
        onTab={setTab}
        options={
          tab === "clear" ? (
            <OptionRows>
              {fine ? null : <ValueSlider label={t("pi.hd.strength")} value={sliding ?? strength} min={0} max={2} step={0.25} format={(v) => String(Math.round(v * 50))} onChange={setSliding} onDone={(v) => (setSliding(null), setStrength(v))} />}
              <WordChoice<"same" | "double" | "fine">
                label={t("pi.hd.size")}
                value={fine ? "fine" : doubled ? "double" : "same"}
                onChange={(v) => {
                  setDouble(v !== "same");
                  if (v !== "same") setLikesFine(v === "fine");
                  if (v === "fine" && offer?.state.kind !== "ready") setOffering(true);
                }}
                options={[
                  { value: "same", label: t("pi.hd.size.same") },
                  ...(mayDouble ? [{ value: "double" as const, label: t("pi.hd.size.double") }] : []),
                  ...(mayDouble && offer ? [{ value: "fine" as const, label: offer.state.kind === "loading" ? `${percent(offer.state)}%` : t("pi.hd.size.fine") }] : []),
                ]}
              />
            </OptionRows>
          ) : tab === "old" ? (
            <OptionStrip>
              <ActionTile icon="palette" label={t("pi.hd.colors")} on={colors === "auto" ? Boolean(seen?.faded) : colors} disabled={!seen} onPress={() => setColors(!(colors === "auto" ? seen?.faded : colors))} />
              <ActionTile icon="wand" label={t("pi.hd.scratches")} on={scratches === "auto" ? Boolean(seen?.faded) : scratches} disabled={!seen} onPress={() => setScratches(!(scratches === "auto" ? seen?.faded : scratches))} />
              <ActionTile icon="brush" label={t("pi.hd.brush")} disabled={!seen} onPress={() => setBrush(true)} />
            </OptionStrip>
          ) : (
            <OptionStrip>
              <ActionTile icon="crop" label={t("pi.cut")} disabled={job.running !== null} onPress={() => setCrop(true)} />
              <ActionTile icon="rotateLeft" label={t("pi.hd.left")} disabled={job.running !== null} onPress={() => reshape({ turn: 270 })} />
              <ActionTile icon="rotate" label={t("pi.hd.right")} disabled={job.running !== null} onPress={() => reshape({ turn: 90 })} />
              {photo.uri !== original.uri ? (
                <ActionTile icon="undo" label={t("pi.hd.whole")} disabled={job.running !== null} onPress={() => (setStrokes([]), setPhoto(original))} />
              ) : null}
            </OptionStrip>
          )
        }
        side={[
          { icon: "importFile", label: t("pi.out.doc"), busy: job.running === "doc", disabled: job.running !== null || !seen, onPress: () => finish("doc", (p) => keepAndStay(app, { title, type: "other", pages: [p], source: "photos" })) },
          { icon: "share", label: t("common.share"), busy: job.running === "share", disabled: job.running !== null || !seen, onPress: () => finish("share", (p, signal) => sharePictures(app, title, [p], "jpg", signal)) },
        ]}
        main={{ title: t("pi.out.album.save"), icon: "download", busy: job.running === "album", disabled: job.running !== null || !seen, onPress: () => finish("album", (p) => toAlbum(app, [p.uri], title)) }}
      />
      <CropModal
        photo={crop ? photo : null}
        onClose={() => setCrop(false)}
        onDone={(quad) => {
          setCrop(false);
          reshape({ quad });
        }}
      />
      <BrushEditor
        visible={brush}
        image={seen}
        strokes={strokes}
        rotation={0}
        title={t("pi.hd.brush")}
        hint={t("pi.hd.paint")}
        clearLabel={t("pi.hd.unpaint")}
        restore={false}
        render={(next) => engine.call("photo.hd", { uri: photo.uri, ...settings, strokes: next, maxSide: VIEW })}
        t={t}
        onClose={() => setBrush(false)}
        onDone={(next) => {
          setBrush(false);
          if (next.length > strokes.length) own.current = true;
          setStrokes(next);
        }}
      />
      <OfferSheet offer={offer} icon="hd" why="pi.model.clear.why" visible={offering} onClose={() => setOffering(false)} />
      <BusyOverlay visible={job.running !== null && job.running !== "shape"} art="photo_hd" title={t("pi.hd.working")} value={redrawing ? share : null} cancelLabel={t("common.cancel")} onCancel={job.stop} />
    </>
  );
}
