/**
 * A grid whose cards can be dragged into another order: hold a card, move it, the others make room.
 * The grid scrolls by itself near the edges. Only the rows around the visible ones are drawn, so a
 * document with hundreds of pages opens at once.
 */
import * as Haptics from "expo-haptics";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent, type ViewInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { scrollTo, useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useFrameCallback, useScrollOffset, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

type Places = Record<string, number>;

export interface SortGridProps<T> {
  data: readonly T[];
  keyOf: (item: T) => string;
  columns: number;
  /** Width of the scrolling area. */
  width: number;
  cellHeight: number;
  gap?: number;
  /** Space left and right. */
  inset?: number;
  /** Scrolls with the grid, above it. */
  header?: ReactNode;
  bottom?: number;
  /** False: cards can't be dragged (selection, splitting). */
  sortable?: boolean;
  onOrder?: (keys: string[]) => void;
  /** For the line under the bar (`useUnder`). */
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  render: (item: T, index: number) => ReactNode;
}

const EDGE = 110;
const MOVE_MS = 200;

const placesOf = (keys: readonly string[]): Places => Object.fromEntries(keys.map((k, i) => [k, i]));

export function SortGrid<T>({ data, keyOf, columns, width, cellHeight, gap = 12, inset = 16, header, bottom = 24, sortable = true, onOrder, onScroll, render }: SortGridProps<T>) {
  const { height: windowH } = useWindowDimensions();
  const keys = useMemo(() => data.map(keyOf), [data]);
  const cellW = (width - inset * 2 - gap * (columns - 1)) / columns;
  const rowH = cellHeight + gap;
  const rows = Math.ceil(data.length / columns);
  const [headerH, setHeaderH] = useState(0);
  const [viewH, setViewH] = useState(windowH);
  const [row, setRow] = useState(0);

  const ref = useAnimatedRef<Animated.ScrollView>();
  const scroll = useScrollOffset(ref);
  const places = useSharedValue<Places>(placesOf(keys));
  const active = useSharedValue<string | null>(null);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  /** Finger on the screen (y), for scrolling at the edges. */
  const fingerY = useSharedValue(0);
  const viewTop = useSharedValue(0);
  const frame = useRef<ViewInstance>(null);

  // New pages, removed pages, an undo: the cards go where the document has them.
  useEffect(() => {
    places.value = placesOf(keys);
  }, [keys.join("|")]);

  useAnimatedReaction(
    () => Math.floor(Math.max(0, scroll.value - headerH) / rowH),
    (now, before) => {
      if (now !== before) scheduleOnRN(setRow, now);
    },
  );

  const place = (x: number, y: number) => {
    "worklet";
    const col = Math.min(columns - 1, Math.max(0, Math.floor((x + cellW / 2) / (cellW + gap))));
    const r = Math.min(rows - 1, Math.max(0, Math.floor((y + cellHeight / 2) / rowH)));
    return Math.min(keys.length - 1, r * columns + col);
  };
  const reorder = () => {
    "worklet";
    const key = active.value;
    if (key === null) return;
    const from = places.value[key];
    const to = place(dragX.value, dragY.value);
    if (from === undefined || to === from) return;
    const next: Places = {};
    for (const k in places.value) {
      const p = places.value[k] as number;
      if (k === key) next[k] = to;
      else if (from < to && p > from && p <= to) next[k] = p - 1;
      else if (from > to && p >= to && p < from) next[k] = p + 1;
      else next[k] = p;
    }
    places.value = next;
  };

  const contentH = headerH + rows * rowH - gap + bottom;
  // Runs only while a card is held.
  const scroller = useFrameCallback(() => {
    "worklet";
    if (active.value === null) return;
    const y = fingerY.value - viewTop.value;
    const push = y < EDGE ? -(EDGE - y) : y > viewH - EDGE ? y - (viewH - EDGE) : 0;
    if (push === 0) return;
    const max = Math.max(0, contentH - viewH);
    const next = Math.min(max, Math.max(0, scroll.value + push * 0.16));
    const by = next - scroll.value;
    if (Math.abs(by) < 0.5) return;
    scrollTo(ref, 0, next, false);
    dragY.value += by;
    reorder();
  }, false);

  const commit = useCallback(
    (final: Places) => {
      scroller.setActive(false);
      const next = [...keys].sort((a, b) => (final[a] ?? 0) - (final[b] ?? 0));
      if (next.some((k, i) => k !== keys[i])) onOrder?.(next);
    },
    [keys, onOrder],
  );
  const tick = useCallback(() => {
    scroller.setActive(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
  }, []);

  const first = Math.max(0, row - 2) * columns;
  const last = (row + Math.ceil(viewH / rowH) + 3) * columns;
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
      <Animated.ScrollView ref={ref} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ height: Math.max(contentH, 1) }} keyboardShouldPersistTaps="handled">
        <View onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)}>{header}</View>
        <View style={{ position: "absolute", left: inset, right: inset, top: headerH }}>
          {data.map((item, i) =>
            i < first || i >= last ? null : (
              <Cell
                key={keys[i]}
                id={keys[i] as string}
                index={i}
                width={cellW}
                height={cellHeight}
                gap={gap}
                columns={columns}
                sortable={sortable && data.length > 1}
                places={places}
                active={active}
                dragX={dragX}
                dragY={dragY}
                fingerY={fingerY}
                scroll={scroll}
                reorder={reorder}
                tick={tick}
                commit={commit}
              >
                {render(item, i)}
              </Cell>
            ),
          )}
        </View>
      </Animated.ScrollView>
    </View>
  );
}

