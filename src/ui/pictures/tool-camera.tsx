/**
 * The camera of the picture tools: the whole picture as it will be, what the tool draws over it, one
 * strip of the tool's own, and the shutter. No page finder, no modes.
 */
import { Image } from "expo-image";
import { Stack, useIsFocused } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openSystemSettings } from "../../native/platform.ts";
import { ScanCamera, type CameraErrorCode, type CameraReadyEvent, type ScanCameraRef, type ScanPhoto } from "../../native/scan-camera.tsx";
import { useApp } from "../../state/app.tsx";
import { useCameraAccess } from "../../state/camera-access.ts";
import { usePref } from "../../state/prefs.ts";
import type { ToolId } from "../../lib/tools.ts";
import { ArtIcon } from "../art.tsx";
import { GridLines } from "../camera/overlays.tsx";
import { Shutter } from "../camera/shutter.tsx";
import { BUTTON_COLUMN } from "../column.tsx";
import { DARK_BAR_H, DarkPill, DarkScreen, darkSurface, dimText } from "../dark.tsx";
import { toastError } from "../errors.ts";
import { Icon, type IconName } from "../icons.tsx";
import { Button, IconButton, Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { Press } from "../press.tsx";
import { camera as cameraColors, DARK_THEME, onBrand, onCamera } from "../theme.ts";

export interface CameraSide {
  icon: IconName;
  label: string;
  onPress: () => void;
  busy?: boolean;
  /** Pictures taken so far, or how many of something. */
  count?: number;
  /** The last picture instead of the icon. */
  thumb?: string | null;
}

export interface ToolCameraProps {
  title: string;
  /** The side of the phone and the light are remembered under this name. */
  name: string;
  facing?: "front" | "back";
  art: ToolId;
  /** One short line over the picture. */
  hint?: string | null;
  /** Drawn over the picture, `width` × `height` being the whole photo. */
  overlay?: (box: { width: number; height: number; front: boolean }) => ReactNode;
  /** Between picture and shutter. */
  strip?: ReactNode;
  stripHeight?: number;
  /** Left of the shutter: usually the album. */
  left?: CameraSide;
  right?: CameraSide;
  /** Offers to wait some seconds, for photos of oneself. */
  timer?: boolean;
  grid?: boolean;
  quality?: "max" | "balanced";
  onShot: (photo: ScanPhoto) => Promise<void> | void;
  onBack: () => void;
}

const WAITS = [0, 3, 10] as const;
const isSide = (v: unknown): v is "front" | "back" => v === "front" || v === "back";
const isFlash = (v: unknown): v is "off" | "auto" | "on" => v === "off" || v === "auto" || v === "on";
const FLASH: Record<"off" | "auto" | "on", { next: "off" | "auto" | "on"; icon: IconName }> = { off: { next: "auto", icon: "flashOff" }, auto: { next: "on", icon: "flashAuto" }, on: { next: "off", icon: "flashOn" } };
const FOOT = 96;

export function ToolCamera({ title, name, facing = "back", art, hint, overlay, strip, stripHeight = 0, left, right, timer, grid, quality = "max", onShot, onBack }: ToolCameraProps) {
  const { t, locked } = useApp();
  const insets = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const focused = useIsFocused() && !locked;
  const still = useReducedMotion();
  const [access, askAccess] = useCameraAccess();
  const [side, setSide] = usePref<"front" | "back">(`${name}.side`, facing, isSide);
  const [flash, setFlash] = usePref<"off" | "auto" | "on">(`${name}.flash`, "off", isFlash);
  const [wait, setWait] = usePref<number>(`${name}.wait`, 0);
  const [ready, setReady] = useState<CameraReadyEvent | null>(null);
  const [error, setError] = useState<CameraErrorCode | null>(null);
  const [zoom, setZoom] = useState(0);
  const [ratio, setRatio] = useState(1);
  const [shooting, setShooting] = useState(false);
  const [left3, setLeft3] = useState(0);
  const camera = useRef<ScanCameraRef>(null);
  const clock = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progress = useSharedValue(0);

  const stopClock = () => {
    if (clock.current) clearTimeout(clock.current);
    clock.current = null;
    setLeft3(0);
  };
  useEffect(() => {
    if (!focused) stopClock();
    return stopClock;
  }, [focused]);

  const take = async () => {
    if (!camera.current || shooting) return;
    setShooting(true);
    try {
      await onShot(await camera.current.takePicture());
    } catch (e) {
      toastError(t, e);
    } finally {
      setShooting(false);
    }
  };
  const press = () => {
    if (left3 > 0) return stopClock();
    if (!timer || wait === 0) return void take();
    const tick = (n: number) => {
      setLeft3(n);
      clock.current = n === 0 ? null : setTimeout(() => tick(n - 1), 1000);
      if (n === 0) void take();
    };
    tick(wait);
  };

  if (access === "wait") return <DarkScreen />;
  if (access !== "yes") return <NotAllowed art={art} title={title} blocked={access === "blocked"} other={left} onAllow={askAccess} onBack={onBack} />;

  const front = side === "front";
  const topH = insets.top + DARK_BAR_H;
  const foot = Math.max(insets.bottom, 10) + 8;
  // The whole picture, never a part of it: what the tool draws must lie where it lies in the photo.
  const free = H - topH - stripHeight - FOOT - foot;
  const shape = W > H ? 4 / 3 : 3 / 4;
  const width = Math.floor(Math.min(W, free * shape));
  const height = Math.floor(width / shape);
  const maxZoom = ready?.maxZoom ?? 1;
  const zoomTo = (r: number) => {
    const at = (v: number) => 1 / v;
    const lo = ready?.minZoom ?? 1;
    setZoom(Math.min(1, Math.max(0, (at(lo) - at(r)) / Math.max(1e-6, at(lo) - at(maxZoom)))));
    setRatio(r);
  };

  return (
    <DarkScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ height: topH, paddingTop: insets.top, paddingHorizontal: 6, flexDirection: "row", alignItems: "center" }}>
        <IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={onBack} />
        <Txt v="headline" color={onCamera} lines={1} header style={{ flex: 1, paddingLeft: 6, fontSize: 17 }}>
          {title}
        </Txt>
        {timer ? <IconButton size={44} icon="timer" color={wait > 0 ? DARK_THEME.c.primary : onCamera} selected={wait > 0} label={wait > 0 ? t("pi.cam.wait", { n: wait }) : t("pi.cam.wait.off")} onPress={() => setWait(WAITS[(WAITS.indexOf(wait as 0) + 1) % WAITS.length] ?? 0)} /> : null}
        <IconButton size={44} icon={FLASH[flash].icon} color={flash === "off" ? onCamera : DARK_THEME.c.primary} selected={flash !== "off"} disabled={ready?.hasFlash === false} label={`${t("ca.flash")}, ${t(`ca.flash.${flash}`)}`} onPress={() => setFlash(FLASH[flash].next)} />
        <IconButton
          size={44}
          icon="flipCamera"
          color={onCamera}
          label={t("pi.cam.flip")}
          onPress={() => {
            setReady(null);
            setZoom(0);
            setRatio(1);
            setSide(front ? "back" : "front");
          }}
        />
      </View>

      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width, height, overflow: "hidden", backgroundColor: cameraColors.well, borderRadius: width < W ? 14 : 0 }}>
          <ScanCamera
            ref={camera}
            style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}
            active={focused}
            facing={side}
            flash={flash}
            zoom={zoom}
            quality={quality}
            aspect="4:3"
            detect="none"
            animateShutter
            onCameraReady={(e) => {
              setReady(e);
              setError(null);
            }}
            onMountError={(e) => setError(e.code)}
            onZoom={(e) => {
              setZoom(e.zoom);
              setRatio(e.ratio);
            }}
          />
          {grid ? <GridLines /> : null}
          <View pointerEvents="box-none" style={{ position: "absolute", left: 0, top: 0, width, height }}>
            {error ? null : overlay?.({ width, height, front })}
          </View>
          {hint && !error && left3 === 0 ? (
            <View pointerEvents="box-none" style={{ position: "absolute", left: 16, right: 16, top: 14, alignItems: "center" }}>
              <DarkPill text={hint} />
            </View>
          ) : null}
          {left3 > 0 ? (
            <Animated.View key={left3} entering={still ? undefined : FadeIn.duration(120)} exiting={still ? undefined : FadeOut.duration(200)} pointerEvents="none" accessibilityLiveRegion="assertive" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
              <Txt v="display" color={onCamera} tabular style={{ fontSize: 120, lineHeight: 140, textShadowColor: "rgba(0,0,0,0.5)", textShadowRadius: 18 }}>
                {left3}
              </Txt>
            </Animated.View>
          ) : null}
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
          {ready && maxZoom >= 2 && !error && !front ? (
            <View pointerEvents="box-none" style={{ position: "absolute", right: 12, top: height * 0.5 - 19 }}>
              <Press accessibilityRole="button" accessibilityLabel={t("ca.zoom", { ratio: `${ratio.toFixed(1)}×` })} onPress={() => zoomTo(ratio < 1.9 ? 2 : 1)} hitSlop={8} style={{ minWidth: 38, height: 38, borderRadius: 19, paddingHorizontal: 8, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                <Txt v="label" color={onCamera} tabular weight="600">
                  {`${ratio % 1 < 0.05 || ratio % 1 > 0.95 ? Math.round(ratio) : ratio.toFixed(1)}×`}
                </Txt>
              </Press>
            </View>
          ) : null}
        </View>
      </View>

      {stripHeight > 0 ? <View style={{ height: stripHeight, justifyContent: "center" }}>{strip}</View> : null}
      <View style={{ height: FOOT, marginBottom: foot, width: "100%", maxWidth: 520, alignSelf: "center", flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, alignItems: "center" }}>{left ? <Side {...left} /> : null}</View>
        <Shutter label={left3 > 0 ? t("common.cancel") : t("m.camera.shutter")} disabled={!ready || shooting || error !== null} busy={shooting} progress={progress} onPress={press} />
        <View style={{ flex: 1, alignItems: "center" }}>{right ? <Side {...right} /> : null}</View>
      </View>
    </DarkScreen>
  );
}

