/**
 * What the app does, shown instead of told: a page on a desk is found, pulled straight and cleaned.
 * Plays once; a tap plays it again. The page is an ordinary view that turns in space, so nothing is
 * drawn per frame except by the GPU. With reduced motion the finished page stands there at once.
 */
import { sceneArt } from "@freedomscan/ui/art/native";
import { hue } from "@freedomscan/ui/tokens";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, Easing, FadeIn, interpolate, useAnimatedReaction, useAnimatedStyle, useSharedValue, withDelay, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useApp } from "../../state/app.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { ScanCorners } from "../paper.tsx";
import { Press } from "../press.tsx";
import { alpha, brand, camera, gradient, onBrand, onCamera } from "../theme.ts";

/** The page of the pictures, in the units of the desk picture (412 wide). */
const PAGE = { w: 214, h: 292 };
/** Milliseconds: when each act begins. */
const AT = { find: 550, pull: 1500, clean: 2350, done: 3350, end: 4100 };
const PHASES: readonly { at: number; key: string; icon: IconName }[] = [
  { at: 0, key: "ob.demo.look", icon: "scan" },
  { at: AT.find + 420, key: "ob.demo.found", icon: "detect" },
  { at: AT.pull, key: "ob.demo.pull", icon: "crop" },
  { at: AT.clean, key: "ob.demo.clean", icon: "sparkle" },
  { at: AT.done, key: "ob.demo.done", icon: "checkCircle" },
];
/** The light of the scan and the frame around the page. */
const LIGHT = brand[500];

/** 0…1 between two moments, slowing down at the end. */
function part(t: number, from: number, to: number): number {
  "worklet";
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return 1 - (1 - x) ** 3;
}
/** The same, slow at both ends. */
function swing(t: number, from: number, to: number): number {
  "worklet";
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
}
/** Grows a little too far and comes back. */
function pop(t: number, from: number, ms = 320): number {
  "worklet";
  const x = Math.min(1, Math.max(0, (t - from) / ms));
  if (x === 0) return 0;
  return 1 + 2.6 * (x - 1) ** 3 + 1.6 * (x - 1) ** 2;
}

