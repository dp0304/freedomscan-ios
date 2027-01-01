/**
 * Frames around the questions on a page. Tap one to take it, drag its corners, edges or middle to
 * change it, drag over a free place to draw a new one. The finger never has to hit a line exactly.
 */
import type { Box } from "@freedomscan/schema";
import { semantic } from "@freedomscan/ui/tokens";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { cancelAnimation, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { dragged, DRAW, frameAt, grab, MOVE } from "../lib/study/frames.ts";
import { useApp } from "../state/app.tsx";
import { Surface } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { isReducedMotion } from "./motion.ts";
import { alpha, camera, onCamera, onHue, useTheme } from "./theme.ts";

const REACH = 26;
/** Smallest frame, in points; `fine`: around a word. */
const MIN = { w: 40, h: 22 };
const MIN_FINE = { w: 22, h: 12 };
/** Below this height, in points, a frame holds one line: its marks are finer and keep off the writing. */
const LINE = 40;
const TINY = 17;
const OFF = 2;
const MAX_ZOOM = 5;
const AnimatedPath = Animated.createAnimatedComponent(Path);

export interface PickFrame {
  id: string;
  box: Box;
  /** Chosen (several can be). */
  on?: boolean;
  /** "3", "(2)": read out, and shown on chosen ones. */
  label?: string;
}

export interface FramePickerProps {
  photo: { uri: string; width: number; height: number };
  frames: readonly PickFrame[];
  /** The frame with handles. */
  active: string | null;
  /** One frame on a dark stage, everything else dimmed; otherwise several on a page. */
  single?: boolean;
  onPick: (id: string) => void;
  onFrame: (id: string, box: Box) => void;
  onDraw?: (box: Box) => void;
  label: string;
  /** What one frame is called; default: a question. */
  name?: (number: string | undefined) => string;
  /** Single lines on a whole page: two fingers zoom and move it, frames may be small. */
  fine?: boolean;
  onZoom?: (zoom: number) => void;
}

const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 0.0005);

