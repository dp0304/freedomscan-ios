/**
 * ID photos (證件照): pick the size, take or choose a photo, and get the file for online forms or a
 * sheet to print and cut. Background, position and head size can be changed; the face never is.
 * `?photo=<file uri>` starts with that picture.
 */
import type { IdPhotoSpec } from "@freedomscan/schema";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Ellipse, Path } from "react-native-svg";
import { headFromFace, SURE, type HeadLines } from "../../src/lib/pictures/head.ts";
import { headMm, headRange, movedFrame, moveTo, officialLines, photoNotes, photoPixels, startFrame, STILL, type Move, type PhotoNoteId } from "../../src/lib/pictures/id-photo.ts";
import { pageLang } from "../../src/lib/pictures/lang.ts";
import { engine } from "../../src/native/engine/index.ts";
import { keepAndStay, printPictures, sharePictures, toAlbum, type OutPicture } from "../../src/native/picture-out.ts";
import { pickImages } from "../../src/native/platform.ts";
import { PORTRAIT_PACK } from "../../src/native/vision-models.ts";
import { vision } from "../../src/native/vision.ts";
import { useApp } from "../../src/state/app.tsx";
import { usePref } from "../../src/state/prefs.ts";
import { PortraitGuide } from "../../src/ui/camera/overlays.tsx";
import { SHEET_COLUMN, useColumn } from "../../src/ui/column.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Canvas, Surface } from "../../src/ui/ground.tsx";
import { Icon, type IconName } from "../../src/ui/icons.tsx";
import { Button, IconButton, MenuList, Segmented, Sheet, Txt } from "../../src/ui/kit.tsx";
import { goBack, NavBar } from "../../src/ui/nav-bar.tsx";
import { takeIn, type AddedPicture } from "../../src/ui/pictures/add-pictures.tsx";
import { FrameCard } from "../../src/ui/pictures/frame-card.tsx";
import { OfferSheet, OfferTile, useOffer } from "../../src/ui/pictures/model-offer.tsx";
import { PhotoSizes, usePhotoSpec, useSpecWords } from "../../src/ui/pictures/photo-sizes.tsx";
import { SheetPager } from "../../src/ui/pictures/sheet-pager.tsx";
import { OptionRows, OptionStrip, OptionTile, StagePill, Studio, ValueSlider, WordChoice } from "../../src/ui/pictures/studio.tsx";
import { ToolCamera } from "../../src/ui/pictures/tool-camera.tsx";
import { useJob, useRender } from "../../src/ui/pictures/use-render.ts";
import { Press } from "../../src/ui/press.tsx";
import { alpha, LIGHT_THEME, radius, useTheme } from "../../src/ui/theme.ts";
import { useBack } from "../../src/ui/use-back.ts";

type Ground = IdPhotoSpec["backgrounds"][number];
/** The shades the checks in @freedomscan/imaging expect. */
const GROUNDS: Record<Ground, [number, number, number]> = { white: [255, 255, 255], off_white: [245, 245, 240], light_gray: [220, 220, 220], light: [240, 240, 240], blue: [67, 142, 219], red: [210, 40, 40] };
const css = ([r, g, b]: readonly [number, number, number]) => `rgb(${r},${g},${b})`;
const isGround = (v: unknown): v is Ground | "own" => v === "own" || (typeof v === "string" && v in GROUNDS);