/** `top`: space the status bar takes; `bottom`: what the sheet below covers. */
export function ScanDemo({ width, height, top, bottom }: { width: number; height: number; top: number; bottom: number }) {
  const { t } = useApp();
  const reduced = useReducedMotion();
  const time = useSharedValue(reduced ? AT.end : 0);
  const [phase, setPhase] = useState(reduced ? PHASES.length - 1 : 0);
  const k = Math.min(width / 412, (height - top - bottom - 62) / 322);
  const [w, h] = [PAGE.w * k, PAGE.h * k];
  const cy = top + 10 + (height - top - bottom - 62) / 2;

  const play = () => {
    cancelAnimation(time);
    time.value = 0;
    time.value = withDelay(150, withTiming(AT.end, { duration: AT.end, easing: Easing.linear }));
  };
  useEffect(() => {
    if (reduced) time.value = AT.end;
    else play();
    return () => cancelAnimation(time);
  }, [reduced]);
  useAnimatedReaction(
    () => PHASES.reduce((n, p, i) => (time.value >= p.at ? i : n), 0),
    (now, before) => {
      if (now !== before) scheduleOnRN(setPhase, now);
    },
  );

  const dim = useAnimatedStyle(() => ({ opacity: swing(time.value, AT.pull, AT.clean) * 0.52 }));
  const tilt = useAnimatedStyle(() => {
    const p = swing(time.value, AT.pull, AT.clean - 80);
    return {
      transform: [
        { perspective: 760 },
        { translateX: interpolate(p, [0, 1], [6 * k, 0]) },
        { translateY: interpolate(p, [0, 1], [12 * k, 0]) },
        { rotateX: `${interpolate(p, [0, 1], [33, 0])}deg` },
        { scale: interpolate(p, [0, 1], [1.02, 1]) },
      ],
    };
  });
  const turn = useAnimatedStyle(() => ({ transform: [{ rotateZ: `${interpolate(swing(time.value, AT.pull, AT.clean - 80), [0, 1], [-12, 0])}deg` }] }));
  // The clean page appears behind the light: a window that slides down while its picture stays put.
  const sweep = (v: number) => {
    "worklet";
    const x = Math.min(1, Math.max(0, (v - AT.clean) / (AT.done - 120 - AT.clean)));
    return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2;
  };
  const wipe = useAnimatedStyle(() => ({ transform: [{ translateY: (sweep(time.value) - 1) * h }] }));
  const still = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - sweep(time.value)) * h }] }));
  const light = useAnimatedStyle(() => {
    const s = sweep(time.value);
    return { opacity: Math.min(1, s * 12, (1 - s) * 12), transform: [{ translateY: s * h }] };
  });
  const frame = useAnimatedStyle(() => ({ opacity: 1 - part(time.value, AT.clean - 160, AT.clean + 60) }));
  const tint = useAnimatedStyle(() => ({ opacity: part(time.value, AT.find + 420, AT.find + 760) * 0.17 }));
  const corners = useAnimatedStyle(() => ({ opacity: 0.92 * (1 - part(time.value, AT.pull, AT.pull + 400)) }));
  const badge = useAnimatedStyle(() => ({ transform: [{ scale: pop(time.value, AT.done) }] }));

  const line = Math.max(2.5, 3.4 * k);
  const now = PHASES[phase] ?? PHASES[0];
  return (
    <Press accessibilityRole="imagebutton" accessibilityLabel={t("ob.demo.label")} accessibilityHint={t("ob.demo.again")} disabled={reduced} onPress={play} ripple={false} feedback="none" style={{ width, height, overflow: "hidden", backgroundColor: "#3A2B20" }}>
      <Image source={sceneArt.desk} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" cachePolicy="memory" />
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: camera.well }, dim]} />
      <Animated.View style={[{ position: "absolute", left: 26, top: top + 14 }, corners]}>
        <ScanCorners width={width - 52} height={height - top - bottom - 14 - 58} color={onCamera} arm={26} thickness={3} inset={0} />
      </Animated.View>
      <Animated.View style={[{ position: "absolute", left: (width - w) / 2, top: cy - h / 2, width: w, height: h }, tilt]}>
        <Animated.View style={[{ width: w, height: h }, turn]}>
          <View style={[StyleSheet.absoluteFill, { borderRadius: 5 * k, backgroundColor: "#C9B998", boxShadow: "0 3px 6px rgba(0,0,0,0.35), 0 18px 34px rgba(0,0,0,0.5)" }]} />
          <Image source={sceneArt.page_raw} style={StyleSheet.absoluteFill} contentFit="fill" cachePolicy="memory" />
          <View style={[StyleSheet.absoluteFill, { overflow: "hidden", borderRadius: 5 * k }]}>
            <Animated.View style={[{ width: w, height: h, overflow: "hidden" }, wipe]}>
              <Animated.View style={[{ width: w, height: h }, still]}>
                <Image source={sceneArt.page_clean} style={{ width: w, height: h }} contentFit="fill" cachePolicy="memory" />
              </Animated.View>
            </Animated.View>
            <Animated.View style={[{ position: "absolute", left: 0, right: 0, top: -64 * k, height: 64 * k, backgroundImage: "linear-gradient(to top, rgba(143,214,60,0.5) 0%, rgba(143,214,60,0) 100%)" }, light]} />
          </View>
          <Animated.View style={[{ position: "absolute", left: -12 * k, right: -12 * k, top: -1.5, height: 3, borderRadius: 2, backgroundColor: brand[100], boxShadow: "0 0 14px 3px rgba(143,214,60,0.95)" }, light]} />
          <Animated.View style={[StyleSheet.absoluteFill, frame]}>
            <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: LIGHT }, tint]} />
            <Edge time={time} at={AT.find} side="top" w={w} h={h} line={line} />
            <Edge time={time} at={AT.find + 130} side="right" w={w} h={h} line={line} />
            <Edge time={time} at={AT.find + 260} side="bottom" w={w} h={h} line={line} />
            <Edge time={time} at={AT.find + 390} side="left" w={w} h={h} line={line} />
            {[
              [0, 0],
              [w, 0],
              [w, h],
              [0, h],
            ].map(([x, y], i) => (
              <Handle key={i} time={time} at={AT.find - 40 + i * 130} x={x as number} y={y as number} size={17 * k} line={line} />
            ))}
          </Animated.View>
        </Animated.View>
        <Animated.View style={[{ position: "absolute", right: -16 * k, bottom: -14 * k }, badge]}>
          <View style={{ width: 48 * k, height: 48 * k, borderRadius: 24 * k, alignItems: "center", justifyContent: "center", backgroundImage: gradient.brandCss, boxShadow: "0 6px 14px rgba(0,0,0,0.35)" }}>
            <Icon name="check" size={Math.round(30 * k)} color={onBrand} />
          </View>
        </Animated.View>
        <Spark time={time} at={AT.done + 90} x={-26 * k} y={18 * k} size={26 * k} color={hue.amber.soft} />
        <Spark time={time} at={AT.done + 200} x={w + 8 * k} y={-18 * k} size={18 * k} color={brand[300]} />
      </Animated.View>
      <View style={{ position: "absolute", left: 0, right: 0, bottom: bottom + 14, alignItems: "center" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={{ height: 34, borderRadius: 17, paddingLeft: 11, paddingRight: 15, flexDirection: "row", alignItems: "center", backgroundColor: phase === PHASES.length - 1 ? hue.emerald.deep : alpha(camera.panel, 0.82) }}>
          {now ? (
            <Animated.View key={now.key} entering={reduced ? undefined : FadeIn.duration(180)} style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <Icon name={now.icon} size={17} color={onCamera} />
              <Txt v="footnote" weight="600" color={onCamera} lines={1}>
                {t(now.key)}
              </Txt>
            </Animated.View>
          ) : null}
        </View>
      </View>
    </Press>
  );
}