export function FramePicker({ photo, frames, active, single = false, onPick, onFrame, onDraw, label, name: called, fine = false, onZoom }: FramePickerProps) {
  const { t } = useApp();
  const say = called ?? ((n: string | undefined) => (n ? t("aix.frame.n", { n }) : t("aix.frame.one")));
  const { c, shadow } = useTheme();
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const pad = single ? 18 : 14;
  const k = room.w > 0 ? Math.max(0, Math.min((room.w - pad * 2) / photo.width, (room.h - pad * 2) / photo.height)) : 0;
  const w = photo.width * k;
  const h = photo.height * k;
  const ox = (room.w - w) / 2;
  const oy = (room.h - h) / 2;
  /** The page under two fingers: a point of the page's view lies at `p * z + px`. `zoom` follows when it has come to rest. */
  const z = useSharedValue(1);
  const px = useSharedValue(0);
  const py = useSharedValue(0);
  const [zoom, setZoom] = useState(1);
  const least = fine ? MIN_FINE : MIN;
  const min = { x: least.w / Math.max(1, w * zoom), y: least.h / Math.max(1, h * zoom) };

  const now = frames.find((f) => f.id === active) ?? null;
  const has = now !== null;
  const live = useSharedValue<number[]>(now ? [...now.box] : [0, 0, 0, 0]);
  const from = useSharedValue<number[]>([0, 0, 0, 0]);
  const held = useSharedValue(-1);
  const moved = useSharedValue(false);
  /** Where the handles were when the finger came down. */
  const start = useSharedValue<number[]>([0, 0, 0, 0]);

  // The handles follow what the app decides; in a single frame the move is shown, so that it is seen.
  const shown = useRef(active);
  useEffect(() => {
    if (!now || same(live.value, now.box)) {
      shown.current = active;
      return;
    }
    const glide = (single || shown.current === active) && !isReducedMotion();
    shown.current = active;
    live.value = glide ? withTiming([...now.box], { duration: 220 }) : [...now.box];
  }, [active, now?.box]);

  const tick = () => void Haptics.selectionAsync().catch(() => undefined);
  const commit = (how: number, b: number[]) => {
    const box = b as unknown as Box;
    if (how !== DRAW) {
      if (active) onFrame(active, box);
      return;
    }
    // Through a single line a stroke is enough.
    if (box[2] - box[0] >= min.x && (fine || box[3] - box[1] >= min.y)) onDraw?.(box);
    else if (now) live.value = withTiming([...now.box], { duration: 160 });
  };
  const tapped = (x: number, y: number) => {
    const f = frameAt(frames, x, y, { x: 6 / Math.max(1, w * zoom), y: 6 / Math.max(1, h * zoom) });
    if (!f) return;
    tick();
    onPick(f.id);
  };

  const draws = onDraw !== undefined;
  const pan = usePanGesture({
    minDistance: 3,
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onBegin: (e) => {
      "worklet";
      const b = live.value;
      start.value = b.slice();
      // On the page as it lies unzoomed; a finger covers less of it the larger it is.
      const [ex, ey] = [(e.x - px.value) / z.value, (e.y - py.value) / z.value];
      const take = grab(has ? { x0: ox + b[0]! * w, y0: oy + b[1]! * h, x1: ox + b[2]! * w, y1: oy + b[3]! * h } : null, ex, ey, REACH / z.value);
      moved.value = false;
      held.value = take === DRAW && !draws ? -1 : take;
      const x = Math.min(1, Math.max(0, (ex - ox) / w));
      const y = Math.min(1, Math.max(0, (ey - oy) / h));
      from.value = take === DRAW ? [x, y, x, y] : b.slice();
    },
    onActivate: () => {
      "worklet";
      if (held.value < 0) return;
      moved.value = true;
      scheduleOnRN(tick);
    },
    onUpdate: (e) => {
      "worklet";
      if (held.value < 0 || !moved.value) return;
      live.value = dragged(held.value, from.value, e.translationX / (w * z.value), e.translationY / (h * z.value), min);
    },
    onFinalize: (e) => {
      "worklet";
      const how = held.value;
      held.value = -1;
      if (how < 0 || !moved.value) return;
      moved.value = false;
      if (e.canceled) {
        live.value = start.value.slice();
        return;
      }
      scheduleOnRN(commit, how, live.value.slice());
    },
  });
  const tap = useTapGesture({
    onActivate: (e) => {
      "worklet";
      scheduleOnRN(tapped, ((e.x - px.value) / z.value - ox) / w, ((e.y - py.value) / z.value - oy) / h);
    },
  });
  const zoomed = (to: number) => {
    setZoom(to);
    onZoom?.(to);
  };
  /** Against the edges while the page is larger than the space, else in the middle. */
  const rest = (at: number, to: number, size: number, off: number, space: number) => {
    "worklet";
    const free = space - size * to;
    const [lo, hi] = free >= 2 * pad ? [free / 2, free / 2] : [free - pad, pad];
    return Math.min(hi, Math.max(lo, at + off * to)) - off * to;
  };
  const seize = () => {
    "worklet";
    // The first finger may have begun to draw.
    if (moved.value) live.value = start.value.slice();
    moved.value = false;
    held.value = -1;
    cancelAnimation(z);
    cancelAnimation(px);
    cancelAnimation(py);
  };
  const settle = () => {
    "worklet";
    const to = z.value < 1.08 ? 1 : z.value;
    z.value = withTiming(to, { duration: 200 });
    px.value = withTiming(rest(px.value, to, w, ox, room.w), { duration: 200 });
    py.value = withTiming(rest(py.value, to, h, oy, room.h), { duration: 200 });
    scheduleOnRN(zoomed, to);
  };
  const pinch = usePinchGesture({
    enabled: fine,
    onActivate: seize,
    onUpdate: (e) => {
      "worklet";
      const to = Math.min(MAX_ZOOM, Math.max(0.9, z.value * e.scaleChange));
      const by = to / z.value;
      px.value = e.focalX - (e.focalX - px.value) * by;
      py.value = e.focalY - (e.focalY - py.value) * by;
      z.value = to;
    },
    onDeactivate: settle,
  });
  const slide = usePanGesture({
    enabled: fine,
    minPointers: 2,
    maxPointers: 2,
    onActivate: seize,
    onUpdate: (e) => {
      "worklet";
      px.value += e.changeX;
      py.value += e.changeY;
    },
    onDeactivate: settle,
  });
  const gesture = useSimultaneousGestures(pinch, slide, useExclusiveGestures(pan, tap));
  // Scaled about its middle, placed by its corner.
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateX: px.value + (room.w * (z.value - 1)) / 2 }, { translateY: py.value + (room.h * (z.value - 1)) / 2 }, { scale: z.value }] }));

  // Paper is white in the dark as well, and so are the marks on it what they are in the light.
  const ink = semantic.light.primary;
  const line = single ? camera.frameLocked : ink;
  const shade = useAnimatedProps(() => {
    const b = live.value;
    const [x0, y0, x1, y1] = [ox + b[0]! * w, oy + b[1]! * h, ox + b[2]! * w, oy + b[3]! * h];
    return { d: `M0 0H${room.w}V${room.h}H0ZM${x0} ${y0}H${x1}V${y1}H${x0}Z` };
  });

  const step = 0.01;
  const actions = useMemo(
    () => [
      ...(["up", "down", "left", "right"] as const).map((name) => ({ name, label: t(`cr.move.${name}`) })),
      { name: "increment", label: t("aix.frame.bigger") },
      { name: "decrement", label: t("aix.frame.smaller") },
    ],
    [t],
  );
  const nudge = (name: string) => {
    if (!now) return;
    const b = now.box;
    if (name === "increment" || name === "decrement") {
      const d = name === "increment" ? step : -step;
      const next = dragged(2, dragged(0, b, -d, -d, min), d, d, min);
      onFrame(now.id, next as unknown as Box);
      return;
    }
    const [dx, dy] = name === "left" ? [-step, 0] : name === "right" ? [step, 0] : name === "up" ? [0, -step] : [0, step];
    onFrame(now.id, dragged(MOVE, b, dx, dy, min) as unknown as Box);
  };

  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={{ flex: 1, overflow: "hidden" }} onLayout={(e) => setRoom({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
        {k > 0 ? (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, sheet]}>
            <Surface style={{ position: "absolute", left: ox, top: oy, width: w, height: h, backgroundColor: c.paper, borderRadius: 3, boxShadow: single ? undefined : shadow.paper }}>
              <Image source={{ uri: photo.uri }} style={{ flex: 1, borderRadius: 3 }} contentFit="fill" allowDownscaling={zoom < 1.4} accessibilityLabel={label} accessibilityIgnoresInvertColors />
            </Surface>
            {single ? (
              <Svg width={room.w} height={room.h} style={StyleSheet.absoluteFill} pointerEvents="none">
                <AnimatedPath animatedProps={shade} fill="#000" fillOpacity={0.55} fillRule="evenodd" />
              </Svg>
            ) : null}
            {frames.map((f) => {
              if (f.id === active) return null;
              const low = fine && (f.box[3] - f.box[1]) * h * zoom < LINE;
              // The frames grow with the page, their marks don't.
              const u = 1 / zoom;
              const off = low ? OFF * u : 0;
              return (
                <View
                  key={f.id}
                  accessible
                  accessibilityRole={single ? "button" : "checkbox"}
                  accessibilityState={single ? undefined : { checked: f.on === true }}
                  accessibilityLabel={say(f.label)}
                  accessibilityActions={[{ name: "activate" }]}
                  onAccessibilityAction={() => onPick(f.id)}
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: ox + f.box[0] * w - off,
                    top: oy + f.box[1] * h - off,
                    width: (f.box[2] - f.box[0]) * w + 2 * off,
                    height: (f.box[3] - f.box[1]) * h + 2 * off,
                    borderRadius: (low ? 5 : 7) * u,
                    // On a page the places are shaded: outlines would look like part of the print.
                    borderWidth: (single || (low && f.on) ? 1.5 : f.on ? 2 : 1) * u,
                    borderStyle: single ? "dashed" : "solid",
                    borderColor: single ? alpha(onCamera, 0.75) : f.on ? ink : alpha(ink, 0.22),
                    backgroundColor: single ? "transparent" : alpha(ink, f.on ? 0.14 : 0.06),
                  }}
                >
                  {/* On a full page the ticks of small print would cover its neighbours. */}
                  {f.on && !(low && (f.box[3] - f.box[1]) * h * zoom < TINY) ? <Badge color={ink} low={low} scale={u} /> : null}
                </View>
              );
            })}
            </Animated.View>
            {now ? <Handles live={live} held={held} z={z} px={px} py={py} ox={ox} oy={oy} w={w} h={h} line={line} fill={single ? "transparent" : now.on ? alpha(ink, 0.12) : "transparent"} on={now.on === true} low={fine && (now.box[3] - now.box[1]) * h * zoom < LINE} label={say(now.label)} actions={actions} onAction={nudge} /> : draws ? <Draft live={live} held={held} z={z} px={px} py={py} ox={ox} oy={oy} w={w} h={h} line={line} /> : null}
          </>
        ) : null}
      </View>
    </GestureDetector>
  );
}

