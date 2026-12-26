/**
 * A list whose cards can be dragged into another order: hold a card, move it, the others make room. Like `SortGrid`, for
 * cards that are as high as what stands in them, and short lists (every card is drawn).
 */
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent, type ViewInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { scrollTo, useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useFrameCallback, useScrollOffset, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { cardRadius, useTheme } from "../theme.ts";

type Numbers = Record<string, number>;

const EDGE = 110;
const MOVE_MS = 200;
const HOLD_MS = 240;

const placesOf = (keys: readonly string[]): Numbers => Object.fromEntries(keys.map((k, i) => [k, i]));

/** Where a card begins when the cards stand in this order. */
function topOf(id: string, places: Numbers, heights: Numbers, gap: number): number {
  "worklet";
  const at = places[id] ?? 0;
  let y = 0;
  for (const k in places) if ((places[k] ?? 0) < at) y += (heights[k] ?? 0) + gap;
  return y;
}

export function SortList<T>({
  data,
  keyOf,
  gap = 12,
  inset = 16,
  header,
  footer,
  bottom = 24,
  onOrder,
  onScroll,
  render,
}: {
  data: readonly T[];
  keyOf: (item: T) => string;
  gap?: number;
  /** Space left and right. */
  inset?: number;
  /** They scroll with the cards. */
  header?: ReactNode;
  footer?: ReactNode;
  bottom?: number;
  onOrder: (keys: string[]) => void;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  render: (item: T, index: number) => ReactNode;
}) {
  const { height: windowH } = useWindowDimensions();
  const keys = useMemo(() => data.map(keyOf), [data]);
  const [high, setHigh] = useState<Numbers>({});
  const [headerH, setHeaderH] = useState(0);
  const [footerH, setFooterH] = useState(0);
  const [viewH, setViewH] = useState(windowH);

  const ref = useAnimatedRef<Animated.ScrollView>();
  const scroll = useScrollOffset(ref);
  const places = useSharedValue<Numbers>(placesOf(keys));
  const heights = useSharedValue<Numbers>({});
  const active = useSharedValue<string | null>(null);
  const dragY = useSharedValue(0);
  /** Finger on the screen, for scrolling at the edges. */
  const fingerY = useSharedValue(0);
  const viewTop = useSharedValue(0);
  const frame = useRef<ViewInstance>(null);

  // A new rule, a deleted one, an undo: the cards go where they belong.
  useEffect(() => {
    places.value = placesOf(keys);
  }, [keys.join("|")]);

  const measured = useCallback((id: string, h: number) => setHigh((now) => (Math.abs((now[id] ?? 0) - h) < 0.5 ? now : { ...now, [id]: h })), []);
  useEffect(() => {
    heights.value = high;
  }, [high]);
  const ready = keys.every((k) => high[k] !== undefined);
  const tops = keys.map((_k, i) => keys.slice(0, i).reduce((sum, k) => sum + (high[k] ?? 0) + gap, 0));
  const listH = keys.length > 0 ? tops[keys.length - 1]! + (high[keys[keys.length - 1]!] ?? 0) : 0;
  const contentH = headerH + listH + footerH + bottom;

  const reorder = () => {
    "worklet";
    const id = active.value;
    if (id === null) return;
    const from = places.value[id];
    if (from === undefined) return;
    const middle = dragY.value + (heights.value[id] ?? 0) / 2;
    // The others in their order, as if this one were not there: it goes behind every card whose middle it has passed.
    const others = Object.keys(places.value)
      .filter((k) => k !== id)
      .sort((a, b) => (places.value[a] ?? 0) - (places.value[b] ?? 0));
    let y = 0;
    let to = 0;
    for (const k of others) {
      const h = heights.value[k] ?? 0;
      if (middle > y + h / 2 + (to >= from ? gap : 0)) to++;
      else break;
      y += h + gap;
    }
    if (to === from) return;
    const next: Numbers = {};
    others.splice(to, 0, id);
    for (let i = 0; i < others.length; i++) next[others[i] as string] = i;
    places.value = next;
  };

  // Runs only while a card is held.
  const scroller = useFrameCallback(() => {
    "worklet";
    if (active.value === null) return;
    const y = fingerY.value - viewTop.value;
    const push = y < EDGE ? -(EDGE - y) : y > viewH - EDGE ? y - (viewH - EDGE) : 0;
    if (push === 0) return;
    const next = Math.min(Math.max(0, contentH - viewH), Math.max(0, scroll.value + push * 0.16));
    const by = next - scroll.value;
    if (Math.abs(by) < 0.5) return;
    scrollTo(ref, 0, next, false);
    dragY.value += by;
    reorder();
  }, false);

  const commit = useCallback(
    (final: Numbers) => {
      scroller.setActive(false);
      const next = [...keys].sort((a, b) => (final[a] ?? 0) - (final[b] ?? 0));
      if (next.some((k, i) => k !== keys[i])) onOrder(next);
    },
    [keys, onOrder],
  );
  const tick = useCallback(() => {
    scroller.setActive(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
  }, []);

  return (
    <View
      ref={frame}
      style={{ flex: 1 }}
      onLayout={(e) => {
        setViewH(e.nativeEvent.layout.height);
        frame.current?.measureInWindow((_x, y) => {
          viewTop.value = y;
        });
      }}
    >
      <Animated.ScrollView ref={ref} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingHorizontal: inset, paddingBottom: bottom }}>
        <View onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)}>{header}</View>
        <View style={{ height: listH, opacity: ready ? 1 : 0 }}>
          {data.map((item, i) => (
            <Card key={keys[i]} id={keys[i] as string} index={i} top={tops[i]!} gap={gap} ready={ready} sortable={data.length > 1} places={places} heights={heights} active={active} dragY={dragY} fingerY={fingerY} scroll={scroll} reorder={reorder} tick={tick} commit={commit} onHeight={measured}>
              {render(item, i)}
            </Card>
          ))}
        </View>
        <View onLayout={(e) => setFooterH(e.nativeEvent.layout.height)}>{footer}</View>
      </Animated.ScrollView>
    </View>
  );
}

