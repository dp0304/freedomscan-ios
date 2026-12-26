/**
 * The page above its text: fits the width so that it can be read, moves and zooms under the fingers.
 * Printed lines stand out softly. A tap picks a line, holding and dragging picks from word to word,
 * and two handles change what is picked, as anywhere else on the phone.
 */
import { Image } from "expo-image";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withDecay, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { hue } from "@freedomscan/ui/tokens";
import { scheduleOnRN } from "react-native-worklets";
import type { Corners, Spot } from "../../lib/read/page-text.ts";
import { isReducedMotion } from "../motion.ts";
import { PaperLines } from "../paper.tsx";
import { alpha, radius, useTheme } from "../theme.ts";

const PAD = 14;
const MAX = 5;
const MS = 260;
/** A finger covers about this much around the point it means. */
const FINGER = 18;

function clamp(v: number, lo: number, hi: number): number {
  "worklet";
  return Math.min(hi, Math.max(lo, v));
}

export type MarkKind = "chosen" | "here" | "hit" | "hitNow" | "unsure" | "spoken";
export interface Mark {
  kind: MarkKind;
  at: Corners;
}
/** What a drag means: a new choice from where the finger was put down, or one end of the one there is. */
export type Grip = "new" | "start" | "end";

export interface TextPictureProps {
  uri: string | null;
  placeholder?: string | null;
  /** Width / height of the page. */
  aspect: number;
  width: number;
  /** All the space there is, and how much of it from the top isn't covered (by the text, by the keyboard). */
  height: number;
  room: SharedValue<number>;
  /** Changes when `room` has come to rest. */
  rested?: unknown;
  /** All printed lines. */
  lines: readonly Corners[];
  marks: readonly Mark[];
  /** First and last letter of the choice, for the handles. */
  ends?: { start: Corners; end: Corners } | null;
  /** Brings a place into view whenever `key` changes; `close`: large enough to compare letters. */
  look?: { key: string; box: readonly [number, number, number, number]; close?: boolean } | null;
  /** Fractions of the page; `reach` is a finger's width in fractions of the page's width. */
  onTap?: (x: number, y: number, reach: number) => void;
  onGrip?: (grip: Grip, phase: "begin" | "move" | "done", x: number, y: number, reach: number) => void;
  label: string;
  children?: ReactNode;
}