function Badge({ color, low, scale }: { color: string; low: boolean; scale: number }) {
  const d = (low ? 16 : 22) * scale;
  const out = (low ? -11 : -9) * scale;
  return (
    <View style={{ position: "absolute", right: out, top: out, width: d, height: d, borderRadius: d / 2, backgroundColor: color, alignItems: "center", justifyContent: "center", boxShadow: low || scale < 1 ? undefined : "0 1px 4px rgba(0,0,0,0.3)" }}>
      <Icon name="check" size={(low ? 11 : 15) * scale} color={onHue} />
    </View>
  );
}

interface Place {
  live: SharedValue<number[]>;
  held: SharedValue<number>;
  z: SharedValue<number>;
  px: SharedValue<number>;
  py: SharedValue<number>;
  ox: number;
  oy: number;
  w: number;
  h: number;
}

/** A frame under the finger that draws it, while no other has the handles. */
function Draft({ live, held, z, px, py, ox, oy, w, h, line }: Place & { line: string }) {
  const box = useAnimatedStyle(() => {
    const b = live.value;
    const k = z.value;
    return { opacity: held.value === DRAW && b[2]! > b[0]! ? 1 : 0, left: (ox + b[0]! * w) * k + px.value, top: (oy + b[1]! * h) * k + py.value, width: Math.max(1, (b[2]! - b[0]!) * w * k), height: Math.max(1, (b[3]! - b[1]!) * h * k) };
  });
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", borderRadius: 5, borderWidth: 1.5, borderColor: line, backgroundColor: alpha(line, 0.12) }, box]} />;
}