export default function IdPhoto() {
  const { photo: given } = useLocalSearchParams<{ photo?: string }>();
  const { t } = useApp();
  const { c, fx } = useTheme();
  const insets = useSafeAreaInsets();
  const { window } = useColumn();
  const sizes = usePhotoSpec();
  const words = useSpecWords();
  const [photo, setPhoto] = useState<AddedPicture | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(Boolean(given));

  const bring = async (uri: string) => {
    setBusy(true);
    try {
      const [p] = await takeIn([{ uri }]);
      if (p) setPhoto(await personOf(p));
      setCamera(false);
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (given) void bring(given);
  }, [given]);
  const album = async () => {
    try {
      const [p] = await pickImages(false);
      if (p) await bring(p.uri);
    } catch (e) {
      toastError(t, e);
    }
  };
  const back = camera ? () => setCamera(false) : photo && !given ? () => setPhoto(null) : null;
  useBack(back);

  if (camera)
    return (
      <ToolCamera
        title={words.full(sizes.spec)}
        name="idphoto.cam"
        facing="front"
        art="id_photo"
        timer
        hint={t("pi.idp.cam.hint")}
        overlay={(b) => <PortraitGuide width={b.width} height={b.height} />}
        left={{ icon: "photos", label: t("pi.out.album"), onPress: () => void album(), busy }}
        onShot={(p) => bring(p.uri)}
        onBack={() => setCamera(false)}
      />
    );
  if (photo) return <Editor key={photo.uri} photo={photo} sizes={sizes} onBack={back ?? goBack} onCamera={() => setCamera(true)} onAlbum={() => void album()} />;
  const barH = 50 + 8 + 8 + Math.max(insets.bottom, 10);
  return (
    <Canvas>
      <Stack.Screen options={{ headerShown: false }} />
      <NavBar title={t("tool2.id_photo")} subtitle={t("pi.idp.which")} />
      <PhotoSizes value={sizes.spec.id} all={sizes.all} own={sizes.own} onPick={sizes.setSpec} onOwn={sizes.setOwn} bottom={barH} />
      <Surface style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: barH + 4, paddingTop: 10, paddingHorizontal: Math.max(16, (window - SHEET_COLUMN) / 2), flexDirection: "row", alignItems: "flex-start", gap: 8, backgroundColor: c.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, boxShadow: fx.rise }}>
        <Press accessibilityRole="button" accessibilityLabel={t("pi.add.photos")} disabled={busy} onPress={() => void album()} style={{ width: 64, height: 50, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: c.bgSecondary, overflow: "hidden" }}>
          <Icon name="photos" size={22} color={c.text} />
          <Txt v="caption" lines={1} color={c.textSecondary} style={{ fontSize: 10, lineHeight: 13, letterSpacing: 0 }}>
            {t("pi.out.album")}
          </Txt>
        </Press>
        <Button kind="hero" icon="camera" title={t("pi.idp.take")} loading={busy} onPress={() => setCamera(true)} style={{ flex: 1 }} />
      </Surface>
    </Canvas>
  );
}

/** Somebody small in a large picture: only the part that a photo can need, so that the hair gets all the pixels. */
async function personOf(p: AddedPicture): Promise<AddedPicture> {
  const area = (await vision().face?.(p.uri).catch(() => null))?.area;
  if (!area) return p;
  const [x0, y0, x1, y1] = [area.x, area.y, area.x + area.width - 1, area.y + area.height - 1];
  return engine.call("photo.cut", { uri: p.uri, quad: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], quality: 0.96 });
}

type Paper = "4x6" | "5x7" | "3.5x5" | "a4" | "letter";
const PAPERS: readonly Paper[] = ["4x6", "5x7", "3.5x5", "a4", "letter"];
type Tab = "ground" | "place" | "checks";

