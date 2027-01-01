/** The camera's dial: words that slide under a fixed mark; the one in the middle is chosen. */
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { Text } from "../ground.tsx";
import { isReducedMotion } from "../motion.ts";
import { alpha, camera, DARK_THEME, onCamera, textStyle } from "../theme.ts";

export const DIAL_H = 46;

export function Dial<T extends string>({ stops, value, onChange, width, label }: { stops: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void; width: number; label: string }) {
  const list = useRef<ScrollViewInstance>(null);
  const boxes = useRef(new Map<T, number>());
  const [offsets, setOffsets] = useState<number[]>([]);
  const [near, setNear] = useState(value);
  /** A finger turns the dial; otherwise it runs to a chosen stop and nothing in between counts. */
  const byHand = useRef(false);
  const settling = useRef<ReturnType<typeof setTimeout> | null>(null);

  const measured = (id: T, x: number, w: number) => {
    boxes.current.set(id, Math.max(0, x + w / 2 - width / 2));
    if (stops.every((s) => boxes.current.has(s.id))) setOffsets(stops.map((s) => boxes.current.get(s.id)!));
  };
  const placed = useRef(false);
  /** Out of sight until the chosen word stands under the mark. */
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (offsets.length !== stops.length) return;
    const i = stops.findIndex((s) => s.id === value);
    if (i < 0) return;
    setNear(value);
    list.current?.scrollTo({ x: offsets[i], animated: placed.current && !isReducedMotion() });
    if (placed.current) return;
    placed.current = true;
    requestAnimationFrame(() => setReady(true));
  }, [value, offsets]);

  const nearest = (x: number): T => {
    let best = 0;
    offsets.forEach((o, i) => {
      if (Math.abs(o - x) < Math.abs(offsets[best]! - x)) best = i;
    });
    return stops[best]!.id;
  };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!byHand.current || offsets.length === 0) return;
    const id = nearest(e.nativeEvent.contentOffset.x);
    if (id === near) return;
    setNear(id);
    void Haptics.selectionAsync().catch(() => undefined);
  };
  const settle = (x: number) => {
    if (!byHand.current || offsets.length === 0) return;
    byHand.current = false;
    const id = nearest(x);
    if (id !== value) onChange(id);
  };

  return (
    <View style={{ height: DIAL_H }}>
      <ScrollView
        ref={list}
        horizontal
        accessibilityRole="tablist"
        accessibilityLabel={label}
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToOffsets={offsets}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onScrollBeginDrag={() => {
          byHand.current = true;
          if (settling.current) clearTimeout(settling.current);
        }}
        onScrollEndDrag={(e) => {
          // Let go without a push: no momentum follows and nothing else would tell.
          const x = e.nativeEvent.contentOffset.x;
          settling.current = setTimeout(() => settle(x), 160);
        }}
        onMomentumScrollBegin={() => {
          if (settling.current) clearTimeout(settling.current);
        }}
        onMomentumScrollEnd={(e) => settle(e.nativeEvent.contentOffset.x)}
        style={{ opacity: ready ? 1 : 0 }}
        contentContainerStyle={{ paddingHorizontal: width / 2, alignItems: "center" }}
      >
        {stops.map((s) => {
          const on = s.id === near;
          return (
            <Pressable
              key={s.id}
              accessibilityRole="tab"
              accessibilityLabel={s.label}
              accessibilityState={{ selected: s.id === value }}
              onPress={() => {
                byHand.current = false;
                setNear(s.id);
                if (s.id !== value) onChange(s.id);
              }}
              onLayout={(e) => measured(s.id, e.nativeEvent.layout.x, e.nativeEvent.layout.width)}
              style={{ height: DIAL_H, paddingHorizontal: 13, justifyContent: "center", paddingBottom: 6 }}
            >
              <Text numberOfLines={1} style={[textStyle("subhead"), { color: on ? onCamera : alpha(onCamera, 0.62), fontWeight: on ? "700" : "500" }]}>
                {s.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 44, backgroundImage: `linear-gradient(90deg, ${camera.background}, transparent)` }} />
      <View pointerEvents="none" style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 44, backgroundImage: `linear-gradient(270deg, ${camera.background}, transparent)` }} />
      <View pointerEvents="none" style={{ position: "absolute", left: width / 2 - 9, bottom: 3, width: 18, height: 3, borderRadius: 2, backgroundColor: DARK_THEME.c.accent }} />
    </View>
  );
}
