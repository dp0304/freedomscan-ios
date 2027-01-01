/** Two states of the same picture with a line to pull over them: left before, right after. */
import * as Haptics from "expo-haptics";
import { useEffect } from "react";
import { Image, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";
import { ActivityIndicator, Surface } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { Txt } from "./kit.tsx";
import { isReducedMotion } from "./motion.ts";
import { alpha, camera, onCamera, radius, useTheme } from "./theme.ts";

const EDGE = 26;
// The app's curve (`ease` in motion.ts) once more: Reanimated throws on easings of React Native.
const ease = Easing.bezier(0.2, 0, 0, 1);

export function Compare({ before, after, width, height, labels, busy }: { before: string | null; after: string | null; width: number; height: number; labels: readonly [string, string]; busy?: boolean }) {
  const { c, shadow } = useTheme();
  const x = useSharedValue(width / 2);
  const from = useSharedValue(0);
  useEffect(() => {
    x.value = width / 2;
  }, [width]);
  const both = Boolean(before && after);
  // Shows once that the line can be moved.
  useEffect(() => {
    if (!both || isReducedMotion()) return;
    x.value = withDelay(250, withSequence(withTiming(width * 0.36, { duration: 320, easing: ease }), withTiming(width * 0.62, { duration: 420, easing: ease }), withTiming(width / 2, { duration: 320, easing: ease })));
  }, [both]);
  const step = (d: number) => {
    x.value = withTiming(Math.min(width - EDGE, Math.max(EDGE, x.value + d)), { duration: 160 });
    void Haptics.selectionAsync().catch(() => undefined);
  };
  const pan = usePanGesture({
    minDistance: 0,
    onActivate: (e) => {
      "worklet";
      from.value = x.value;
      // A touch away from the line brings the line there.
      if (Math.abs(e.x - x.value) > 44) from.value = e.x - e.translationX;
    },
    onUpdate: (e) => {
      "worklet";
      x.value = Math.min(width - EDGE, Math.max(EDGE, from.value + e.translationX));
    },
  });
  const left = useAnimatedStyle(() => ({ width: x.value }));
  const line = useAnimatedStyle(() => ({ transform: [{ translateX: x.value - 22 }] }));
  const pic = (uri: string | null) => (uri ? <Image source={{ uri }} style={{ width, height }} resizeMode="cover" accessibilityIgnoresInvertColors fadeDuration={0} /> : null);
  return (
    <Surface style={{ width, height, borderRadius: radius.card, backgroundColor: c.paper, boxShadow: shadow.paper }}>
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`${labels[0]}, ${labels[1]}`}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(e) => step(e.nativeEvent.actionName === "increment" ? width / 5 : -width / 5)}
          style={{ width, height, borderRadius: radius.card, overflow: "hidden" }}
        >
          {pic(after ?? before)}
          {both ? (
            <>
              <Animated.View style={[{ position: "absolute", left: 0, top: 0, bottom: 0, overflow: "hidden" }, left]}>{pic(before)}</Animated.View>
              <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, bottom: 0, width: 44, alignItems: "center", justifyContent: "center" }, line]}>
                <View style={{ position: "absolute", top: 0, bottom: 0, width: 2.5, backgroundColor: c.accent }} />
                <View style={{ width: 38, height: 38, borderRadius: 19, flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: c.accent, boxShadow: shadow.md }}>
                  <Icon name="left" size={18} color={c.onAccent} />
                  <View style={{ width: 0 }} />
                  <Icon name="right" size={18} color={c.onAccent} />
                </View>
              </Animated.View>
            </>
          ) : null}
          {both ? labels.map((l, i) => <Tag key={l} text={l} right={i === 1} />) : null}
          {busy ? (
            <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", backgroundColor: alpha("#FFFFFF", 0.4) }]}>
              <Surface style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, boxShadow: shadow.sm }}>
                <ActivityIndicator color={c.primary} />
              </Surface>
            </View>
          ) : null}
        </View>
      </GestureDetector>
    </Surface>
  );
}

function Tag({ text, right }: { text: string; right: boolean }) {
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 12, [right ? "right" : "left"]: 12, borderRadius: 11, paddingHorizontal: 9, minHeight: 22, justifyContent: "center", backgroundColor: alpha(camera.panel, 0.7) }}>
      <Txt v="caption" color={onCamera} style={{ fontWeight: "600", letterSpacing: 0 }}>
        {text}
      </Txt>
    </View>
  );
}