function Editor({ photo, sizes, onBack, onCamera, onAlbum }: { photo: AddedPicture; sizes: ReturnType<typeof usePhotoSpec>; onBack: () => void; onCamera: () => void; onAlbum: () => void }) {
  const app = useApp();
  const { t, locale } = app;
  const { c } = useTheme();
  const words = useSpecWords();
  const { spec } = sizes;
  const job = useJob();
  const [mode, setMode] = useState<"single" | "sheet">("single");
  const [tab, setTab] = useState<Tab>("ground");
  const [picking, setPicking] = useState(false);
  const [again, setAgain] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = usePref<Ground | "own">("idphoto.ground", "white", isGround);
  const [chosen, setChosen] = useState<Ground | "own" | null>(null);
  const [paper, setPaper] = usePref<Paper>("idphoto.paper", "4x6", (v): v is Paper => PAPERS.includes(v as Paper));
  const [marks, setMarks] = usePref<"corners" | "lines" | "none">("idphoto.marks", "corners", (v): v is "corners" | "lines" | "none" => v === "corners" || v === "lines" || v === "none");

  // With networks for it the face is found at once and the hair is cut out finely after a while; without,
  // or when one fails, the person is told from the wall by colour and the head from the outline.
  const offer = useOffer(PORTRAIT_PACK);
  const [offering, setOffering] = useState(false);
  const mayFetch = offer !== null && offer.state.kind !== "ready";
  // Points: null = there is no face, undefined = nobody could look.
  const face = useRender(async (signal) => ({ points: await vision().face?.(photo.uri, signal).catch(() => undefined) }), [photo.uri], 0).value;
  const hair = useRender(async (signal) => ({ matte: await vision().matte?.(photo.uri, signal).catch(() => null) }), [photo.uri, mayFetch], 0);
  const matte = hair.value?.matte;
  /** For another background the person comes from the picture that kept nothing of the old one. */
  const source = matte ? { uri: matte.person ?? photo.uri, maskUri: matte.uri } : { uri: photo.uri };
  const cut = useRender(hair.value ? (signal) => engine.call("idphoto.cut", { ...source, maxSide: 1400 }, { signal }) : null, [photo.uri, hair.value], 0);
  const person = cut.value;
  const points = face?.points;
  const { head, level } = useMemo(
    (): { head: HeadLines | null; level: number } => (points ? headFromFace(points, person?.head ?? null, photo.width / photo.height) : { head: person?.head ?? null, level: 0 }),
    [person, points],
  );
  // Long hair hides the neck: then the chin is a guess, and nothing is said about it that nobody measured.
  const guess = head !== null && head.sure < SURE;
  // An uneven wall cannot be taken away cleanly: there the photo keeps it until the person decides.
  const clean = person !== null && person.even >= 0.5 && head !== null;
  const allowed = spec.backgrounds;
  const ground: Ground | "own" = chosen ?? (person === null || !clean ? "own" : saved !== "own" && allowed.includes(saved) ? saved : (allowed[0] ?? "white"));
  const choices: (Ground | "own")[] = [...allowed, ...(Object.keys(GROUNDS) as Ground[]).filter((g) => !allowed.includes(g) && (g === "white" || g === "blue" || g === "red")), "own"];

  const px = photoPixels(spec);
  const shape = spec.widthMm / spec.heightMm;
  const size = { width: photo.width, height: photo.height };
  const from = useMemo(() => startFrame(size, head, spec), [photo.uri, head, spec]);
  const [move, setMove] = useState<Move>(STILL);
  const [tilt, setTilt] = useState(0);
  /** The size for which the frame was moved by hand: that stays when the outline gets finer. */
  const byHand = useRef<IdPhotoSpec | null>(null);
  useEffect(() => {
    if (byHand.current === spec) return;
    byHand.current = null;
    setMove(STILL);
    setTilt(level);
  }, [from]);
  const place = (m: Move, turn = tilt) => {
    byHand.current = spec;
    setMove(m);
    setTilt(turn);
  };
  const frame = movedFrame(from, move, tilt, shape);
  const lines = officialLines(spec);
  const moved = Math.abs(move.dx) + Math.abs(move.dy) > 0.004 || Math.abs(move.scale - 1) > 0.004 || tilt !== level;

  const file = useRender(
    person && !touched
      ? (signal) =>
          engine.call(
            "idphoto.make",
            { ...source, ...(ground === "own" ? { uri: photo.uri } : {}), background: ground === "own" ? null : GROUNDS[ground], frame, tilt, width: px.width, height: px.height, dpi: px.dpi, ...(spec.minFileBytes ? { minBytes: spec.minFileBytes } : {}), ...(spec.maxFileBytes ? { maxBytes: spec.maxFileBytes } : {}), spec, head },
            { signal },
          )
      : null,
    [photo.uri, person, ground, frame.x, frame.y, frame.w, tilt, spec, head, touched],
    350,
  );
  const sheet = useRender(
    mode === "sheet" && file.value && !file.busy
      ? (signal) => engine.call("compose.idSheet", { photos: [file.value!.uri], size: { widthMm: spec.widthMm, heightMm: spec.heightMm }, options: { paper, cutMarks: marks, lang: pageLang(locale) } }, { signal })
      : null,
    [mode, file.value?.uri, file.busy, paper, marks, spec],
    30,
  );

  // What an office would send back.
  const known = person !== null || Boolean(points);
  const problems = known ? photoNotes(size, head, frame, spec) : [];
  const off = new Set(problems);
  const said = new Map((file.value?.notes ?? []).map((n) => [n.id, n.status]));
  const checks = ((): Check[] => {
    if (!person) return [];
    const r = headRange(spec);
    const mm = head ? headMm(head, frame, spec) : 0;
    const f = (v: number) => String(Math.round(v * 10) / 10);
    const list: Check[] = [];
    if (points?.others) list.push({ ok: false, icon: "family", title: t("pi.idp.k.others"), detail: t("pi.idp.k.others.d") });
    if (points === null) list.push({ ok: false, icon: "idPhoto", title: t("pi.idp.k.noFace"), detail: t("pi.idp.k.noFace.d") });
    else if (guess) list.push({ ok: moved ? null : false, icon: "idPhoto", title: t("pi.idp.k.look"), detail: t("pi.idp.k.look.d") });
    else if (head) {
      const fits = !off.has("headSmall") && !off.has("headLarge");
      list.push({ ok: fits, icon: "idPhoto", title: t(fits ? "pi.idp.k.head" : off.has("headSmall") ? "pi.idp.k.headSmall" : "pi.idp.k.headLarge"), detail: t("pi.idp.k.head.d", { now: f(mm), from: f(r.min * spec.heightMm), to: f(r.max * spec.heightMm) }) });
      list.push({ ok: !off.has("offCentre"), icon: "alignCenter", title: t(off.has("offCentre") ? "pi.idp.k.side" : "pi.idp.k.centre") });
      if (lines.eyes) list.push({ ok: !off.has("eyesHigh") && !off.has("eyesLow"), icon: "eye", title: t(off.has("eyesHigh") ? "pi.idp.k.eyesHigh" : off.has("eyesLow") ? "pi.idp.k.eyesLow" : "pi.idp.k.eyes") });
    } else list.push({ ok: false, icon: "idPhoto", title: t("pi.idp.k.noHead"), detail: t("pi.idp.k.noHead.d") });
    if (off.has("missing") && (ground === "own" || frame.y + frame.h > 1.004)) list.push({ ok: false, icon: "fullFrame", title: t("pi.idp.k.missing"), detail: t("pi.idp.k.missing.d") });
    if (off.has("coarse")) list.push({ ok: false, icon: "hd", title: t("pi.idp.k.coarse"), detail: t("pi.idp.k.coarse.d") });
    if (ground !== "own" && !clean) list.push({ ok: false, icon: "eraser", title: t("pi.idp.k.edge"), detail: t(mayFetch ? "pi.idp.k.edge.get" : "pi.idp.k.edge.d") });
    if (ground !== "own" && !allowed.includes(ground)) list.push({ ok: false, icon: "palette", title: t("pi.idp.k.colour"), detail: allowed.map((g) => t(`pi.idp.g.${g}`)).join(t("pi.or")) });
    // A ground that was put in cleanly is even and has no shadow: dark hair beside the face is no reason to say so.
    if (ground !== "own" && clean) list.push({ ok: true, icon: "palette", title: t("pi.idp.k.wallOk") });
    else if (said.get("shadow") === "warn") list.push({ ok: false, icon: "contrast", title: t("pi.idp.k.shadow"), detail: t("pi.idp.k.shadow.d") });
    else if (said.get("background_uniform") === "warn" && (ground === "own" || allowed.includes(ground))) list.push({ ok: false, icon: "palette", title: t("pi.idp.k.wall"), detail: t("pi.idp.k.wall.d") });
    else if (said.has("background_uniform")) list.push({ ok: true, icon: "palette", title: t("pi.idp.k.wallOk") });
    if (file.value?.tooLarge) list.push({ ok: false, icon: "storage", title: t("pi.idp.k.big") });
    if (!spec.glassesAllowed) list.push({ ok: null, icon: "eye", title: t("pi.idp.k.glasses"), detail: t("pi.idp.k.glasses.d") });
    return list.sort((a, b) => rank(a.ok) - rank(b.ok));
  })();
  const first = checks.find((k) => k.ok === false);
  const fixable = !guess && head !== null && problems.some((p) => FIXABLE.has(p));
  const fit = () => {
    byHand.current = null;
    setTilt(level);
    setMove(STILL);
  };

  const title = t("pi.idp.file", { name: words.full(spec) });
  const f = file.value;
  const result: OutPicture[] | null = !f || file.busy || touched ? null : mode === "single" ? [{ uri: f.uri, width: f.width, height: f.height, widthMm: spec.widthMm, heightMm: spec.heightMm, dpi: px.dpi }] : sheet.busy || !sheet.value ? null : [sheet.value];
  const latest = useRef(result);
  latest.current = result;
  /** Pressed while the last change is still being worked in: waits for it. */
  const act = (name: string, fn: (pages: OutPicture[], signal: AbortSignal) => Promise<unknown>) => () =>
    void job.run(name, async (signal) => {
      try {
        while (!latest.current && !signal.aborted) await new Promise((r) => setTimeout(r, 50));
        if (latest.current) await fn(latest.current, signal);
      } catch (e) {
        if (!signal.aborted) toastError(t, e, title);
      }
    });
  const closed = job.running !== null || Boolean(cut.error);
  const error = cut.error ?? file.error;
  useEffect(() => {
    if (error) toastError(t, error);
  }, [error]);

  const kb = file.value ? Math.max(1, Math.round(file.value.bytes / 1024)) : null;
  return (
    <>
      <Studio<Tab>
        title={words.full(spec)}
        subtitle={mode === "sheet" ? `${words.size(spec)} · ${t(`pi.idp.paper.${paper}`)}` : `${words.size(spec)}${spec.id === "own" && spec.pixels ? "" : ` · ${px.width} × ${px.height} px`}${kb ? ` · ${kb} KB` : ""}`}
        onTitle={() => setPicking(true)}
        titleHint={t("pi.idp.which")}
        busy={file.busy || cut.busy || hair.busy}
        onBack={onBack}
        actions={<IconButton icon="retake" label={t("pi.idp.again")} onPress={() => setAgain(true)} />}
        stage={(box) => {
          const top = 56;
          if (mode === "sheet")
            return (
              <>
                <Which value={mode} onChange={setMode} />
                <View style={{ position: "absolute", top, left: 0, right: 0, bottom: 0 }}>
                  <SheetPager pages={sheet.value ? [sheet.value] : []} at={0} onAt={() => undefined} width={box.width} height={box.height - top} />
                </View>
              </>
            );
          const h = Math.min(box.height - top - 64, (box.width - 116) / shape);
          const w = h * shape;
          return (
            <>
              <Which value={mode} onChange={setMode} />
              <View style={{ position: "absolute", top, left: 0, right: 0, bottom: 52, alignItems: "center", justifyContent: "center" }}>
                <FrameCard
                  key={`${spec.id}${spec.widthMm}${spec.heightMm}${head ? "h" : ""}`}
                  picture={{ uri: ground === "own" ? photo.uri : (person?.uri ?? photo.uri), width: photo.width, height: photo.height }}
                  from={from}
                  move={move}
                  tilt={tilt}
                  width={w}
                  height={h}
                  background={ground === "own" ? css(person?.wall ?? [255, 255, 255]) : css(GROUNDS[ground])}
                  lines={known ? lines : null}
                  words={{ crown: t("pi.idp.crown"), chin: t("pi.idp.chin"), eyes: t("pi.idp.eyes") }}
                  good={head !== null && !guess && !off.has("headSmall") && !off.has("headLarge")}
                  onMove={place}
                  onTouch={setTouched}
                  label={t("pi.idp.photo", { name: words.full(spec) })}
                />
              </View>
            </>
          );
        }}
        float={
          mode !== "single" ? null : hair.busy || cut.busy ? (
            <StagePill text={t("pi.idp.cutting")} />
          ) : !person ? null : first ? (
            <StagePill icon="warning" text={fixable && moved ? `${first.title} · ${t("pi.idp.fit")}` : first.title} onPress={fixable && moved ? fit : () => setTab("checks")} />
          ) : !moved ? (
            <StagePill text={t("pi.idp.drag")} />
          ) : null
        }
        tabs={
          mode === "single"
            ? [
                { id: "ground", icon: "palette", label: t("pi.back") },
                { id: "place", icon: "idPhoto", label: t("pi.idp.place"), dot: moved },
                { id: "checks", icon: "checkCircle", label: t("pi.idp.checks"), dot: first !== undefined },
              ]
            : undefined
        }
        tab={tab}
        onTab={setTab}
        options={
          mode === "sheet" ? (
            <OptionRows>
              <WordChoice label={t("pi.size")} options={PAPERS.map((p) => ({ value: p, label: t(`pi.idp.paper.${p}`) }))} value={paper} onChange={setPaper} />
              <WordChoice label={t("pi.idp.marks")} options={(["corners", "lines", "none"] as const).map((m) => ({ value: m, label: t(`pi.idp.marks.${m}`) }))} value={marks} onChange={setMarks} />
            </OptionRows>
          ) : tab === "ground" ? (
            <OptionStrip>
              <OfferTile offer={offer} onPress={() => setOffering(true)} />
              {choices.map((g) => (
                <OptionTile key={g} label={t(`pi.idp.g.${g}`)} on={g === ground} width={60} height={62} onPress={() => (setChosen(g), g !== "own" && allowed.includes(g) && setSaved(g))}>
                  {g === "own" ? <Icon name="photo" size={24} color={c.textSecondary} /> : <Bust ground={css(GROUNDS[g])} dark={g === "blue" || g === "red"} />}
                </OptionTile>
              ))}
            </OptionStrip>
          ) : tab === "place" ? (
            <OptionRows>
              <ValueSlider label={t("pi.idp.big")} value={Math.log2(move.scale)} min={-0.8} max={0.8} step={0.01} onChange={(v) => place({ ...moveTo(from, { ...frame, ...around(frame, 2 ** v / move.scale) }, tilt, shape) })} marks={["−", "+"]} />
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <ValueSlider label={t("pi.idp.tilt")} value={tilt} min={-12} max={12} step={0.5} format={(v) => `${v > 0 ? "+" : ""}${v}°`} onChange={(v) => place(move, v)} />
                </View>
                <IconButton icon="reset" label={t("pi.idp.fit")} disabled={!moved} onPress={fit} style={{ marginRight: 10 }} />
              </View>
            </OptionRows>
          ) : (
            <Checks list={checks} />
          )
        }
        side={[
          ...(mode === "sheet" ? [{ icon: "print" as const, label: t("common.print"), busy: job.running === "print", disabled: closed, onPress: act("print", (p, s) => printPictures(app, title, p, s)) }] : []),
          { icon: "share" as const, label: t("common.share"), busy: job.running === "share", disabled: closed, onPress: act("share", (p, s) => sharePictures(app, title, p, "jpg", s)) },
          { icon: "importFile" as const, label: t("pi.out.doc"), busy: job.running === "doc", disabled: closed, onPress: act("doc", (p) => keepAndStay(app, { title, type: "id_photo", folderKey: "id_photos", pages: p, source: photo.from ? "import" : "photos", sensitive: true })) },
        ]}
        main={{ title: t("pi.out.album.save"), icon: "download", busy: job.running === "album", disabled: closed, onPress: act("album", (p) => toAlbum(app, p.map((x) => x.uri), title)) }}
      />
      <Sheet visible={again} onClose={() => setAgain(false)} title={t("pi.idp.again")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "camera", label: t("pi.add.camera"), onPress: () => (setAgain(false), setTimeout(onCamera, 330)) },
            { icon: "photos", label: t("pi.add.photos"), onPress: () => (setAgain(false), setTimeout(onAlbum, 330)) },
          ]}
        />
      </Sheet>
      <OfferSheet offer={offer} icon="user" why="pi.model.portrait.why" visible={offering} onClose={() => setOffering(false)} />
      <SizesModal visible={picking} sizes={sizes} onClose={() => setPicking(false)} />
    </>
  );
}

