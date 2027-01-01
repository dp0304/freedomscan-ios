/**
 * The finished ID photo, moved by hand: one finger drags the person, two make them larger. The lines
 * show where the top of the head, the chin and the eyes should be; they stand beside the photo, so
 * nothing lies over the face.
 */
import { Image } from "expo-image";
import { useEffect } from "react";
import { StyleSheet } from "react-native";
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from "react-native-gesture-handler";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { Frame, Move, OfficialLines } from "../../lib/pictures/id-photo.ts";
import { Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { View } from "../ground.tsx";
import { useTheme } from "../theme.ts";

const MIN = 0.4;
const MAX = 4;

export function FrameCard({
  picture,
  from,
  move,
  tilt,
  width,
  height,
  background,
  lines,
  words,
  good,
  onMove,
  onTouch,
  label,
}: {
  picture: { uri: string; width: number; height: number };
  /** The part of the picture shown when nothing is moved. */
  from: Frame;
  move: Move;
  tilt: number;
  width: number;
  height: number;
  background: string;
  lines: OfficialLines | null;
  words: { crown: string; chin: string; eyes: string };
  /** The head fits the lines. */
  good: boolean;
  onMove: (m: Move) => void;
  onTouch?: (on: boolean) => void;
  label: string;
}) {
  const { c, shadow } = useTheme();
  const still = useReducedMotion();
  const x = useSharedValue(move.dx * width);
  const y = useSharedValue(move.dy * height);
  const s = useSharedValue(move.scale);
  const fingers = useSharedValue(0);
  // Moved by a button: glides there. After one's own fingers the values are the same already.
  useEffect(() => {
    const at = { duration: still ? 0 : 240 };
    x.value = withTiming(move.dx * width, at);
    y.value = withTiming(move.dy * height, at);
    s.value = withTiming(move.scale, at);
  }, [move.dx, move.dy, move.scale, width, height]);

  const done = (dx: number, dy: number, scale: number) => {
    onTouch?.(false);
    onMove({ dx: dx / width, dy: dy / height, scale });
  };
  const touched = () => onTouch?.(true);
  const begin = () => {
    "worklet";
    if (fingers.value === 0) scheduleOnRN(touched);
    fingers.value += 1;
    cancelAnimation(x);
    cancelAnimation(y);
    cancelAnimation(s);
  };
  const end = () => {
    "worklet";
    if (fingers.value <= 0) return;
    fingers.value -= 1;
    if (fingers.value === 0) scheduleOnRN(done, x.value, y.value, s.value);
  };
  const on = useSharedValue({ pan: false, pinch: false });
  const pan = usePanGesture({
    maxPointers: 2,
    minDistance: 2,
    onActivate: () => {
      "worklet";
      on.value = { pan: true, pinch: on.value.pinch };
      begin();
    },
    onUpdate: (e) => {
      "worklet";
      x.value = Math.max(-width * 1.2, Math.min(width * 1.2, x.value + e.changeX));
      y.value = Math.max(-height * 1.2, Math.min(height * 1.2, y.value + e.changeY));
    },
    onFinalize: () => {
      "worklet";
      if (!on.value.pan) return;
      on.value = { pan: false, pinch: on.value.pinch };
      end();
    },
  });
  const pinch = usePinchGesture({
    onActivate: () => {
      "worklet";
      on.value = { pan: on.value.pan, pinch: true };
      begin();
    },
    onUpdate: (e) => {
      "worklet";
      const next = Math.max(MIN, Math.min(MAX, s.value * e.scaleChange));
      const k = next / s.value;
      const fx = e.focalX - width / 2;
      const fy = e.focalY - height / 2;
      x.value = fx - (fx - x.value) * k;
      y.value = fy - (fy - y.value) * k;
      s.value = next;
    },
    onFinalize: () => {
      "worklet";
      if (!on.value.pinch) return;
      on.value = { pan: on.value.pan, pinch: false };
      end();
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: s.value }] }));

  const pw = width / from.w;
  const ph = height / from.h;
  const ink = good ? c.success : c.warning;
  return (
    <View style={{ width, height }}>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} accessible accessibilityRole="image" accessibilityLabel={label} style={{ width, height, overflow: "hidden", backgroundColor: background, boxShadow: shadow.paper }}>
          <Animated.View style={[{ width, height }, style]}>
            <View style={{ width, height, transform: [{ rotate: `${tilt}deg` }] }}>
              <Image source={{ uri: picture.uri }} cachePolicy="memory" contentFit="fill" transition={still ? 0 : 160} style={{ position: "absolute", left: -from.x * pw, top: -from.y * ph, width: pw, height: ph }} />
            </View>
          </Animated.View>
          {lines ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Across y={lines.crown * height} />
              <Across y={lines.chinMin * height} />
              <Across y={lines.chinMax * height} />
              {lines.eyes ? <View style={{ position: "absolute", left: 0, right: 0, top: lines.eyes.top * height, height: (lines.eyes.bottom - lines.eyes.top) * height, backgroundColor: "rgba(255,255,255,0.16)" }} /> : null}
              <View style={{ position: "absolute", left: width / 2 - 0.5, top: 0, height: 12, width: 1.5, backgroundColor: "rgba(16,24,40,0.55)" }} />
              <View style={{ position: "absolute", left: width / 2 - 0.5, bottom: 0, height: 12, width: 1.5, backgroundColor: "rgba(16,24,40,0.55)" }} />
            </View>
          ) : null}
        </View>
      </GestureDetector>
      {lines ? (
        <>
          <Beside y={lines.crown * height} text={words.crown} color={ink} />
          <Band top={lines.chinMin * height} bottom={lines.chinMax * height} text={words.chin} color={ink} />
          {lines.eyes ? <Band top={lines.eyes.top * height} bottom={lines.eyes.bottom * height} text={words.eyes} color={ink} right width={width} /> : null}
        </>
      ) : null}
    </View>
  );
}

/** A thin line that shows on pale and on dark ground. */
function Across({ y }: { y: number }) {
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: y - 1, height: 2 }}>
      <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.85)" }} />
      <View style={{ height: 1, backgroundColor: "rgba(16,24,40,0.45)" }} />
    </View>
  );
}

function Beside({ y, text, color }: { y: number; text: string; color: string }) {
  return (
    <View pointerEvents="none" style={{ position: "absolute", right: "100%", top: y - 10, height: 20, flexDirection: "row", alignItems: "center", gap: 5 }}>
      <Txt v="caption" lines={1} color={color} weight="600">
        {text}
      </Txt>
      <View style={{ width: 12, height: 2, borderRadius: 1, backgroundColor: color }} />
    </View>
  );
}

/** Where something may lie: from here to there. */
function Band({ top, bottom, text, color, right, width = 0 }: { top: number; bottom: number; text: string; color: string; right?: boolean; width?: number }) {
  const h = Math.max(4, bottom - top);
  return (
    <View pointerEvents="none" style={{ position: "absolute", ...(right ? { left: width } : { right: "100%" as const }), top: top + h / 2 - 12, height: 24, flexDirection: right ? "row-reverse" : "row", alignItems: "center", gap: 5 }}>
      <Txt v="caption" lines={1} color={color} weight="600">
        {text}
      </Txt>
      <View style={{ width: 12, height: h, borderColor: color, borderTopWidth: 2, borderBottomWidth: 2, ...(right ? { borderRightWidth: 2 } : { borderLeftWidth: 2 }) }} />
    </View>
  );
}
