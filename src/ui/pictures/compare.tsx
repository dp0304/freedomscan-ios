/**
 * Before and after on the same picture: a line to drag, left of it the photo as it was. The line
 * stays in view and keeps its size while the picture is zoomed and moved.
 */
import { Image } from "expo-image";
import { useEffect } from "react";
import { View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { Surface } from "../ground.tsx";
import { Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { alpha, camera, onBrand } from "../theme.ts";
import type { PaperView } from "../zoom.tsx";

const KNOB = 44;
const LABELS = 280;

export function Compare({ before, box, view, ready, free, words }: {
  before: string;
  /** Size of the picture at scale 1, and where it is. */
  box: { w: number; h: number };
  view: PaperView;
  /** The result is there: the line comes in from the side. */
  ready: boolean;
  /** Not zoomed: the line can be dragged from anywhere. */
  free: boolean;
  words: { before: string; after: string; label: string };
}) {
  const still = useReducedMotion();
  const split = useSharedValue(1);
  useEffect(() => {
    if (ready) split.value = still ? 0.5 : withDelay(120, withTiming(0.5, { duration: 700, easing: Easing.inOut(Easing.cubic) }));
  }, [ready]);
  const at = useDerivedValue(() => {
    const s = view.s.value;
    const left = view.width / 2 + view.offX + view.x.value - (box.w * s) / 2;
    const top = view.height / 2 + view.offY + view.y.value - (box.h * s) / 2;
    const from = Math.max(0, left);
    const to = Math.min(view.width, left + box.w * s);
    const up = Math.max(0, top);
    const down = Math.min(view.height, top + box.h * s);
    return { x: (from + (to - from) * split.value - left) / s, y: ((up + down) / 2 - top) / s, top: (up - top) / s, span: Math.max(1, to - from), k: 1 / s };
  });
  const move = (dx: number) => {
    "worklet";
    split.value = Math.min(1, Math.max(0, split.value + dx / at.value.span));
  };
  const anywhere = usePanGesture({
    enabled: free && ready,
    maxPointers: 1,
    minDistance: 8,
    onUpdate: (e) => {
      "worklet";
      move(e.changeX);
    },
  });
  const knob = usePanGesture({
    enabled: ready,
    maxPointers: 1,
    minDistance: 1,
    onUpdate: (e) => {
      "worklet";
      move(e.changeX);
    },
  });
  const clip = useAnimatedStyle(() => ({ width: at.value.x }));
  const line = useAnimatedStyle(() => ({ opacity: ready ? 1 : 0, transform: [{ translateX: at.value.x - 1 }, { scaleX: at.value.k }] }));
  const grip = useAnimatedStyle(() => ({ opacity: ready ? 1 : 0, transform: [{ translateX: at.value.x - KNOB / 2 }, { translateY: at.value.y - KNOB / 2 }, { scale: at.value.k }] }));
  const names = useAnimatedStyle(() => ({ opacity: ready ? 1 : 0, transform: [{ translateX: at.value.x - LABELS / 2 }, { translateY: at.value.top + 10 * at.value.k - 13 * (1 - at.value.k) }, { scale: at.value.k }] }));
  return (
    <GestureDetector gesture={anywhere}>
      <View collapsable={false} style={{ width: box.w, height: box.h }}>
        <Animated.View style={[{ position: "absolute", left: 0, top: 0, height: box.h, overflow: "hidden" }, clip]}>
          <Image source={{ uri: before }} cachePolicy="memory" contentFit="fill" allowDownscaling={false} style={{ width: box.w, height: box.h }} accessibilityIgnoresInvertColors />
        </Animated.View>
        <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, width: 2, height: box.h, backgroundColor: "#FFFFFF", boxShadow: "0 0 6px rgba(16,24,40,0.45)" }, line]} />
        <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, width: LABELS, height: 26, flexDirection: "row" }, names]}>
          <View style={{ flex: 1, alignItems: "flex-end", paddingRight: 10 }}>
            <Name text={words.before} />
          </View>
          <View style={{ flex: 1, alignItems: "flex-start", paddingLeft: 10 }}>
            <Name text={words.after} />
          </View>
        </Animated.View>
        <GestureDetector gesture={knob}>
          <Animated.View
            collapsable={false}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={words.label}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={(e) => {
              split.value = withTiming(Math.min(1, Math.max(0, split.value + (e.nativeEvent.actionName === "increment" ? 0.25 : -0.25))));
            }}
            hitSlop={12}
            style={[{ position: "absolute", left: 0, top: 0, width: KNOB, height: KNOB, alignItems: "center", justifyContent: "center" }, grip]}
          >
            <Surface style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0 2px 8px rgba(16,24,40,0.32)" }}>
              <Svg width={22} height={14} viewBox="0 0 22 14">
                <Path d="M7 2 L2 7 L7 12 M15 2 L20 7 L15 12" stroke={onBrand} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              </Svg>
            </Surface>
          </Animated.View>
        </GestureDetector>
      </View>
    </GestureDetector>
  );
}

function Name({ text }: { text: string }) {
  return (
    <View style={{ height: 26, borderRadius: 13, paddingHorizontal: 10, justifyContent: "center", backgroundColor: alpha(camera.panel, 0.76) }}>
      <Txt v="caption" lines={1} color="#FFFFFF" style={{ letterSpacing: 0, fontWeight: "600" }}>
        {text}
      </Txt>
    </View>
  );
}