/** Another size for the same photo: the picture stays, the frame starts anew. */
function SizesModal({ visible, sizes, onClose }: { visible: boolean; sizes: ReturnType<typeof usePhotoSpec>; onClose: () => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Canvas>
        <NavBar title={t("pi.idp.which")} icon="close" onBack={onClose} />
        <PhotoSizes value={sizes.spec.id} all={sizes.all} own={sizes.own} onPick={(s) => (sizes.setSpec(s), onClose())} onOwn={(o) => (sizes.setOwn(o), onClose())} bottom={insets.bottom} />
      </Canvas>
    </Modal>
  );
}

/** The same middle, `k` times larger in the picture. */
const around = (f: { x: number; y: number; w: number; h: number }, k: number) => ({ x: f.x + (f.w - f.w / k) / 2, y: f.y + (f.h - f.h / k) / 2, w: f.w / k, h: f.h / k });

interface Check {
  /** Null: something to know, that nobody can see from here. */
  ok: boolean | null;
  icon: IconName;
  title: string;
  detail?: string;
}
const rank = (ok: boolean | null) => (ok === false ? 0 : ok === null ? 1 : 2);
const FIXABLE = new Set<PhotoNoteId>(["headSmall", "headLarge", "eyesHigh", "eyesLow", "offCentre"]);

