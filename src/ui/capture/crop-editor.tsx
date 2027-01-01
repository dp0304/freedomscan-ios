/**
 * The corners of a page on its photo. Grab a corner or the middle of an edge (anywhere near it: the
 * finger never has to cover the corner itself); a magnifier shows the spot being moved. Everything
 * that follows the finger runs on the UI thread.
 */
import type { Quad } from "@freedomscan/imaging";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedProps, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { moveCorner, moveEdge, place, sameCorners, toCorners, toQuad, turnBy, unturn, type Corners } from "../../lib/crop.ts";
import { useApp } from "../../state/app.tsx";
import { isReducedMotion } from "../motion.ts";
import { camera, onCamera } from "../theme.ts";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** A touch this close to a handle takes it. */
const REACH = 56;
/** Free space above and below the photo. */
const PAD = 22;
/** Left and right of it: closer to the edge, dragging a corner inwards is Android's gesture for "back". */
const SIDE = 38;
const LOUPE = 116;
/** The magnifier shows the photo this much larger than the editor. */
const LOUPE_ZOOM = 2.4;
const CORNER_NAMES = ["tl", "tr", "br", "bl"] as const;
/** Steps for screen readers and switch control, as a share of the photo's long side. */
const NUDGE = 0.01;

export interface CropPhoto {
  uri: string;
  width: number;
  height: number;
}