export function TextPicture({ uri, placeholder, aspect, width, height, room, rested, lines, marks, ends, look, onTap, onGrip, label, children }: TextPictureProps) {
  const { c, shadow } = useTheme();
  const w = Math.max(1, width - 2 * PAD);
  const h = w / (aspect > 0 ? aspect : Math.SQRT1_2);
  const s = useSharedValue(1);
  const x = useSharedValue(PAD);
  const y = useSharedValue(PAD);
  const fx = useSharedValue(0);
  const fy = useSharedValue(0);
  /** The whole page, when that is smaller than the width allows. */
  const least = (): number => {
    "worklet";
    return Math.min(1, Math.max(0.2, (room.value - 2 * PAD) / h));
  };

  /** Where the page may lie: against the edges when it is larger than the space, else in the middle. */
  const limits = (scale: number, tall: number) => {
    "worklet";
    const [pw, ph] = [w * scale, h * scale];
    const [fw, fh] = [width - pw, tall - ph];
    return {
      x0: fw >= 2 * PAD - 1 ? fw / 2 : fw - PAD,
      x1: fw >= 2 * PAD - 1 ? fw / 2 : PAD,
      y0: fh >= 2 * PAD ? fh / 2 : fh - PAD,
      y1: fh >= 2 * PAD ? fh / 2 : PAD,
    };
  };
  const settle = (scale: number, ms: number) => {
    "worklet";
    const l = limits(scale, room.value);
    x.value = withTiming(clamp(x.value, l.x0, l.x1), { duration: ms });
    y.value = withTiming(clamp(y.value, l.y0, l.y1), { duration: ms });
  };

  /** The last place the page was sent to, and when. */
  const sent = useRef({ key: "", at: 0 });
  /** Brings `look` into view; `again`: although it may be there or on its way already. */
  const bring = (again: boolean) => {
    if (!look) return;
    const [x0, y0, x1, y1] = look.box;
    const tall = (y1 - y0) * h;
    // The size of ordinary text on the screen is enough to compare letters.
    const scale = look.close ? clamp(26 / Math.max(2, tall), 1, 3.2) : Math.max(s.value, least());
    const free = room.value;
    const l = limits(scale, free);
    const [bx0, bx1] = [x0 * w * scale, x1 * w * scale];
    const [by0, by1] = [y0 * h * scale, y1 * h * scale];
    const seen = !look.close && by0 + y.value > 12 && by1 + y.value < free - 12 && bx0 + x.value > -2 && bx1 + x.value < width + 2;
    if (seen && !again) return;
    const ms = isReducedMotion() ? 0 : MS;
    // A long line starts at its first letter.
    const nx = bx1 - bx0 < width - 2 * PAD ? width / 2 - (bx0 + bx1) / 2 : PAD - bx0;
    s.value = withTiming(scale, { duration: ms });
    x.value = withTiming(clamp(nx, l.x0, l.x1), { duration: ms });
    y.value = withTiming(clamp(free * 0.42 - (by0 + by1) / 2, l.y0, l.y1), { duration: ms });
    sent.current = { key: look.key, at: Date.now() };
  };

  // Another page, or the space changed under the divider or the keyboard.
  const shape = useRef("");
  useEffect(() => {
    const now = `${w}|${h}|${uri ?? ""}`;
    if (shape.current !== now) {
      const same = shape.current.startsWith(`${w}|${h}|`);
      shape.current = now;
      // A picture that comes in place of its thumbnail doesn't move.
      if (same && uri) return;
      s.value = 1;
      const l = limits(1, room.value);
      x.value = l.x1;
      y.value = l.y1;
      return;
    }
    // Bars and the keyboard come together with a new place to look at: that way isn't broken off.
    if (look && sent.current.key === look.key && Date.now() - sent.current.at < 1000) bring(true);
    else settle(s.value, isReducedMotion() ? 0 : MS);
  }, [w, h, uri, rested]);

  useEffect(() => bring(false), [look?.key]);

  const at = (px: number, py: number): { x: number; y: number } => {
    "worklet";
    return { x: (px - x.value) / (w * s.value), y: (py - y.value) / (h * s.value) };
  };
  const tapped = useCallback((fxx: number, fyy: number, reach: number) => onTap?.(fxx, fyy, reach), [onTap]);
  const gripped = useCallback((g: Grip, phase: "begin" | "move" | "done", fxx: number, fyy: number, reach: number) => onGrip?.(g, phase, fxx, fyy, reach), [onGrip]);

  const pinch = usePinchGesture({
    onActivate: (e) => {
      "worklet";
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(s);
      fx.value = e.focalX;
      fy.value = e.focalY;
    },
    onUpdate: (e) => {
      "worklet";
      const to = clamp(s.value * e.scaleChange, least() * 0.85, MAX * 1.15);
      const k = to / s.value;
      x.value = e.focalX - (e.focalX - x.value) * k + (e.focalX - fx.value);
      y.value = e.focalY - (e.focalY - y.value) * k + (e.focalY - fy.value);
      s.value = to;
      fx.value = e.focalX;
      fy.value = e.focalY;
    },
    onDeactivate: () => {
      "worklet";
      const to = clamp(s.value, least(), MAX);
      if (to !== s.value) s.value = withTiming(to, { duration: MS });
      settle(to, MS);
    },
  });
  const move = usePanGesture({
    maxPointers: 1,
    minDistance: 6,
    onActivate: () => {
      "worklet";
      cancelAnimation(x);
      cancelAnimation(y);
    },
    onUpdate: (e) => {
      "worklet";
      const l = limits(s.value, room.value);
      const [nx, ny] = [x.value + e.changeX, y.value + e.changeY];
      x.value = nx < l.x0 || nx > l.x1 ? x.value + e.changeX / 3 : nx;
      y.value = ny < l.y0 || ny > l.y1 ? y.value + e.changeY / 3 : ny;
    },
    onDeactivate: (e) => {
      "worklet";
      const l = limits(s.value, room.value);
      const inX = x.value >= l.x0 && x.value <= l.x1;
      const inY = y.value >= l.y0 && y.value <= l.y1;
      x.value = inX ? withDecay({ velocity: e.velocityX, clamp: [l.x0, l.x1] }) : withTiming(clamp(x.value, l.x0, l.x1), { duration: MS });
      y.value = inY ? withDecay({ velocity: e.velocityY, clamp: [l.y0, l.y1] }) : withTiming(clamp(y.value, l.y0, l.y1), { duration: MS });
    },
  });
  /** Near the edge the page comes along under the finger. */
  const follow = (py: number) => {
    "worklet";
    const l = limits(s.value, room.value);
    if (py > room.value - 28) y.value = clamp(y.value - 5, l.y0, l.y1);
    else if (py < 28) y.value = clamp(y.value + 5, l.y0, l.y1);
  };
  const pick = usePanGesture({
    enabled: Boolean(onGrip),
    maxPointers: 1,
    activateAfterLongPress: 240,
    onActivate: (e) => {
      "worklet";
      const p = at(e.x, e.y);
      scheduleOnRN(gripped, "new", "begin", p.x, p.y, FINGER / (w * s.value));
    },
    onUpdate: (e) => {
      "worklet";
      follow(e.y);
      const p = at(e.x, e.y);
      scheduleOnRN(gripped, "new", "move", p.x, p.y, FINGER / (w * s.value));
    },
    onDeactivate: (e) => {
      "worklet";
      const p = at(e.x, e.y);
      scheduleOnRN(gripped, "new", "done", p.x, p.y, FINGER / (w * s.value));
    },
  });
  const twice = useTapGesture({
    numberOfTaps: 2,
    maxDelay: 220,
    onActivate: (e) => {
      "worklet";
      const to = s.value > 1.3 ? 1 : 2.4;
      const k = to / s.value;
      const l = limits(to, room.value);
      x.value = withTiming(clamp(e.x - (e.x - x.value) * k, l.x0, l.x1), { duration: MS });
      y.value = withTiming(clamp(e.y - (e.y - y.value) * k, l.y0, l.y1), { duration: MS });
      s.value = withTiming(to, { duration: MS });
    },
  });
  const once = useTapGesture({
    onActivate: (e) => {
      "worklet";
      const p = at(e.x, e.y);
      scheduleOnRN(tapped, p.x, p.y, FINGER / (w * s.value));
    },
  });
  const drags = useExclusiveGestures(pick, move);
  const moves = useSimultaneousGestures(pinch, drags);
  const taps = useExclusiveGestures(twice, once);
  const gesture = useSimultaneousGestures(moves, taps);

  // Scaled about its middle, placed by its corner.
  const page = useAnimatedStyle(() => ({ transform: [{ translateX: x.value + (w * (s.value - 1)) / 2 }, { translateY: y.value + (h * (s.value - 1)) / 2 }, { scale: s.value }] }));
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={{ width, height, overflow: "hidden" }}>
        <Animated.View accessible accessibilityRole="image" accessibilityLabel={label} style={[{ position: "absolute", left: 0, top: 0, width: w, height: h, borderRadius: radius.paper / 2, backgroundColor: c.paper, boxShadow: shadow.paper, overflow: "hidden" }, page]}>
          {uri || placeholder ? (
            <Image cachePolicy="memory" source={uri ? { uri } : null} placeholder={placeholder ? { uri: placeholder } : null} placeholderContentFit="fill" contentFit="fill" transition={0} allowDownscaling={false} style={{ width: w, height: h }} accessibilityIgnoresInvertColors />
          ) : (
            <PaperLines width={w} height={h} seed={label} />
          )}
          <Lines lines={lines} w={w} h={h} />
          {marks.map((m, i) => (
            <Highlight key={i} mark={m} w={w} h={h} />
          ))}
        </Animated.View>
        {ends && onGrip ? (
          <>
            <Handle grip="start" spot={ends.start[3]} w={w} h={h} s={s} x={x} y={y} onGrip={gripped} follow={follow} />
            <Handle grip="end" spot={ends.end[2]} w={w} h={h} s={s} x={x} y={y} onGrip={gripped} follow={follow} />
          </>
        ) : null}
        {children}
      </View>
    </GestureDetector>
  );
}