interface CellProps {
  id: string;
  index: number;
  width: number;
  height: number;
  gap: number;
  columns: number;
  sortable: boolean;
  places: SharedValue<Places>;
  active: SharedValue<string | null>;
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  fingerY: SharedValue<number>;
  scroll: SharedValue<number>;
  reorder: () => void;
  tick: () => void;
  commit: (final: Places) => void;
  children: ReactNode;
}

const Cell = memo(function Cell({ id, index, width, height, gap, columns, sortable, places, active, dragX, dragY, fingerY, scroll, reorder, tick, commit, children }: CellProps) {
  // Laid out where it stands, and moved from there: a screen reader goes by the layout, and with all cards laid out at the
  // corner it read them all as lying on the first.
  const [home] = useState(() => ({ left: (index % columns) * (width + gap), top: Math.floor(index / columns) * (height + gap) }));
  const x = useSharedValue(home.left);
  const y = useSharedValue(home.top);
  const lift = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const startScroll = useSharedValue(0);

  useAnimatedReaction(
    () => places.value[id] ?? index,
    (p, before) => {
      if (active.value === id) return;
      const tx = (p % columns) * (width + gap);
      const ty = Math.floor(p / columns) * (height + gap);
      if (before === null) {
        x.value = tx;
        y.value = ty;
      } else {
        x.value = withTiming(tx, { duration: MOVE_MS });
        y.value = withTiming(ty, { duration: MOVE_MS });
      }
    },
  );

  const pan = usePanGesture({
    enabled: sortable,
    activateAfterLongPress: 240,
    maxPointers: 1,
    onActivate: (e) => {
      "worklet";
      startX.value = x.value;
      startY.value = y.value;
      startScroll.value = scroll.value;
      dragX.value = x.value;
      dragY.value = y.value;
      fingerY.value = e.absoluteY;
      active.value = id;
      lift.value = withTiming(1, { duration: 140 });
      scheduleOnRN(tick);
    },
    onUpdate: (e) => {
      "worklet";
      if (active.value !== id) return;
      dragX.value = startX.value + e.translationX;
      dragY.value = startY.value + e.translationY + (scroll.value - startScroll.value);
      fingerY.value = e.absoluteY;
      reorder();
    },
    onFinalize: () => {
      "worklet";
      if (active.value !== id) return;
      const p = places.value[id] ?? index;
      x.value = dragX.value;
      y.value = dragY.value;
      active.value = null;
      x.value = withTiming((p % columns) * (width + gap), { duration: MOVE_MS });
      y.value = withTiming(Math.floor(p / columns) * (height + gap), { duration: MOVE_MS });
      lift.value = withTiming(0, { duration: MOVE_MS });
      scheduleOnRN(commit, places.value);
    },
  });

  const style = useAnimatedStyle(() => {
    const on = active.value === id;
    return {
      zIndex: on ? 20 : lift.value > 0 ? 10 : 0,
      transform: [{ translateX: (on ? dragX.value : x.value) - home.left }, { translateY: (on ? dragY.value : y.value) - home.top }, { scale: 1 + lift.value * 0.05 }],
    };
  });
  return (
    <GestureDetector gesture={pan}>
      <Animated.View collapsable={false} style={[{ position: "absolute", ...home, width, height }, style]}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
});