function Card({
  id,
  index,
  top,
  gap,
  ready,
  sortable,
  places,
  heights,
  active,
  dragY,
  fingerY,
  scroll,
  reorder,
  tick,
  commit,
  onHeight,
  children,
}: {
  id: string;
  index: number;
  /** Where it begins. */
  top: number;
  gap: number;
  /** All are measured: from now on they slide to their places. */
  ready: boolean;
  sortable: boolean;
  places: SharedValue<Numbers>;
  heights: SharedValue<Numbers>;
  active: SharedValue<string | null>;
  dragY: SharedValue<number>;
  fingerY: SharedValue<number>;
  scroll: SharedValue<number>;
  reorder: () => void;
  tick: () => void;
  commit: (final: Numbers) => void;
  onHeight: (id: string, h: number) => void;
  children: ReactNode;
}) {
  const { shadow } = useTheme();
  const y = useSharedValue(top);
  const lift = useSharedValue(0);
  const startY = useSharedValue(0);
  const startScroll = useSharedValue(0);

  useAnimatedReaction(
    () => (places.value[id] === undefined ? index * gap : topOf(id, places.value, heights.value, gap)),
    (now, before) => {
      if (active.value === id) return;
      y.value = before === null || !ready ? now : withTiming(now, { duration: MOVE_MS });
    },
  );

  const pan = usePanGesture({
    enabled: sortable,
    activateAfterLongPress: HOLD_MS,
    maxPointers: 1,
    onActivate: (e) => {
      "worklet";
      startY.value = y.value;
      startScroll.value = scroll.value;
      dragY.value = y.value;
      fingerY.value = e.absoluteY;
      active.value = id;
      lift.value = withTiming(1, { duration: 140 });
      scheduleOnRN(tick);
    },
    onUpdate: (e) => {
      "worklet";
      if (active.value !== id) return;
      dragY.value = startY.value + e.translationY + (scroll.value - startScroll.value);
      fingerY.value = e.absoluteY;
      reorder();
    },
    onFinalize: () => {
      "worklet";
      if (active.value !== id) return;
      y.value = dragY.value;
      active.value = null;
      y.value = withTiming(topOf(id, places.value, heights.value, gap), { duration: MOVE_MS });
      lift.value = withTiming(0, { duration: MOVE_MS });
      scheduleOnRN(commit, places.value);
    },
  });

  const style = useAnimatedStyle(() => {
    const on = active.value === id;
    // `top` and no transform: a screen reader reads the cards in the order they are laid out in, and here the order says something.
    return { top: on ? dragY.value : y.value, zIndex: on ? 20 : lift.value > 0 ? 10 : 0, transform: [{ scale: 1 + lift.value * 0.025 }] };
  });
  const raised = useAnimatedStyle(() => ({ opacity: lift.value }));
  return (
    <Animated.View style={[{ position: "absolute", left: 0, right: 0 }, style]}>
      {/* A white card over a white card: what is held throws a shadow. */}
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: cardRadius, boxShadow: shadow.lg, pointerEvents: "none" }, raised]} />
      <GestureDetector gesture={pan}>
        <View collapsable={false} onLayout={(e) => onHeight(id, e.nativeEvent.layout.height)}>
          {children}
        </View>
      </GestureDetector>
    </Animated.View>
  );
}