export function CropEditor({ photo, quad, rotation, onQuad }: { photo: CropPhoto; /** Changing it from outside moves the outline there. */ quad: Quad; /** Clockwise; the photo is shown the way the page will be. */ rotation: number; onQuad: (q: Quad) => void }) {
  const { t } = useApp();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const { width: W, height: H } = photo;
  const fit = (deg: number) => {
    const turned = Math.abs(deg % 180) === 90;
    return Math.min((box.w - SIDE * 2) / (turned ? H : W), (box.h - PAD * 2) / (turned ? W : H));
  };
  const base = fit(0);
  const scale = fit(rotation);

  const corners = useSharedValue<Corners>(toCorners(quad));
  const angle = useSharedValue(rotation);
  const zoom = useSharedValue(scale);
  /** 0–3: corner, 4–7: edge, -1: nothing is held. */
  const held = useSharedValue(-1);
  const start = useSharedValue<Corners>([]);
  const finger = useSharedValue({ x: 0, y: 0 });
  const cx = box.w / 2;
  const cy = box.h / 2;
  const min = Math.max(W, H) * 0.06;

  // The outline follows what the app decides (automatic, whole photo, undo), not its own drags.
  useEffect(() => {
    const to = toCorners(quad);
    if (sameCorners(to, corners.value)) return;
    corners.value = isReducedMotion() ? to : withTiming(to, { duration: 240 });
  }, [quad]);
  const drawnFor = useRef(rotation);
  useEffect(() => {
    if (!(scale > 0)) return;
    const by = turnBy(drawnFor.current, rotation);
    drawnFor.current = rotation;
    if (by === 0 || isReducedMotion()) {
      angle.value = angle.value + by;
      zoom.value = scale;
      return;
    }
    angle.value = withTiming(angle.value + by, { duration: 240 });
    zoom.value = withTiming(scale, { duration: 240 });
  }, [rotation, scale]);

  const points = useDerivedValue(() => {
    const c = corners.value;
    const out: number[] = [];
    for (let i = 0; i < 4; i++) {
      const p = place(c[i * 2]!, c[i * 2 + 1]!, W, H, angle.value, zoom.value, cx, cy);
      out.push(p.x, p.y);
    }
    return out;
  });

  const tick = () => void Haptics.selectionAsync().catch(() => undefined);
  const settle = (c: number[]) => onQuad(toQuad(c));

  const pan = usePanGesture({
    minDistance: 0,
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onBegin: (e) => {
      "worklet";
      const p = points.value;
      let best = -1;
      let near = REACH;
      for (let i = 0; i < 4; i++) {
        const d = Math.hypot(p[i * 2]! - e.x, p[i * 2 + 1]! - e.y);
        if (d < near) {
          near = d;
          best = i;
        }
      }
      // Corners go first; an edge is taken by its middle.
      if (best < 0) {
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          const d = Math.hypot((p[i * 2]! + p[j * 2]!) / 2 - e.x, (p[i * 2 + 1]! + p[j * 2 + 1]!) / 2 - e.y);
          if (d < near) {
            near = d;
            best = i + 4;
          }
        }
      }
      held.value = best;
      start.value = corners.value;
      finger.value = { x: e.x, y: e.y };
      if (best >= 0) scheduleOnRN(tick);
    },
    onUpdate: (e) => {
      "worklet";
      const i = held.value;
      if (i < 0) return;
      finger.value = { x: e.x, y: e.y };
      const d = unturn(e.translationX, e.translationY, angle.value, zoom.value);
      const from = start.value;
      const next = i < 4 ? moveCorner(from, i, from[i * 2]! + d.x, from[i * 2 + 1]! + d.y, W, H, min) : moveEdge(from, i - 4, d.x, d.y, W, H, min);
      if (next) corners.value = next;
    },
    onFinalize: () => {
      "worklet";
      if (held.value < 0) return;
      held.value = -1;
      scheduleOnRN(settle, corners.value.slice());
    },
  });

  const shade = useAnimatedProps(() => {
    const p = points.value;
    return { d: `M0 0H${box.w}V${box.h}H0ZM${p[0]} ${p[1]}L${p[2]} ${p[3]}L${p[4]} ${p[5]}L${p[6]} ${p[7]}Z` };
  });
  const outline = useAnimatedProps(() => {
    const p = points.value;
    return { d: `M${p[0]} ${p[1]}L${p[2]} ${p[3]}L${p[4]} ${p[5]}L${p[6]} ${p[7]}Z` };
  });
  const turned = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }, { scale: base > 0 ? zoom.value / base : 1 }] }));

  const long = Math.max(W, H) * NUDGE;
  const nudge = (i: number, name: string) => {
    const c = toCorners(quad);
    const [dx, dy] = name === "left" ? [-1, 0] : name === "right" ? [1, 0] : name === "up" ? [0, -1] : [0, 1];
    const d = unturn(dx * long, dy * long, rotation, 1);
    const next = moveCorner(c, i, c[i * 2]! + d.x, c[i * 2 + 1]! + d.y, W, H, min);
    if (next) onQuad(toQuad(next));
  };
  const actions = useMemo(() => (["up", "down", "left", "right"] as const).map((name) => ({ name, label: t(`cr.move.${name}`) })), [t]);

  return (
    <GestureDetector gesture={pan}>
      <View style={{ flex: 1, overflow: "hidden" }} onLayout={(e) => setBox({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
        {base > 0 ? (
          <>
            <Animated.View style={[{ position: "absolute", left: cx - (W * base) / 2, top: cy - (H * base) / 2, width: W * base, height: H * base }, turned]}>
              <Image cachePolicy="memory" source={{ uri: photo.uri }} style={{ flex: 1 }} contentFit="fill" allowDownscaling={false} accessibilityLabel={t("m.crop.title")} />
            </Animated.View>
            <Svg width={box.w} height={box.h} style={StyleSheet.absoluteFill} pointerEvents="none">
              <AnimatedPath animatedProps={shade} fill="#000" fillOpacity={0.56} fillRule="evenodd" />
              {/* The light line has a dark edge: the page beside it is white. */}
              <AnimatedPath animatedProps={outline} fill="none" stroke={camera.well} strokeOpacity={0.6} strokeWidth={4.5} strokeLinejoin="round" />
              <AnimatedPath animatedProps={outline} fill="none" stroke={camera.frameLocked} strokeWidth={2.5} strokeLinejoin="round" />
            </Svg>
            {[0, 1, 2, 3].map((i) => (
              <EdgeHandle key={`e${i}`} i={i} points={points} held={held} />
            ))}
            {CORNER_NAMES.map((name, i) => (
              <CornerHandle key={name} i={i} points={points} held={held} label={t(`m.crop.corner.${name}`)} actions={actions} onAction={(a) => nudge(i, a)} />
            ))}
            <Loupe photo={photo} base={base} corners={corners} angle={angle} zoom={zoom} held={held} finger={finger} width={box.w} />
          </>
        ) : null}
      </View>
    </GestureDetector>
  );
}

function CornerHandle({ i, points, held, label, actions, onAction }: { i: number; points: SharedValue<number[]>; held: SharedValue<number>; label: string; actions: { name: string; label: string }[]; onAction: (name: string) => void }) {
  const at = useAnimatedStyle(() => ({ transform: [{ translateX: points.value[i * 2]! - 22 }, { translateY: points.value[i * 2 + 1]! - 22 }] }));
  // Held, the ring opens so that the corner under it can be seen.
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: withTiming(held.value === i ? 1.45 : 1, { duration: 120 }) }], backgroundColor: held.value === i ? "rgba(255,255,255,0.08)" : onCamera }));
  return (
    <Animated.View accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityActions={actions} onAccessibilityAction={(e) => onAction(e.nativeEvent.actionName)} style={[{ position: "absolute", left: 0, top: 0, width: 44, height: 44, alignItems: "center", justifyContent: "center" }, at]}>
      <Animated.View style={[{ width: 22, height: 22, borderRadius: 11, borderWidth: 3, borderColor: camera.frameLocked, boxShadow: "0 1px 5px rgba(0,0,0,0.45)" }, ring]} />
    </Animated.View>
  );
}