type Side = "top" | "right" | "bottom" | "left";
/** One side of the outline, drawn in the direction around the page. */
function Edge({ time, at, side, w, h, line }: { time: SharedValue<number>; at: number; side: Side; w: number; h: number; line: number }) {
  const flat = side === "top" || side === "bottom";
  const length = flat ? w : h;
  const forward = side === "top" || side === "right" ? 1 : -1;
  const style = useAnimatedStyle(() => {
    const p = Math.max(0.0001, part(time.value, at, at + 260));
    const shift = (-(1 - p) * length * forward) / 2;
    return { opacity: p > 0.001 ? 1 : 0, transform: flat ? [{ translateX: shift }, { scaleX: p }] : [{ translateY: shift }, { scaleY: p }] };
  });
  return (
    <Animated.View
      style={[
        { position: "absolute", backgroundColor: LIGHT, borderRadius: line / 2, width: flat ? w : line, height: flat ? line : h },
        side === "top" ? { left: 0, top: -line / 2 } : side === "right" ? { left: w - line / 2, top: 0 } : side === "bottom" ? { left: 0, top: h - line / 2 } : { left: -line / 2, top: 0 },
        style,
      ]}
    />
  );
}

function Handle({ time, at, x, y, size, line }: { time: SharedValue<number>; at: number; x: number; y: number; size: number; line: number }) {
  const style = useAnimatedStyle(() => ({ transform: [{ scale: pop(time.value, at, 280) }] }));
  return <Animated.View style={[{ position: "absolute", left: x - size / 2, top: y - size / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: "#FFFFFF", borderWidth: line, borderColor: brand[600] }, style]} />;
}

function Spark({ time, at, x, y, size, color }: { time: SharedValue<number>; at: number; x: number; y: number; size: number; color: string }) {
  const style = useAnimatedStyle(() => ({ transform: [{ scale: pop(time.value, at, 380) }] }));
  return (
    <Animated.View style={[{ position: "absolute", left: x, top: y }, style]}>
      <Icon name="sparkle" size={Math.round(size)} color={color} filled />
    </Animated.View>
  );
}