function Checks({ list }: { list: readonly Check[] }) {
  const { c } = useTheme();
  const { t } = useApp();
  const { side } = useColumn();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 + side, alignItems: "center" }}>
      {list.map((k) => (
        <Surface on={k.ok === false ? "surface" : undefined} key={k.title} accessible accessibilityLabel={[k.title, k.detail, k.ok === false ? t("idPhoto.attention") : k.ok ? t("idPhoto.pass") : ""].filter(Boolean).join(", ")} style={{ width: k.detail ? 176 : 124, height: 84, borderRadius: radius.md, padding: 12, justifyContent: "space-between", backgroundColor: k.ok === false ? c.warningBg : c.bgSecondary }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name={k.ok === false ? "warning" : k.ok ? "checkCircle" : k.icon} size={18} color={k.ok === false ? c.warning : k.ok ? c.success : c.textSecondary} />
            <Txt v="subhead" lines={2} weight="600" style={{ flex: 1, fontSize: 13.5, lineHeight: 18 }}>
              {k.title}
            </Txt>
          </View>
          {k.detail ? (
            <Txt v="caption" lines={2} color={c.textSecondary} style={{ letterSpacing: 0 }}>
              {k.detail}
            </Txt>
          ) : null}
        </Surface>
      ))}
    </ScrollView>
  );
}

