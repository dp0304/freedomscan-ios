/**
 * The sheets of a collage as they will be printed, live: pictures glide to their new places when the
 * layout changes, can be held and moved, and tapped to be turned, cut or taken out.
 */
import { planCollage, type CollagePlan } from "@freedomscan/studio/compose/collage";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { memo, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, type FlatList as FlatListType } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { usePageUri } from "../../state/docs.ts";
import { Surface, View } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { useTheme } from "../theme.ts";
import { fitBox } from "../zoom.tsx";

export interface CollageItem {
  id: string;
  /** Picture file; null: the page of a document, drawn when it is first needed. */
  uri: string | null;
  width: number;
  height: number;
  docId?: string;
  page?: PageState;
}

export interface CollageLook {
  background: string;
  border: "none" | "hairline" | "paper";
  numbers: boolean;
  pageNumbers: boolean;
}

const GLIDE = 220;
const INSET = 26;

export function CollageBoard({
  items,
  plan,
  look,
  width,
  height,
  at,
  onAt,
  selected,
  onSelect,
  onMove,
}: {
  items: readonly CollageItem[];
  plan: CollagePlan;
  look: CollageLook;
  width: number;
  height: number;
  /** Sheet in view. */
  at: number;
  onAt: (i: number) => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onMove: (id: string, to: number) => void;
}) {
  const { c, shadow } = useTheme();
  const list = useRef<FlatListType<number>>(null);
  const [held, setHeld] = useState(false);
  const sheets = plan.sheets.length;
  const now = useRef(at);
  useEffect(() => {
    if (now.current === at) return;
    now.current = at;
    list.current?.scrollToOffset({ offset: at * width, animated: true });
  }, [at, width]);
  const box = fitBox(plan.widthMm / plan.heightMm, width - INSET * 2, height - 36);
  const k = box.w / plan.widthMm;
  return (
    <FlatList
      keyboardShouldPersistTaps="handled"
      ref={list as never}
      horizontal
      pagingEnabled
      scrollEnabled={!held && sheets > 1}
      data={plan.sheets.map((_, i) => i)}
      keyExtractor={(i) => String(i)}
      extraData={[plan, items, look, selected, held]}
      windowSize={3}
      initialNumToRender={1}
      getItemLayout={(_d, i) => ({ length: width, offset: width * i, index: i })}
      showsHorizontalScrollIndicator={false}
      onMomentumScrollEnd={(e) => {
        const i = Math.round(e.nativeEvent.contentOffset.x / width);
        now.current = i;
        if (i !== at) onAt(i);
      }}
      renderItem={({ item: sheet }) => (
        <Pressable accessible={false} onPress={() => onSelect(null)} style={{ width, height, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: box.w, height: box.h, backgroundColor: look.background, borderRadius: 3, boxShadow: shadow.md }}>
            {(plan.sheets[sheet] ?? []).map((cell) => {
              const item = items[cell.index];
              if (!item) return null;
              return (
                <Cell
                  key={item.id}
                  item={item}
                  index={cell.index}
                  box={{ x: cell.box.x * k, y: cell.box.y * k, w: cell.box.w * k, h: cell.box.h * k }}
                  crop={cell.crop}
                  radius={plan.radiusMm * k}
                  border={look.border}
                  number={look.numbers ? cell.index + 1 : null}
                  on={selected === item.id}
                  many={items.length > 1}
                  onTap={onSelect}
                  onHold={setHeld}
                  over={(x, y) => {
                    const hit = plan.sheets[sheet]?.find((o) => x >= o.box.x * k && x <= (o.box.x + o.box.w) * k && y >= o.box.y * k && y <= (o.box.y + o.box.h) * k);
                    return hit ? hit.index : null;
                  }}
                  onMove={onMove}
                  drop={(x) => {
                    // Let go beside the sheet: the picture goes to the sheet on that side.
                    if (x < -6 && sheet > 0) {
                      onMove(item.id, plan.sheets[sheet - 1]?.at(-1)?.index ?? 0);
                      onAt(sheet - 1);
                    } else if (x > box.w + 6 && sheet < sheets - 1) {
                      onMove(item.id, plan.sheets[sheet + 1]?.[0]?.index ?? items.length - 1);
                      onAt(sheet + 1);
                    }
                  }}
                />
              );
            })}
            {look.pageNumbers ? (
              <Txt v="caption" center color={look.background === "#101828" ? "#FFFFFF" : "#475467"} tabular style={{ position: "absolute", left: 0, right: 0, top: plan.footerY * k, fontSize: Math.max(5, 3.4 * k), lineHeight: Math.max(7, 4.4 * k), letterSpacing: 0 }}>
                {`${sheet + 1} / ${sheets}`}
              </Txt>
            ) : null}
          </View>
          {held && sheet > 0 ? <Edge side="left" color={c.primary} /> : null}
          {held && sheet < sheets - 1 ? <Edge side="right" color={c.primary} /> : null}
        </Pressable>
      )}
    />
  );
}