/** What was read stands out softly, as if somebody had gone over it with a marker. One shape, so that neighbours don't add up. */
const Lines = memo(function Lines({ lines, w, h }: { lines: readonly Corners[]; w: number; h: number }) {
  const d = useMemo(() => {
    const n = (v: number): string => v.toFixed(1);
    return lines
      .map((q) => {
        const [a, b, , e] = q;
        const across = { x: (b.x - a.x) * w, y: (b.y - a.y) * h };
        const down = { x: (e.x - a.x) * w, y: (e.y - a.y) * h };
        const long = Math.hypot(across.x, across.y) || 1;
        const tall = Math.hypot(down.x, down.y) || 1;
        // A little air around the letters.
        const by = Math.min(3, Math.max(0.8, tall * 0.12));
        const u = { x: across.x / long, y: across.y / long };
        const v = { x: down.x / tall, y: down.y / tall };
        const p = (s: number, t: number): string => `${n(a.x * w + u.x * s + v.x * t)} ${n(a.y * h + u.y * s + v.y * t)}`;
        const [x0, x1, y0, y1] = [-by * 1.5, long + by * 1.5, -by, tall + by];
        const r = Math.min(3, (tall + 2 * by) / 3);
        return `M${p(x0 + r, y0)}L${p(x1 - r, y0)}Q${p(x1, y0)} ${p(x1, y0 + r)}L${p(x1, y1 - r)}Q${p(x1, y1)} ${p(x1 - r, y1)}L${p(x0 + r, y1)}Q${p(x0, y1)} ${p(x0, y1 - r)}L${p(x0, y0 + r)}Q${p(x0, y0)} ${p(x0 + r, y0)}Z`;
      })
      .join("");
  }, [lines, w, h]);
  if (!d) return null;
  return (
    <Svg pointerEvents="none" width={w} height={h} style={{ position: "absolute", left: 0, top: 0 }}>
      <Path d={d} fillRule="nonzero" fill={alpha(hue.cobalt.main, 0.11)} />
    </Svg>
  );
});