function Side({ icon, label, onPress, busy, count, thumb }: CameraSide) {
  return (
    <Press accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count}` : label} accessibilityState={{ busy: Boolean(busy) }} disabled={busy} onPress={onPress} ripple={false} scaleOnAndroid style={{ width: 84, minHeight: 72, alignItems: "center", justifyContent: "center", gap: 6, opacity: busy ? 0.5 : 1 }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: darkSurface, alignItems: "center", justifyContent: "center" }}>
        {thumb ? <Image source={{ uri: thumb }} cachePolicy="memory" contentFit="cover" transition={120} style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: onCamera }} /> : <Icon name={icon} size={22} color={onCamera} />}
        {count ? (
          <View style={{ position: "absolute", top: -3, right: -5, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: DARK_THEME.c.accent, alignItems: "center", justifyContent: "center" }}>
            <Txt v="caption" color={onBrand} tabular weight="700" style={{ fontSize: 11, lineHeight: 14 }}>
              {count}
            </Txt>
          </View>
        ) : null}
      </View>
      <Txt v="label" color={dimText} lines={1} style={{ fontSize: 11.5, lineHeight: 16 }}>
        {label}
      </Txt>
    </Press>
  );
}

/** Not allowed (yet): the tool still works with photos that are there already. */
export function NotAllowed({ art, title, blocked, other, onAllow, onBack }: { art: ToolId; title: string; blocked: boolean; other?: CameraSide; onAllow: () => void; onBack: () => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  return (
    <DarkScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ paddingTop: insets.top, height: insets.top + DARK_BAR_H, paddingHorizontal: 6, flexDirection: "row", alignItems: "center" }}>
        <IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={onBack} />
        <Txt v="headline" color={onCamera} lines={1} header style={{ flex: 1, paddingLeft: 6, fontSize: 17 }}>
          {title}
        </Txt>
      </View>
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 32, gap: 10 }}>
        <ArtIcon name={art} size={84} />
        <Txt v="title" color={onCamera} center style={{ marginTop: 12 }}>
          {t("m.camera.permission.title")}
        </Txt>
        {blocked ? (
          <Txt v="secondary" color={dimText} center>
            {t("m.camera.permission.denied")}
          </Txt>
        ) : null}
      </View>
      <View style={{ width: "100%", maxWidth: BUTTON_COLUMN + 32, alignSelf: "center", paddingHorizontal: 16, gap: 10, paddingBottom: Math.max(insets.bottom, 12) + 8 }}>
        <Button kind="hero" icon="camera" title={blocked ? t("m.common.openSettings") : t("m.ob.camera.allow")} onPress={() => (blocked ? openSystemSettings() : onAllow())} />
        {other ? <Button kind="secondary" icon={other.icon} title={other.label} loading={other.busy} onPress={other.onPress} /> : null}
      </View>
    </DarkScreen>
  );
}
