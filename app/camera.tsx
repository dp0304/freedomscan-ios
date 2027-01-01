/**
 * The camera. The page is outlined live and taken by itself when it lies still. Pictures are worked
 * on in the background, so the next page can follow at once.
 *
 * Parameters: `mode`, `preset` (slides, pad), `then` (tool that opens with the finished document),
 * `folder`, `doc` + `at` (the pages go into this document), `retake` (page to take again),
 * `from=review` (more pages for the running scan), `purpose` (a tool screen wants the pages itself).
 */
import type { CaptureMode } from "@freedomscan/schema";
import * as Haptics from "expo-haptics";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DIAL, dialFor, dialStop, FLASH_SETTINGS, guideAspect, liveSetup, mayFire, modeSpec, PRESETS, stillTip, wayTo, type DialId, type FlashSetting, type Way } from "../src/lib/camera.ts";
import { isCaptureMode } from "../src/lib/home.ts";
import { shortId } from "../src/lib/ids.ts";
import { isLook, lookLabel, LOOKS } from "../src/lib/looks.ts";
import type { LiveOutline } from "../src/lib/pipeline/capture-core.ts";
import { sessionStore, type SessionPage, type SessionPurpose } from "../src/lib/session.ts";
import type { CameraPrefs } from "../src/lib/settings.ts";
import { isoDateTimeLocal } from "../src/lib/time.ts";
import { tool, TOOL_IDS, type ToolId } from "../src/lib/tools.ts";
import { capturePhoto, forgetAllPages, forgetPage } from "../src/native/capture.ts";
import { openSystemSettings, pickImages } from "../src/native/platform.ts";
import { liveScan, ScanCamera, type CameraErrorCode, type CameraReadyEvent, type QuadEvent, type ScanCameraRef, type ScanHint } from "../src/native/scan-camera.tsx";
import { useApp, useSession } from "../src/state/app.tsx";
import { useCameraAccess } from "../src/state/camera-access.ts";
import { AllTools } from "../src/ui/all-tools.tsx";
import { ArtIcon } from "../src/ui/art.tsx";
import { Dial, DIAL_H } from "../src/ui/camera/dial.tsx";
import { CameraOptions } from "../src/ui/camera/options-sheet.tsx";
import { FrameGuide, GridLines, PortraitGuide } from "../src/ui/camera/overlays.tsx";
import { Shots, SHOTS_H } from "../src/ui/camera/shots.tsx";
import { Shutter } from "../src/ui/camera/shutter.tsx";
import { useSpokenTips } from "../src/ui/camera/voice.ts";
import { askToLeave, endScan } from "../src/ui/capture/unfinished.ts";
import { BUTTON_COLUMN, useBeside } from "../src/ui/column.tsx";
import { DARK_BAR_H, DarkChip, DarkPill, DarkScreen, darkSurface, DarkSwitch, dimText } from "../src/ui/dark.tsx";
import { toastError } from "../src/ui/errors.ts";
import { Surface } from "../src/ui/ground.tsx";
import { Icon, type IconName } from "../src/ui/icons.tsx";
import { BAR_LABEL, Button, IconButton, Sheet, Txt } from "../src/ui/kit.tsx";
import { goBack } from "../src/ui/nav-bar.tsx";
import { Press } from "../src/ui/press.tsx";
import { sheets } from "../src/ui/sheet-store.ts";
import { camera as cameraColors, DARK_THEME, onCamera } from "../src/ui/theme.ts";
import { toast } from "../src/ui/toast.tsx";
import { useBack } from "../src/ui/use-back.ts";

interface Shot {
  uri: string;
  live: LiveOutline | null;
}
type Tip = { text: string; icon?: IconName; tone?: "info" | "success" | "warning"; action?: string; onPress?: () => void };

/** The controls beside the picture, in a window that lies down. */
const BESIDE_W = 320;
const FLASH_ICON: Record<FlashSetting, IconName> = { off: "flashOff", auto: "flashAuto", on: "flashOn", torch: "idea" };
const WAY_ICON: Record<Way, IconName> = { go_left: "moveLeft", go_right: "moveRight", go_up: "moveUp", go_down: "moveDown" };
const isTool = (id: string | undefined): id is ToolId => id !== undefined && (TOOL_IDS as string[]).includes(id);