const Highlight = memo(function Highlight({ mark: { kind, at: q }, w, h }: { mark: Mark; w: number; h: number }) {
  const { c } = useTheme();
  const [a, b, , d] = q;
  const [ax, ay] = [a.x * w, a.y * h];
  const long = Math.hypot(b.x * w - ax, b.y * h - ay);
  const tall = Math.hypot(d.x * w - ax, d.y * h - ay);
  const turn = Math.atan2(b.y * h - ay, b.x * w - ax);
  const mx = ((a.x + q[2].x) / 2) * w;
  const my = ((a.y + q[2].y) / 2) * h;
  const by = Math.min(2.5, tall * 0.1);
  const line = kind === "unsure";
  const fill = kind === "chosen" ? alpha(c.primary, 0.34) : kind === "spoken" || kind === "here" ? alpha(c.primary, 0.2) : alpha(hue.amber.main, kind === "hitNow" ? 0.55 : kind === "hit" ? 0.3 : 0.12);
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: mx - long / 2 - 1,
        top: my - tall / 2 - by,
        width: long + 2,
        height: tall + 2 * by,
        borderRadius: 2.5,
        backgroundColor: fill,
        ...(line ? { borderBottomWidth: 1.5, borderBottomColor: hue.amber.main, borderRadius: 1 } : {}),
        transform: [{ rotate: `${turn}rad` }],
      }}
    />
  );
});

const DOT = 18;
const HOLD = 44;

/** Hangs under the letter it belongs to and keeps its size while the page is zoomed. */
function Handle({ grip, spot, w, h, s, x, y, onGrip, follow }: { grip: "start" | "end"; spot: Spot; w: number; h: number; s: SharedValue<number>; x: SharedValue<number>; y: SharedValue<number>; onGrip: (g: Grip, phase: "begin" | "move" | "done", fx: number, fy: number, reach: number) => void; follow: (py: number) => void }) {
  const { c } = useTheme();
  const [held, setHeld] = useState(false);
  const px = useSharedValue(0);
  const py = useSharedValue(0);
  const drag = usePanGesture({
    minDistance: 1,
    maxPointers: 1,
    hitSlop: 4,
    onActivate: () => {
      "worklet";
      // The finger lies on the handle, the letter it means is above.
      px.value = x.value + spot.x * w * s.value;
      py.value = y.value + spot.y * h * s.value - 8;
      scheduleOnRN(setHeld, true);
      scheduleOnRN(onGrip, grip, "begin", (px.value - x.value) / (w * s.value), (py.value - y.value) / (h * s.value), 0.5);
    },
    onUpdate: (e) => {
      "worklet";
      px.value += e.changeX;
      py.value += e.changeY;
      follow(py.value);
      scheduleOnRN(onGrip, grip, "move", (px.value - x.value) / (w * s.value), (py.value - y.value) / (h * s.value), 0.5);
    },
    onDeactivate: () => {
      "worklet";
      scheduleOnRN(setHeld, false);
      scheduleOnRN(onGrip, grip, "done", (px.value - x.value) / (w * s.value), (py.value - y.value) / (h * s.value), 0.5);
    },
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value + spot.x * w * s.value - (grip === "start" ? HOLD / 2 + DOT / 2 : HOLD / 2 - DOT / 2) }, { translateY: y.value + spot.y * h * s.value - 6 }] }));
  return (
    <GestureDetector gesture={drag}>
      <Animated.View collapsable={false} style={[{ position: "absolute", left: 0, top: 0, width: HOLD, height: HOLD, alignItems: "center", paddingTop: 6 }, style]}>
        {/* The drop of Android's own handles: its corner points at the letter. */}
        <View style={{ width: DOT, height: DOT, backgroundColor: c.primary, borderRadius: DOT / 2, ...(grip === "start" ? { borderTopRightRadius: 2 } : { borderTopLeftRadius: 2 }), boxShadow: "0 1px 4px rgba(16,24,40,0.3)", transform: [{ scale: held ? 1.15 : 1 }] }} />
      </Animated.View>
    </GestureDetector>
  );
}
