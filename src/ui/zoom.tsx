/**
 * Looking at pages closely: swipe between them, pinch or double tap to zoom, drag to move around.
 * `ZoomPager` is the full-screen viewer; `ZoomPaper` is one page that can be zoomed anywhere.
 */
import type { Box } from "@freedomscan/schema";
import { Image } from "expo-image";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { View, type FlatList as FlatListType, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { FlatList, GestureDetector, useExclusiveGestures, useLongPressGesture, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withDecay, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { PaperLines } from "./paper.tsx";
import { radius, useTheme } from "./theme.ts";

const MAX = 6;
const DOUBLE = 2.6;
/** At this size the small print of a page as wide as the phone can be read, and what is around it is still in view. */
const READING = 2;
const MS = 220;

function clamp(v: number, lo: number, hi: number): number {
  "worklet";
  return Math.min(hi, Math.max(lo, v));
}

/** The page's box when it fits into `width × height`. */
export function fitBox(aspect: number, width: number, height: number): { w: number; h: number } {
  const a = aspect > 0 ? aspect : Math.SQRT1_2;
  const w = Math.min(width, height * a);
  return { w: Math.round(w), h: Math.round(w / a) };
}

/** Where the page is while it is zoomed and moved, for overlays that keep their own size or place on the screen. */
export interface PaperView {
  /** Scale, and how far the page's middle is from the middle of the free space. */
  s: SharedValue<number>;
  x: SharedValue<number>;
  y: SharedValue<number>;
  offX: number;
  offY: number;
  /** The space it moves in. */
  width: number;
  height: number;
}

export interface ZoomPaperProps {
  uri: string | null;
  /** Shown until `uri` has loaded. */
  placeholder?: string | null;
  /** Width / height of the page. */
  aspect: number;
  /** Space for the page; it is centred in it. */
  width: number;
  height: number;
  /** Kept free around the page at scale 1. */
  pad?: { top: number; right: number; bottom: number; left: number };
  onTap?: () => void;
  /** A tap on the page itself, as fractions of it; other taps go to `onTap`. */
  onTapAt?: (x: number, y: number) => void;
  /** A finger stays on the page: true, and false when it is lifted (to show the page as it was). */
  onHold?: (down: boolean) => void;
  /** Turns true as soon as the page is larger than its fit: a pager stops swiping then. */
  onZoomed?: (zoomed: boolean) => void;
  /** Changing it brings the page back to its fit. */
  resetKey?: unknown;
  /** Goes to this place, large enough to be read, whenever its key changes. Null: the whole page. */
  focus?: { key: string; box: Box } | null;
  seed?: string;
  accessibilityLabel?: string;
  /** Drawn on the page and zooming with it (highlights). */
  overlay?: (box: { w: number; h: number }, view: PaperView) => ReactNode;
  /** Whole pixels of the picture are kept so that zooming stays sharp. */
  sharp?: boolean;
}

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };

export function ZoomPaper({ uri, placeholder, aspect, width, height, pad = NO_PAD, onTap, onTapAt, onHold, onZoomed, resetKey, focus = null, seed = "page", accessibilityLabel, overlay, sharp = true }: ZoomPaperProps) {
  const { c, shadow } = useTheme();
  const box = fitBox(aspect, width - pad.left - pad.right, height - pad.top - pad.bottom);
  // The page sits in the middle of what the bars leave free; zoomed it may use everything.
  const offX = (pad.left - pad.right) / 2;
  const offY = (pad.top - pad.bottom) / 2;
  const s = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const fx = useSharedValue(0);
  const fy = useSharedValue(0);
  const [zoomed, setZoomed] = useState(false);
  const tell = useCallback(
    (z: boolean) => {
      setZoomed(z);
      onZoomed?.(z);
    },
    [onZoomed],
  );

  const reset = () => {
    s.value = withTiming(1, { duration: MS });
    x.value = withTiming(0, { duration: MS });
    y.value = withTiming(0, { duration: MS });
    if (zoomed) tell(false);
  };
  useEffect(reset, [resetKey, box.w, box.h]);

  /** How far the page may go so that no empty strip shows beside it. */
  const reach = (scale: number) => {
    "worklet";
    return { x: Math.max(0, (box.w * scale - width) / 2 + 24), y: Math.max(0, (box.h * scale - height) / 2 + 24) };
  };
  useEffect(() => {
    if (!focus) return;
    const [x0, y0, x1, y1] = focus.box;
    const room = Math.min((width - 48) / Math.max(1, (x1 - x0) * box.w), (height * 0.5) / Math.max(1, (y1 - y0) * box.h));
    const scale = Math.min(READING, Math.max(1, room));
    const r = reach(scale);
    s.value = withTiming(scale, { duration: MS });
    x.value = withTiming(scale === 1 ? 0 : clamp((0.5 - (x0 + x1) / 2) * box.w * scale, -r.x - offX, r.x - offX), { duration: MS });
    y.value = withTiming(scale === 1 ? 0 : clamp((0.5 - (y0 + y1) / 2) * box.h * scale, -r.y - offY, r.y - offY), { duration: MS });
    tell(scale > 1.01);
  }, [focus?.key, resetKey, box.w, box.h]);
  const settle = () => {
    "worklet";
    const scale = clamp(s.value, 1, MAX);
    const r = reach(scale);
    if (scale !== s.value) s.value = withTiming(scale, { duration: MS });
    x.value = withTiming(scale === 1 ? 0 : clamp(x.value, -r.x - offX, r.x - offX), { duration: MS });
    y.value = withTiming(scale === 1 ? 0 : clamp(y.value, -r.y - offY, r.y - offY), { duration: MS });
    scheduleOnRN(tell, scale > 1.01);
  };
  const zoomAt = (px: number, py: number, to: number) => {
    "worklet";
    const k = to / s.value;
    x.value = px - (px - x.value) * k;
    y.value = py - (py - y.value) * k;
    s.value = to;
  };

  const pinch = usePinchGesture({
    onActivate: (e) => {
      "worklet";
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(s);
      fx.value = e.focalX;
      fy.value = e.focalY;
      scheduleOnRN(tell, true);
    },
    onUpdate: (e) => {
      "worklet";
      const px = e.focalX - width / 2 - offX;
      const py = e.focalY - height / 2 - offY;
      zoomAt(px, py, clamp(s.value * e.scaleChange, 0.7, MAX * 1.25));
      x.value += e.focalX - fx.value;
      y.value += e.focalY - fy.value;
      fx.value = e.focalX;
      fy.value = e.focalY;
    },
    onDeactivate: () => {
      "worklet";
      settle();
    },
  });
  const pan = usePanGesture({
    enabled: zoomed,
    maxPointers: 1,
    minDistance: 4,
    onActivate: () => {
      "worklet";
      cancelAnimation(x);
      cancelAnimation(y);
    },
    onUpdate: (e) => {
      "worklet";
      const r = reach(s.value);
      const nx = x.value + e.changeX;
      const ny = y.value + e.changeY;
      // Past the edge the page follows at a third of the speed.
      x.value = Math.abs(nx + offX) > r.x ? x.value + e.changeX / 3 : nx;
      y.value = Math.abs(ny + offY) > r.y ? y.value + e.changeY / 3 : ny;
    },
    onDeactivate: (e) => {
      "worklet";
      const r = reach(s.value);
      const inX = Math.abs(x.value + offX) <= r.x;
      const inY = Math.abs(y.value + offY) <= r.y;
      x.value = inX ? withDecay({ velocity: e.velocityX, clamp: [-r.x - offX, r.x - offX] }) : withTiming(clamp(x.value, -r.x - offX, r.x - offX), { duration: MS });
      y.value = inY ? withDecay({ velocity: e.velocityY, clamp: [-r.y - offY, r.y - offY] }) : withTiming(clamp(y.value, -r.y - offY, r.y - offY), { duration: MS });
    },
  });
  const twice = useTapGesture({
    numberOfTaps: 2,
    maxDelay: 240,
    onActivate: (e) => {
      "worklet";
      if (s.value > 1.05) {
        s.value = withTiming(1, { duration: MS });
        x.value = withTiming(0, { duration: MS });
        y.value = withTiming(0, { duration: MS });
        scheduleOnRN(tell, false);
        return;
      }
      const px = e.x - width / 2 - offX;
      const py = e.y - height / 2 - offY;
      const r = reach(DOUBLE);
      s.value = withTiming(DOUBLE, { duration: MS });
      x.value = withTiming(clamp(px - px * DOUBLE, -r.x - offX, r.x - offX), { duration: MS });
      y.value = withTiming(clamp(py - py * DOUBLE, -r.y - offY, r.y - offY), { duration: MS });
      scheduleOnRN(tell, true);
    },
  });
  const tapped = useCallback(
    (px: number, py: number) => {
      if (onTapAt && px >= 0 && px <= 1 && py >= 0 && py <= 1) onTapAt(px, py);
      else onTap?.();
    },
    [onTap, onTapAt],
  );
  const once = useTapGesture({
    enabled: Boolean(onTap ?? onTapAt),
    onActivate: (e) => {
      "worklet";
      const px = (e.x - width / 2 - offX - x.value) / s.value / box.w + 0.5;
      const py = (e.y - height / 2 - offY - y.value) / s.value / box.h + 0.5;
      scheduleOnRN(tapped, px, py);
    },
  });
  const hold = useLongPressGesture({
    enabled: Boolean(onHold),
    minDuration: 260,
    maxDistance: 16,
    onActivate: () => {
      "worklet";
      if (onHold) scheduleOnRN(onHold, true);
    },
    onFinalize: () => {
      "worklet";
      if (onHold) scheduleOnRN(onHold, false);
    },
  });
  const move = useSimultaneousGestures(pinch, pan);
  const taps = useExclusiveGestures(twice, once);
  const gesture = useSimultaneousGestures(move, taps, hold);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value + offX }, { translateY: y.value + offY }, { scale: s.value }] }));
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel} style={{ width, height, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        <Animated.View style={[{ width: box.w, height: box.h, borderRadius: radius.paper / 2, backgroundColor: c.paper, boxShadow: shadow.paper, overflow: "hidden" }, style]}>
          {uri || placeholder ? (
            <Image cachePolicy="memory"
              source={uri ? { uri } : null}
              placeholder={placeholder ? { uri: placeholder } : null}
              placeholderContentFit="fill"
              contentFit="fill"
              transition={0}
              allowDownscaling={!sharp}
              style={{ width: box.w, height: box.h }}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <PaperLines width={box.w} height={box.h} seed={seed} />
          )}
          {overlay ? <View style={{ position: "absolute", left: 0, top: 0, width: box.w, height: box.h }}>{overlay(box, { s, x, y, offX, offY, width, height })}</View> : null}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

export interface PagerItem {
  key: string;
}

/** Pages side by side; the page that is not in view goes back to its fit. */
export function ZoomPager<T extends PagerItem>({
  items,
  index,
  onIndex,
  width,
  height,
  render,
}: {
  items: readonly T[];
  index: number;
  onIndex: (i: number) => void;
  width: number;
  height: number;
  /** Draws one page; hand `onZoomed` and `active` on to `ZoomPaper`. */
  render: (item: T, i: number, more: { active: boolean; onZoomed: (z: boolean) => void }) => ReactNode;
}) {
  const [zoomed, setZoomed] = useState(false);
  const list = useRef<FlatListType<T>>(null);
  const at = useRef(index);
  useEffect(() => {
    // The page was chosen outside (thumbnails), or pages were removed.
    if (at.current === index) return;
    at.current = index;
    setZoomed(false);
    list.current?.scrollToOffset({ offset: index * width, animated: false });
  }, [index, width]);
  const landed = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.max(0, Math.min(items.length - 1, Math.round(e.nativeEvent.contentOffset.x / width)));
    if (i === at.current) return;
    at.current = i;
    onIndex(i);
  };
  return (
    <FlatList
      ref={list as never}
      data={items as T[]}
      horizontal
      pagingEnabled
      scrollEnabled={!zoomed}
      showsHorizontalScrollIndicator={false}
      keyExtractor={(it: T) => it.key}
      getItemLayout={(_d: unknown, i: number) => ({ length: width, offset: width * i, index: i })}
      initialScrollIndex={index}
      initialNumToRender={1}
      maxToRenderPerBatch={2}
      windowSize={3}
      extraData={index}
      onMomentumScrollEnd={landed}
      style={{ width, height }}
      renderItem={({ item, index: i }: { item: T; index: number }) => <>{render(item, i, { active: i === index, onZoomed: setZoomed })}</>}
    />
  );
}