function Edge({ side, color }: { side: "left" | "right"; color: string }) {
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, [side]: 2, justifyContent: "center" }}>
      <Icon name={side === "left" ? "chevronBack" : "chevron"} size={22} color={color} />
    </View>
  );
}

interface Px {
  x: number;
  y: number;
  w: number;
  h: number;
}

const Cell = memo(function Cell({
  item,
  index,
  box,
  crop,
  radius,
  border,
  number,
  on,
  many,
  onTap,
  onHold,
  over,
  onMove,
  drop,
}: {
  item: CollageItem;
  index: number;
  box: Px;
  crop: boolean;
  radius: number;
  border: CollageLook["border"];
  number: number | null;
  on: boolean;
  many: boolean;
  onTap: (id: string | null) => void;
  onHold: (held: boolean) => void;
  over: (x: number, y: number) => number | null;
  onMove: (id: string, to: number) => void;
  drop: (x: number) => void;
}) {
  const { t } = useApp();
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const drawn = usePageUri(item.docId ?? "", item.uri ? undefined : item.page, "image");
  const uri = item.uri ?? drawn;
  const x = useSharedValue(box.x);
  const y = useSharedValue(box.y);
  const w = useSharedValue(box.w);
  const h = useSharedValue(box.h);
  const held = useSharedValue(false);
  const lift = useSharedValue(0);
  const from = useSharedValue({ x: 0, y: 0, fx: 0, fy: 0 });
  const by = useSharedValue({ x: 0, y: 0 });
  const told = useSharedValue({ x: 0, y: 0 });
  useEffect(() => {
    const d = { duration: reduced ? 0 : GLIDE };
    x.value = withTiming(box.x, d);
    y.value = withTiming(box.y, d);
    w.value = withTiming(box.w, d);
    h.value = withTiming(box.h, d);
  }, [box.x, box.y, box.w, box.h]);

  // The plan changes under the finger: always ask the latest one.
  const live = useRef({ over, onMove, drop, index });
  live.current = { over, onMove, drop, index };
  const moved = useRef<{ x: number; y: number } | null>(null);
  const start = () => {
    moved.current = null;
    onHold(true);
    onTap(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
  };
  const hover = (fx: number, fy: number) => {
    const to = live.current.over(fx, fy);
    if (to === null || to === live.current.index) return;
    // After a move the cells have new shapes: the next one needs a clear way of the finger.
    if (moved.current && Math.hypot(moved.current.x - fx, moved.current.y - fy) < 26) return;
    moved.current = { x: fx, y: fy };
    void Haptics.selectionAsync().catch(() => undefined);
    live.current.onMove(item.id, to);
  };
  const end = (fx: number) => {
    onHold(false);
    live.current.drop(fx);
  };

  const pan = usePanGesture({
    enabled: many,
    activateAfterLongPress: 230,
    maxPointers: 1,
    onActivate: (e) => {
      "worklet";
      from.value = { x: x.value, y: y.value, fx: x.value + e.x, fy: y.value + e.y };
      by.value = { x: 0, y: 0 };
      told.value = { x: -99, y: -99 };
      held.value = true;
      lift.value = withTiming(1, { duration: 140 });
      scheduleOnRN(start);
    },
    onUpdate: (e) => {
      "worklet";
      if (!held.value) return;
      by.value = { x: e.translationX, y: e.translationY };
      if (Math.abs(told.value.x - e.translationX) + Math.abs(told.value.y - e.translationY) < 7) return;
      told.value = { x: e.translationX, y: e.translationY };
      scheduleOnRN(hover, from.value.fx + e.translationX, from.value.fy + e.translationY);
    },
    onFinalize: () => {
      "worklet";
      if (!held.value) return;
      held.value = false;
      const [tx, ty] = [x.value, y.value];
      x.value = from.value.x + by.value.x;
      y.value = from.value.y + by.value.y;
      x.value = withTiming(tx, { duration: GLIDE });
      y.value = withTiming(ty, { duration: GLIDE });
      lift.value = withTiming(0, { duration: GLIDE });
      scheduleOnRN(end, from.value.fx + by.value.x);
    },
  });
  const style = useAnimatedStyle(() => ({
    width: w.value,
    height: h.value,
    zIndex: held.value ? 30 : lift.value > 0 ? 20 : 0,
    transform: [{ translateX: held.value ? from.value.x + by.value.x : x.value }, { translateY: held.value ? from.value.y + by.value.y : y.value }, { scale: 1 + lift.value * 0.04 }],
    opacity: 1 - lift.value * 0.08,
  }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[{ position: "absolute", left: 0, top: 0 }, style]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pi.collage.picture", { n: index + 1 })}
          accessibilityHint={t("pi.collage.hold")}
          accessibilityState={{ selected: on }}
          onPress={() => onTap(on ? null : item.id)}
          style={{ flex: 1, borderRadius: radius, overflow: "hidden", backgroundColor: uri ? undefined : c.bgSecondary, borderWidth: border === "hairline" ? 0.7 : 0, borderColor: "#98A2B3", boxShadow: border === "paper" ? "0 1px 3px rgba(16,24,40,0.28)" : undefined }}
        >
          {uri ? <Image source={{ uri }} style={{ flex: 1 }} contentFit={crop ? "cover" : "fill"} cachePolicy="memory" transition={120} recyclingKey={uri} /> : null}
        </Pressable>
        {on ? <View pointerEvents="none" style={{ position: "absolute", left: -3, top: -3, right: -3, bottom: -3, borderRadius: radius + 4, borderWidth: 3, borderColor: c.primary }} /> : null}
        {number !== null ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: -13, alignItems: "center" }}>
            <Txt v="caption" color="#475467" tabular style={{ fontSize: 8, lineHeight: 11, letterSpacing: 0 }}>
              {String(number)}
            </Txt>
          </View>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
});

/** A small drawing of a plan: what a layout does with exactly these pictures. */
export function PlanDrawing({ plan, height, on }: { plan: CollagePlan; height: number; on: boolean }) {
  const { c } = useTheme();
  const box = fitBox(plan.widthMm / plan.heightMm, height, height);
  const k = box.w / plan.widthMm;
  return (
    <Surface style={{ width: box.w, height: box.h, borderRadius: 3, backgroundColor: c.surface, borderWidth: 1, borderColor: on ? c.primary : c.borderStrong }}>
      {(plan.sheets[0] ?? []).map((cell) => (
        <View key={cell.index} style={{ position: "absolute", left: cell.box.x * k - 1, top: cell.box.y * k - 1, width: Math.max(2, cell.box.w * k), height: Math.max(2, cell.box.h * k), borderRadius: 1.5, backgroundColor: on ? c.accent : c.textTertiary, opacity: on ? 0.78 : 0.5 }} />
      ))}
    </Surface>
  );
}

export { planCollage, type CollagePlan };