/** A value that changes many times a second, shown only once it stays for a moment. */
function useSettled<T>(first: T, ms: number): [T, (v: T, now?: boolean) => void] {
  const [shown, setShown] = useState(first);
  const next = useRef<{ v: T; id: ReturnType<typeof setTimeout> } | null>(null);
  const now = useRef(first);
  const push = (v: T, atOnce = false) => {
    if (next.current && (next.current.v !== v || atOnce)) {
      clearTimeout(next.current.id);
      next.current = null;
    }
    if (v === now.current || next.current) return;
    const set = () => {
      next.current = null;
      now.current = v;
      setShown(v);
    };
    if (atOnce) set();
    else next.current = { v, id: setTimeout(set, ms) };
  };
  useEffect(() => () => void (next.current && clearTimeout(next.current.id)), []);
  return [shown, push];
}

export default function CameraScreen() {
  const params = useLocalSearchParams<{ mode?: string; preset?: string; then?: string; folder?: string; doc?: string; at?: string; retake?: string; from?: string; purpose?: string }>();
  const app = useApp();
  const { t, i18n, settings, update, useProfile } = app;
  const prefs = settings.camera;
  const insets = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const beside = useBeside();
  // Behind the lock nothing is looked at, said or taken.
  const focused = useIsFocused() && !app.locked;
  const session = useSession();
  const [access, askAccess] = useCameraAccess();

  const purpose = (params.purpose as SessionPurpose | undefined) ?? "library";
  const retake = params.retake || null;
  /** The review lies below and gets the pages. */
  const forReview = params.from === "review" || retake !== null;
  const firstPreset = params.preset === "slides" || params.preset === "pad" ? params.preset : null;
  const requested: CaptureMode = firstPreset ? PRESETS[firstPreset].mode : isCaptureMode(params.mode) ? params.mode : useProfile.cameraDefaultMode;

  const [dial, setDial] = useState<DialId>(() => dialFor(requested, params.then ?? null).id);
  const [preset, setPreset] = useState<"slides" | "pad" | null>(firstPreset);
  const [row, setRow] = useState<null | "flash" | "look">(null);
  const [sheet, setSheet] = useState<null | "options" | "tools">(null);
  const [ready, setReady] = useState<CameraReadyEvent | null>(null);
  const [error, setError] = useState<CameraErrorCode | null>(null);
  const [hint, pushHint] = useSettled<ScanHint | Way | null>(null, 320);
  const [seen, pushSeen] = useSettled(false, 160);
  /** All is well and still nothing is counted down: the finder knows this page and waits for another one. */
  const [idle, pushIdle] = useSettled(false, 400);
  const [zoom, setZoom] = useState(0);
  const [ratio, setRatio] = useState(1);
  const [shooting, setShooting] = useState(false);
  /** The page in view is in the scan already: the finder waits for another one. */
  const [taken, setTaken] = useState(false);
  /** Its picture could not be taken: now it needs the button. */
  const [missed, setMissed] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const camera = useRef<ScanCameraRef>(null);
  const busy = useRef(false);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (forReview && sessionStore.get()) return;
    forgetAllPages();
    sessionStore.start({
      id: shortId(),
      mode: requested,
      purpose,
      source: "camera",
      startedAt: isoDateTimeLocal(new Date()),
      then: isTool(params.then) ? params.then : (dialFor(requested, params.then ?? null).then ?? null),
      folder: params.folder || null,
      addTo: params.doc ? { docId: params.doc, at: Number(params.at ?? 0) || 0 } : null,
    });
  }, []);

  const stop = dialStop(dial);
  const mode: CaptureMode = session?.mode ?? requested;
  const spec = modeSpec(mode);
  const pages = session?.pages ?? [];
  const captures = new Set(pages.map((p) => p.captureId)).size + waiting;
  const setup = stop.screen ? { detect: "none" as const, guide: null, auto: false } : liveSetup(mode);
  const finds = liveScan && setup.detect !== "none";
  const sides = retake || stop.screen ? null : spec.sides;
  const several = !retake && !stop.screen && (sides !== null || prefs.multi);
  const auto = finds && setup.auto && prefs.auto;
  const then = isTool(session?.then ?? undefined) ? (session!.then as ToolId) : null;
  /** A tool that has no stop of its own on the dial. */
  const extra = then !== null && stop.then !== then;
  const working = pages.length > 0 || waiting > 0;

  const setPrefs = (patch: Partial<CameraPrefs>) => update((s) => ({ ...s, camera: { ...s.camera, ...patch } }));
  const flip = (key: "auto" | "hd", label: string) => {
    const on = !prefs[key];
    setPrefs({ [key]: on });
    toast(t(on ? "ca.is.on" : "ca.is.off", { what: label }));
  };

  // Pictures -----------------------------------------------------------------------------------

  /** Pictures are made into pages one after the other, whatever the user does meanwhile. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const work = (shots: Shot[], keep: (pages: SessionPage[]) => void): Promise<SessionPage[]> => {
    const id = sessionStore.get()?.id;
    setWaiting((n) => n + shots.length);
    const run = async () => {
      const made: SessionPage[] = [];
      for (const shot of shots) {
        try {
          const s = sessionStore.get();
          if (s && s.id === id) {
            const look = isLook(prefs.look) ? prefs.look : preset ? PRESETS[preset].look : null;
            const next = await capturePhoto({ uri: shot.uri, live: shot.live, filter: look }, s.mode, s.options);
            // Thrown away meanwhile: nothing to add to.
            if (sessionStore.get()?.id === id) {
              keep(next);
              made.push(...next);
            }
          }
        } catch (e) {
          toastError(t, e);
        } finally {
          setWaiting((n) => n - 1);
        }
      }
      return made;
    };
    const job = queue.current.then(run);
    queue.current = job;
    return job;
  };
  const addAll = (made: SessionPage[]) =>
    made.forEach((p) => {
      sessionStore.addPage(p);
      lastShot.current = p.captureId;
    });
  // The camera does not take the page again that it took last, also not after a look at the scan. When
  // that page was deleted there, taking it again is what is wanted: a new camera knows nothing of it.
  const lastShot = useRef<string | null>(null);
  const [cameraNo, setCameraNo] = useState(0);
  useEffect(() => {
    if (!focused || waiting > 0 || !lastShot.current || pages.some((p) => p.captureId === lastShot.current)) return;
    lastShot.current = null;
    setTaken(false);
    setReady(null);
    setCameraNo((n) => n + 1);
  }, [focused, waiting, pages.length]);

  /** On to the review (or back to it). `one`: a single picture, whose corners can be asked about right away. */
  const finish = async (one: boolean) => {
    setFinishing(true);
    await queue.current;
    setFinishing(false);
    const s = sessionStore.get();
    if (!s || s.pages.length === 0) return;
    if (purpose !== "library") return goBack();
    const unsure = s.pages.filter((p) => p.cornersUncertain);
    const last = s.pages[s.pages.length - 1]!;
    const ask = one && unsure.some((p) => p.captureId === last.captureId) ? last.id : null;
    if (forReview) return ask ? router.replace({ pathname: "/crop", params: { page: ask } }) : goBack();
    const save = settings.afterCapture === "save" || (one && s.then !== null && s.pages.length === 1);
    if (ask) return router.push({ pathname: "/crop", params: { page: ask, next: save ? "save" : "review" } });
    router.push({ pathname: "/review", params: { from: "camera", ...(save && unsure.length === 0 ? { autosave: "1" } : {}) } });
  };

  const again = async (shot: Shot) => {
    const old = sessionStore.get()?.pages.find((p) => p.id === retake);
    const made = await work([shot], (next) => {
      if (!old) return addAll(next);
      for (const p of sessionStore.get()?.pages ?? []) if (p.captureId === old.captureId) forgetPage(p.id);
      sessionStore.replaceCapture(old.captureId, next);
    });
    const [page] = made;
    if (!page) return;
    if (page.cornersUncertain) router.replace({ pathname: "/crop", params: { page: page.id } });
    else goBack();
  };

  const use = (shot: Shot) => {
    if (stop.screen) return router.push({ pathname: stop.screen, params: { photo: shot.uri } } as never);
    if (retake) return void again(shot);
    const done = sides !== null && captures + 1 >= sides.length;
    void work([shot], addAll);
    if (!several || done) void finish(true);
  };

  const shoot = async () => {
    if (busy.current || !camera.current || !ready || finishing) return;
    busy.current = true;
    setShooting(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    try {
      const p = await camera.current.takePicture({ shutterSound: prefs.sound });
      const live = p.quad && p.width > 0 ? { quad: p.quad.map((q) => ({ x: q.x / p.width, y: q.y / p.height })) as LiveOutline["quad"], confidence: p.confidence } : null;
      use({ uri: p.uri, live });
      setTaken(true);
      setMissed(false);
    } catch (e) {
      setMissed(true);
      toastError(t, e);
    } finally {
      progress.value = withTiming(0, { duration: 120 });
      busy.current = false;
      setShooting(false);
    }
  };

  const importPhotos = async () => {
    setRow(null);
    const picked = await pickImages(!retake && !stop.screen);
    if (picked.length === 0) return;
    const shots = picked.map((p): Shot => ({ uri: p.uri, live: null }));
    if (retake || stop.screen) return use(shots[0]!);
    const first = !working;
    void work(shots, addAll);
    if (first || !several) void finish(shots.length === 1);
  };
  const importFiles = () => {
    const s = sessionStore.get();
    sessionStore.clear();
    router.replace({
      pathname: "/import",
      params: { from: "files", mode, ...(s?.then ? { then: s.then } : {}), ...(s?.addTo ? { doc: s.addTo.docId, at: String(s.addTo.at) } : {}), ...(s?.folder ? { folder: s.folder } : {}) },
    });
  };

  // Choices ------------------------------------------------------------------------------------

  const choose = (id: DialId) => {
    const next = dialStop(id);
    setDial(id);
    setPreset(null);
    setRow(null);
    pushHint(null, true);
    sessionStore.setMode(next.mode);
    sessionStore.setThen(next.then ?? null);
  };
  const plain = () => {
    setPreset(null);
    sessionStore.setThen(stop.then ?? null);
  };
  const pickTool = (id: ToolId) => {
    setSheet(null);
    const open = tool(id).open;
    if (open.kind === "camera") {
      const wanted = open.preset ? PRESETS[open.preset].mode : open.mode;
      choose(dialFor(wanted).id);
      sessionStore.setMode(wanted);
      setPreset(open.preset ?? null);
      return;
    }
    const wanted = open.kind === "source" ? (open.mode ?? "document") : "document";
    if (open.kind === "source" && open.from.includes("camera") && !open.raw) {
      const at = dialFor(wanted, id);
      choose(at.id);
      sessionStore.setMode(wanted);
      sessionStore.setThen(id);
      return;
    }
    sessionStore.clear();
    if (open.kind === "route") return router.replace(open.path as never);
    goBack();
    setTimeout(() => sheets.open({ kind: "source", tool: id }), 350);
  };

  const close = () => {
    if (forReview || purpose !== "library" || !working) {
      if (!forReview && purpose === "library") {
        sessionStore.clear();
        forgetAllPages();
      }
      return goBack();
    }
    askToLeave(t, captures, t("ca.keep"), async (keep) => {
      // The picture that was taken last belongs to it, too.
      if (keep) {
        setFinishing(true);
        await queue.current;
      }
      endScan(keep);
      goBack();
    });
  };
  useBack(row !== null ? () => setRow(null) : working && !forReview && purpose === "library" ? close : null);

  // Live picture ---------------------------------------------------------------------------------

  const onQuad = (e: QuadEvent) => {
    progress.value = withTiming(auto ? e.progress : 0, { duration: 100 });
    pushSeen(e.view !== null);
    pushHint((e.hint === "move_back" && wayTo(e.image)) || e.hint, e.hint === "ready");
    const resting = auto && e.hint === "ready" && e.progress === 0;
    pushIdle(resting, !resting);
    if (e.progress > 0 || (e.hint !== "ready" && e.hint !== "hold_still")) {
      setTaken(false);
      setMissed(false);
    }
  };
  const maxZoom = ready?.maxZoom ?? 1;
  const zoomTo = (r: number) => {
    const lo = ready?.minZoom ?? 1;
    // The slider is even in what is seen, not in the ratio (as CameraX's linear zoom).
    const at = (v: number) => 1 / v;
    setZoom(Math.min(1, Math.max(0, (at(lo) - at(r)) / Math.max(1e-6, at(lo) - at(maxZoom)))));
    setRatio(r);
  };

  const tip = ((): Tip | null => {
    if (error || shooting) return null;
    if (waiting > 0 && !several) return { text: t("m.camera.processing") };
    // On the way to the next screen there is nothing left to do here.
    if (finishing || !focused) return null;
    const flaw = waiting === 0 ? pages[pages.length - 1]?.flaw : null;
    const known = taken || (idle && captures > 0);
    if (sides && captures === 1 && !(finds && (hint === "too_dark" || hint === "ready"))) return { text: t("ca.h.turn"), icon: "sync" };
    if (finds) {
      switch (hint) {
        case null:
          return null;
        case "searching":
          return { text: t(setup.detect === "card" ? "ca.h.card" : "ca.h.page"), icon: "detect" };
        case "too_dark":
          return { text: t("ca.h.too_dark"), icon: "idea", tone: "warning", ...(prefs.flash === "torch" ? {} : { action: t("ca.h.light"), onPress: () => setPrefs({ flash: "torch" }) }) };
        case "ready": {
          if (auto && known && flaw) return { text: t(`rv.flaw.${flaw}`), icon: "warning", tone: "warning" };
          const said = stillTip({ auto, taken: known, missed, sides: sides?.length ?? null, done: captures });
          return said === "ca.h.turn" ? { text: t(said), icon: "sync" } : { text: t(said), icon: "checkCircle", tone: "success" };
        }
        case "go_left":
        case "go_right":
        case "go_up":
        case "go_down":
          return { text: t(`ca.h.${hint}`), icon: WAY_ICON[hint] };
        default:
          return { text: t(`ca.h.${hint}`) };
      }
    }
    if (spec.guide === "portrait") return { text: t("m.camera.hint.idPhoto") };
    if (flaw) return { text: t(`rv.flaw.${flaw}`), icon: "warning", tone: "warning" };
    if (spec.guide === "card" || spec.guide === "passport") return { text: t("ca.h.card") };
    return stop.screen ? { text: t("ca.h.any") } : null;
  })();
  useSpokenTips(focused && access === "yes" && row === null && sheet === null ? (tip?.text ?? null) : null, prefs.voice, i18n.locale);

  if (access === "wait") return <DarkScreen />;
  if (access !== "yes")
    return (
      <NoCamera
        blocked={access === "blocked"}
        onClose={close}
        onAllow={askAccess}
        busy={waiting > 0}
        onPhotos={() => void importPhotos()}
        // (Files become documents of their own: pages that are there already would be gone.)
        onFiles={retake || working ? null : importFiles}
        dial={retake || working || stop.screen !== undefined ? null : <Dial stops={DIAL.filter((d) => !d.screen).map((d) => ({ id: d.id, label: t(`ca.d.${d.id}`) }))} value={dial} onChange={choose} width={W} label={t("ca.dial")} />}
      />
    );

  const topH = insets.top + DARK_BAR_H;
  const foot = Math.max(insets.bottom, 10) + 10;
  // (In a window lying down the controls stand at the right, where the thumb is.)
  const panelW = beside ? BESIDE_W : W;
  const across = beside ? W - BESIDE_W : W;
  const shape = W > H ? 4 / 3 : 3 / 4;
  const viewH = Math.min(Math.round(across / shape), beside ? H - topH - foot : H - topH - (36 + SHOTS_H + 92 + 22 + foot));
  // A phone's picture always fills the width. A large window shows the camera's picture whole, or nearly.
  const viewW = W < 600 ? W : Math.min(across, Math.round(viewH * shape * 1.2));
  const frame = spec.guide === "card" || spec.guide === "passport" ? guideAspect(spec.guide) : null;

  return (
    <DarkScreen>
      <View style={{ height: topH, paddingTop: insets.top, paddingHorizontal: 6, flexDirection: "row", alignItems: "center" }}>
        <IconButton size={44} icon="close" color={onCamera} label={t("m.camera.close")} onPress={close} />
        <View style={{ flex: 1, flexDirection: "row", justifyContent: "center", gap: 10 }}>
          <IconButton size={44} icon={FLASH_ICON[prefs.flash]} color={prefs.flash === "off" ? onCamera : DARK_THEME.c.primary} selected={row === "flash"} label={`${t("ca.flash")}, ${t(`ca.flash.${prefs.flash}`)}`} disabled={ready?.hasFlash === false} onPress={() => setRow(row === "flash" ? null : "flash")} />
          {finds && setup.auto ? <IconButton size={44} icon="autoShot" color={prefs.auto ? DARK_THEME.c.primary : onCamera} selected={prefs.auto} label={t("ca.auto")} onPress={() => flip("auto", t("ca.auto"))} /> : null}
          {stop.screen ? null : <IconButton size={44} icon="filter" color={isLook(prefs.look) ? DARK_THEME.c.primary : onCamera} selected={row === "look"} label={t("ca.look")} onPress={() => setRow(row === "look" ? null : "look")} />}
          <IconButton size={44} icon="hd" color={prefs.hd ? DARK_THEME.c.primary : onCamera} selected={prefs.hd} label={t("ca.hd")} onPress={() => flip("hd", t("ca.hd"))} />
        </View>
        <IconButton size={44} icon="more" color={onCamera} label={t("ca.options")} onPress={() => setSheet("options")} />
      </View>

      <View style={{ flex: 1, flexDirection: beside ? "row" : "column", alignItems: beside ? "flex-start" : "center" }}>
        <View style={{ width: across, alignItems: "center" }}>
          <View style={{ width: viewW, height: viewH, overflow: "hidden", backgroundColor: cameraColors.well, borderRadius: viewW < across ? 14 : 0 }}>
            <ScanCamera
              key={cameraNo}
              ref={camera}
              style={StyleSheet.absoluteFill}
              active={focused}
              facing={spec.facing}
              flash={prefs.flash}
              zoom={zoom}
              quality={prefs.hd ? "max" : "balanced"}
              detect={setup.detect}
              guide={setup.guide}
              overlayColor={cameraColors.frameLocked}
              autoCapture={mayFire({ auto, ready: ready !== null, focused, busy: shooting || finishing, covered: row !== null || sheet !== null })}
              onCameraReady={(e) => {
                setReady(e);
                setError(null);
              }}
              onMountError={(e) => setError(e.code)}
              onQuad={onQuad}
              onAutoCapture={() => void shoot()}
              onZoom={(e) => {
                setZoom(e.zoom);
                setRatio(e.ratio);
              }}
            />
            {prefs.grid ? <GridLines /> : null}
            {frame !== null && !error ? <FrameGuide width={viewW} height={viewH} aspect={frame} dim={seen} /> : null}
            {spec.guide === "portrait" ? <PortraitGuide width={viewW} height={viewH} /> : null}

            {row ? (
              <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: 52, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center" }}>
                <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: "center", flexGrow: 1, justifyContent: "center" }}>
                  {row === "flash"
                    ? FLASH_SETTINGS.map((f) => (
                        <DarkChip
                          key={f}
                          icon={FLASH_ICON[f]}
                          label={t(`ca.flash.${f}`)}
                          selected={prefs.flash === f}
                          onPress={() => {
                            setPrefs({ flash: f });
                            setRow(null);
                          }}
                        />
                      ))
                    : [null, ...LOOKS].map((f) => (
                        <DarkChip
                          key={f ?? "mode"}
                          label={f === null ? t("ca.look.auto") : t(lookLabel(f))}
                          selected={(isLook(prefs.look) ? prefs.look : null) === f}
                          onPress={() => {
                            setPrefs({ look: f });
                            setRow(null);
                          }}
                        />
                      ))}
                </ScrollView>
              </View>
            ) : null}

            <View pointerEvents="box-none" style={{ position: "absolute", left: 16, right: 16, top: row ? 64 : 14, alignItems: "center" }}>
              {tip ? <DarkPill {...tip} /> : null}
            </View>

            {error ? (
              <View accessibilityLiveRegion="polite" style={{ position: "absolute", left: 32, right: 32, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", gap: 8 }}>
                <Icon name="camera" size={40} color={dimText} />
                <Txt v="headline" color={onCamera} center>
                  {t(`ca.e.${error === "permission" ? "failed" : error}`)}
                </Txt>
                <Txt v="footnote" color={dimText} center>
                  {t(`ca.e.${error === "permission" ? "failed" : error}.d`)}
                </Txt>
              </View>
            ) : null}

            <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 12, alignItems: "center", gap: 12 }}>
              {ready && maxZoom >= 2 && !error ? (
                <Press
                  accessibilityRole="button"
                  accessibilityLabel={t("ca.zoom", { ratio: `${ratio.toFixed(1)}×` })}
                  onPress={() => zoomTo(ratio < 1.9 ? 2 : 1)}
                  hitSlop={8}
                  style={{ minWidth: 38, height: 38, borderRadius: 19, paddingHorizontal: 8, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", overflow: "hidden" }}
                >
                  <Txt v="label" color={onCamera} tabular weight="600">
                    {`${ratio % 1 < 0.05 || ratio % 1 > 0.95 ? Math.round(ratio) : ratio.toFixed(1)}×`}
                  </Txt>
                </Press>
              ) : null}
              {stop.kinds && !working && !retake ? (
                <View style={{ flexDirection: "row", gap: 4, padding: 4, borderRadius: 22, backgroundColor: "rgba(0,0,0,0.5)" }}>
                  {stop.kinds.map((m) => (
                    <DarkChip key={m} label={i18n.mode(m)} selected={mode === m} onPress={() => sessionStore.setMode(m)} />
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        </View>

        {/* (a new one when the window turns: the layout engine keeps the 320 as its height otherwise) */}
        <View key={beside ? "beside" : "below"} style={beside ? { width: panelW, height: viewH, justifyContent: "center", gap: 28 } : { flex: 1, width: panelW, justifyContent: "space-between", paddingTop: 12, paddingBottom: foot }}>
          <View style={{ height: 36, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8, paddingHorizontal: 16 }}>
            {retake ? (
              <Txt v="subhead" color={dimText}>
                {t("m.camera.retaking", { n: Math.max(1, pages.findIndex((p) => p.id === retake) + 1) })}
              </Txt>
            ) : sides ? (
              <Sides labels={[t("ca.front"), t("ca.back")]} done={captures} />
            ) : stop.screen ? null : (
              <DarkSwitch
                options={[
                  { value: "one", label: t("ca.single") },
                  { value: "many", label: t("ca.multi") },
                ]}
                value={prefs.multi ? "many" : "one"}
                onChange={(v) => setPrefs({ multi: v === "many" })}
              />
            )}
            {(extra || preset) && !retake ? <Chosen label={extra && then ? t("ca.then", { tool: t(`tool2.${then}`) }) : t(`ca.p.${preset!}`)} removeLabel={t("ca.then.off")} onRemove={working ? null : plain} /> : null}
          </View>

          <View style={{ height: SHOTS_H, justifyContent: "center" }}>
            {retake ? null : working ? <Shots pages={pages} waiting={waiting} onOpen={(id) => (forReview ? goBack() : router.push({ pathname: "/review", params: { from: "camera", page: id } }))} /> : <Dial stops={DIAL.map((d) => ({ id: d.id, label: t(`ca.d.${d.id}`) }))} value={dial} onChange={choose} width={panelW} label={t("ca.dial")} />}
          </View>

          <View style={{ height: 92, width: "100%", maxWidth: 520, alignSelf: "center", flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, alignItems: "center" }}>{working && !retake ? <Side icon="importImage" label={t("ca.import")} onPress={() => void importPhotos()} /> : retake ? null : <Side icon="apps" label={t("ca.all")} onPress={() => setSheet("tools")} />}</View>
            <Shutter label={t("m.camera.shutter")} disabled={!ready || shooting || finishing || error !== null} busy={shooting || (finishing && !several)} progress={progress} onPress={() => void shoot()} />
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 2 }}>
              {working && !retake ? (
                <Button kind="hero" size="md" title={`${t("ca.done")} ${captures}`} loading={finishing} onPress={() => void finish(false)} style={{ minWidth: 96, minHeight: 48, borderRadius: 24, paddingHorizontal: 18 }} />
              ) : (
                <>
                  <Side icon="importImage" label={t("ca.photos")} onPress={() => void importPhotos()} />
                  {retake || stop.screen ? null : <Side icon="importFile" label={t("ca.files")} onPress={importFiles} />}
                </>
              )}
            </View>
          </View>
        </View>
      </View>

      <CameraOptions visible={sheet === "options"} onClose={() => setSheet(null)} onPrefs={setPrefs} />
      <Sheet visible={sheet === "tools"} onClose={() => setSheet(null)} title={t("ca.all")} closeLabel={t("common.close")}>
        <View style={{ paddingBottom: 16 }}>
          <AllTools onTool={pickTool} />
        </View>
      </Sheet>
    </DarkScreen>
  );
}

/** A round glyph with its name, left and right of the shutter. */
function Side({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} ripple={false} scaleOnAndroid style={{ width: 68, minHeight: 72, alignItems: "center", justifyContent: "center", gap: 6 }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: darkSurface, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={22} color={onCamera} />
      </View>
      <Txt v="label" color={dimText} lines={1} maxScale={BAR_LABEL} fit style={{ fontSize: 11.5, lineHeight: 16 }}>
        {label}
      </Txt>
    </Press>
  );
}

/** Front and back of a card: which one is next. */
function Sides({ labels, done }: { labels: readonly [string, string]; done: number }) {
  const c = DARK_THEME.c;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {labels.map((label, i) => {
        const past = i < done;
        const now = i === done;
        return (
          <View key={label} accessible accessibilityState={{ selected: now, checked: past }} accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {i > 0 ? <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: done > 0 ? c.accent : darkSurface }} /> : null}
            <View style={{ height: 34, borderRadius: 17, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: now ? c.accent : darkSurface }}>
              {past ? <Icon name="check" size={16} color={c.primary} /> : null}
              <Txt v="subhead" color={now ? c.onAccent : dimText} weight={now ? "600" : "500"} style={{ fontSize: 13.5 }}>
                {label}
              </Txt>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** What happens after the picture, or what kind of page it is; the cross goes back to a plain scan. */
function Chosen({ label, removeLabel, onRemove }: { label: string; removeLabel: string; onRemove: (() => void) | null }) {
  const c = DARK_THEME.c;
  return (
    <Surface style={{ height: 34, borderRadius: 17, paddingLeft: 13, paddingRight: onRemove ? 4 : 13, flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: c.primarySubtleStrong, flexShrink: 1 }}>
      <Txt v="subhead" color={c.primaryText} lines={1} weight="600" style={{ fontSize: 13.5, flexShrink: 1 }}>
        {label}
      </Txt>
      {onRemove ? <IconButton size={28} icon="crossMark" label={removeLabel} color={c.primaryText} onPress={onRemove} /> : null}
    </Surface>
  );
}

/** No permission (yet): why it is needed, and the ways that work without a camera. */
function NoCamera({ blocked, busy, onClose, onAllow, onPhotos, onFiles, dial }: { blocked: boolean; busy: boolean; onClose: () => void; onAllow: () => void; onPhotos: () => void; onFiles: (() => void) | null; dial: ReactNode }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  return (
    <DarkScreen>
      <View style={{ paddingTop: insets.top, height: insets.top + DARK_BAR_H, paddingHorizontal: 6, justifyContent: "center", alignItems: "flex-start" }}>
        <IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={onClose} />
      </View>
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 32, gap: 10 }}>
        <ArtIcon name="scan" size={84} />
        <Txt v="title" color={onCamera} center header style={{ marginTop: 12 }}>
          {t("m.camera.permission.title")}
        </Txt>
        <Txt v="secondary" color={dimText} center>
          {t(blocked ? "m.camera.permission.denied" : "onboarding.camera.reason")}
        </Txt>
      </View>
      {dial ? <View style={{ height: DIAL_H, marginBottom: 10 }}>{dial}</View> : null}
      <View style={{ width: "100%", maxWidth: BUTTON_COLUMN + 32, alignSelf: "center", paddingHorizontal: 16, gap: 10, paddingBottom: Math.max(insets.bottom, 12) + 8 }}>
        <Button kind="hero" icon="camera" title={blocked ? t("m.common.openSettings") : t("m.ob.camera.allow")} onPress={() => (blocked ? openSystemSettings() : onAllow())} />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button kind="secondary" icon="importImage" title={t("ca.photos")} loading={busy} onPress={onPhotos} style={{ flex: 1 }} />
          {onFiles ? <Button kind="secondary" icon="importFile" title={t("ca.files")} onPress={onFiles} style={{ flex: 1 }} /> : null}
        </View>
      </View>
    </DarkScreen>
  );
}