/** The frame that can be changed: brackets at the corners, short bars on the edges. They leave the writing free. */
function Handles({ live, held, z, px, py, ox, oy, w, h, line, fill, on, low, label, actions, onAction }: Place & { line: string; fill: string; on: boolean; low: boolean; label: string; actions: { name: string; label: string }[]; onAction: (name: string) => void }) {
  const off = low ? OFF : 0;
  const box = useAnimatedStyle(() => {
    const b = live.value;
    const k = z.value;
    return { left: (ox + b[0]! * w) * k + px.value - off, top: (oy + b[1]! * h) * k + py.value - off, width: Math.max(1, (b[2]! - b[0]!) * w * k) + 2 * off, height: Math.max(1, (b[3]! - b[1]!) * h * k) + 2 * off };
  });
  const wide = useAnimatedStyle(() => ({ opacity: !low && (live.value[2]! - live.value[0]!) * w * z.value > 96 ? 1 : 0 }));
  const high = useAnimatedStyle(() => ({ opacity: (live.value[3]! - live.value[1]!) * h * z.value > 76 ? 1 : 0 }));
  const glow = useAnimatedStyle(() => ({ borderColor: line, opacity: held.value >= 0 ? 1 : 0.85 }));
  const L = low ? 10 : 16;
  const T = low ? 3 : 4;
  const corner = { position: "absolute", width: L, height: L, borderColor: line } as const;
  const bar = { backgroundColor: line, borderRadius: 3 } as const;
  return (
    <Animated.View accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityActions={actions} onAccessibilityAction={(e) => onAction(e.nativeEvent.actionName)} pointerEvents="none" style={[{ position: "absolute", borderRadius: 5, backgroundColor: fill }, box]}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderWidth: low ? 1.5 : 2, borderRadius: 5 }, glow]} />
      <View style={[corner, { left: -T, top: -T, borderLeftWidth: T, borderTopWidth: T, borderTopLeftRadius: 8 }]} />
      <View style={[corner, { right: -T, top: -T, borderRightWidth: T, borderTopWidth: T, borderTopRightRadius: 8 }]} />
      <View style={[corner, { right: -T, bottom: -T, borderRightWidth: T, borderBottomWidth: T, borderBottomRightRadius: 8 }]} />
      <View style={[corner, { left: -T, bottom: -T, borderLeftWidth: T, borderBottomWidth: T, borderBottomLeftRadius: 8 }]} />
      <Animated.View style={[{ position: "absolute", left: 0, right: 0, top: -3, alignItems: "center" }, wide]}>
        <View style={[bar, { width: 26, height: 5 }]} />
      </Animated.View>
      <Animated.View style={[{ position: "absolute", left: 0, right: 0, bottom: -3, alignItems: "center" }, wide]}>
        <View style={[bar, { width: 26, height: 5 }]} />
      </Animated.View>
      <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: -3, justifyContent: "center" }, high]}>
        <View style={[bar, { width: 5, height: 26 }]} />
      </Animated.View>
      <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, right: -3, justifyContent: "center" }, high]}>
        <View style={[bar, { width: 5, height: 26 }]} />
      </Animated.View>
      {on ? (
        <View style={{ position: "absolute", right: low ? -14 : 10, top: low ? -16 : -11 }}>
          <View style={{ width: low ? 16 : 22, height: low ? 16 : 22, borderRadius: 11, backgroundColor: line, alignItems: "center", justifyContent: "center" }}>
            <Icon name="check" size={low ? 11 : 15} color={onHue} />
          </View>
        </View>
      ) : null}
    </Animated.View>
  );
}