/** Head and shoulders on the colour. */
function Bust({ ground, dark }: { ground: string; dark: boolean }) {
  const { c } = useTheme();
  const ink = dark ? "rgba(255,255,255,0.92)" : alpha(LIGHT_THEME.c.textSecondary, 0.6);
  return (
    <View style={{ width: 60, height: 62, backgroundColor: ground, borderWidth: dark ? 0 : 1, borderColor: c.border, borderRadius: radius.md - 2 }}>
      <Svg width={60} height={62}>
        <Ellipse cx={30} cy={26} rx={10.5} ry={13} fill={ink} />
        <Path d="M8 62C9 49 18 45.5 30 45.5S51 49 52 62Z" fill={ink} />
      </Svg>
    </View>
  );
}

function Which({ value, onChange }: { value: "single" | "sheet"; onChange: (v: "single" | "sheet") => void }) {
  const { t } = useApp();
  return (
    <View style={{ position: "absolute", top: 6, left: 0, right: 0, alignItems: "center", zIndex: 2 }}>
      <Segmented
        options={[
          { value: "single", label: t("pi.idp.single") },
          { value: "sheet", label: t("pi.idp.sheet") },
        ]}
        value={value}
        onChange={onChange}
        style={{ width: 264 }}
      />
    </View>
  );
}