function EdgeHandle({ i, points, held }: { i: number; points: SharedValue<number[]>; held: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const p = points.value;
    const j = (i + 1) % 4;
    const dx = p[j * 2]! - p[i * 2]!;
    const dy = p[j * 2 + 1]! - p[i * 2 + 1]!;
    const on = held.value === i + 4;
    return {
      opacity: Math.hypot(dx, dy) > 84 ? 1 : 0,
      transform: [{ translateX: (p[i * 2]! + p[j * 2]!) / 2 - 17 }, { translateY: (p[i * 2 + 1]! + p[j * 2 + 1]!) / 2 - 5 }, { rotate: `${Math.atan2(dy, dx)}rad` }, { scale: withTiming(on ? 1.3 : 1, { duration: 120 }) }],
    };
  });
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, width: 34, height: 10, borderRadius: 5, backgroundColor: onCamera, borderWidth: 2.5, borderColor: camera.frameLocked, boxShadow: "0 1px 5px rgba(0,0,0,0.45)" }, style]} />;
}

/** The spot under the finger, larger, in the upper corner the finger is not in. */
function Loupe({ photo, base, corners, angle, zoom, held, finger, width }: { photo: CropPhoto; base: number; corners: SharedValue<Corners>; angle: SharedValue<number>; zoom: SharedValue<number>; held: SharedValue<number>; finger: SharedValue<{ x: number; y: number }>; width: number }) {
  const { width: W, height: H } = photo;
  const R = LOUPE / 2;
  const spot = useDerivedValue(() => {
    const c = corners.value;
    const i = held.value;
    if (i < 0) return { x: W / 2, y: H / 2 };
    if (i < 4) return { x: c[i * 2]!, y: c[i * 2 + 1]! };
    const a = i - 4;
    const b = (a + 1) % 4;
    return { x: (c[a * 2]! + c[b * 2]!) / 2, y: (c[a * 2 + 1]! + c[b * 2 + 1]!) / 2 };
  });
  const frame = useAnimatedStyle(() => {
    const right = finger.value.x < width / 2;
    return { opacity: withTiming(held.value < 0 ? 0 : 1, { duration: held.value < 0 ? 140 : 80 }), left: right ? width - LOUPE - 14 : 14 };
  });
  const picture = useAnimatedStyle(() => {
    const z = zoom.value * LOUPE_ZOOM;
    const p = place(spot.value.x, spot.value.y, W, H, angle.value, z, 0, 0);
    return { transform: [{ translateX: -p.x }, { translateY: -p.y }, { rotate: `${angle.value}deg` }, { scale: z / base }] };
  });
  const lines = useAnimatedProps(() => {
    const z = zoom.value * LOUPE_ZOOM;
    const c = corners.value;
    const o = place(spot.value.x, spot.value.y, W, H, angle.value, z, 0, 0);
    let d = "";
    for (let i = 0; i < 4; i++) {
      const p = place(c[i * 2]!, c[i * 2 + 1]!, W, H, angle.value, z, R - o.x, R - o.y);
      d += `${i === 0 ? "M" : "L"}${p.x} ${p.y}`;
    }
    return { d: `${d}Z` };
  });
  return (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 10, width: LOUPE, height: LOUPE, borderRadius: R, boxShadow: "0 6px 20px rgba(0,0,0,0.5)" }, frame]}>
      <View style={{ width: LOUPE, height: LOUPE, borderRadius: R, overflow: "hidden", backgroundColor: camera.well, borderWidth: 2.5, borderColor: onCamera }}>
        <View style={{ position: "absolute", left: -2.5, top: -2.5, width: LOUPE, height: LOUPE }}>
          <Animated.View style={[{ position: "absolute", left: R - (W * base) / 2, top: R - (H * base) / 2, width: W * base, height: H * base }, picture]}>
            <Image cachePolicy="memory" source={{ uri: photo.uri }} style={{ flex: 1 }} contentFit="fill" allowDownscaling={false} />
          </Animated.View>
          <Svg width={LOUPE} height={LOUPE} style={StyleSheet.absoluteFill}>
            <AnimatedPath animatedProps={lines} fill="none" stroke={camera.well} strokeOpacity={0.6} strokeWidth={4} />
            <AnimatedPath animatedProps={lines} fill="none" stroke={camera.frameLocked} strokeWidth={2} />
            <Circle cx={R} cy={R} r={7} fill="none" stroke={onCamera} strokeWidth={1.5} />
          </Svg>
        </View>
      </View>
    </Animated.View>
  );
}
