/**
 * Press feedback (spec › Motion): iOS scales to 0.97 (cards, tiles, buttons) or highlights (list rows);
 * Android uses the Material ripple. Reduced motion: no scale.
 */
import { useRef, useState, type ReactNode } from "react";
import { Animated, Platform, Pressable, type AccessibilityActionEvent, type GestureResponderEvent, type Insets, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import { duration, ease, pressScale, useReducedMotion } from "./motion.ts";
import { boxed, Ground } from "./ground.tsx";
import { themeFor, useTheme, type Ground as GroundName } from "./theme.ts";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type Feedback = "scale" | "highlight" | "none";

export interface PressProps extends Omit<PressableProps, "style" | "children" | "hitSlop"> {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** iOS idiom. Android always ripples unless `ripple={false}`. */
  feedback?: Feedback;
  /** Scale on Android too (hero buttons such as the scan button). */
  scaleOnAndroid?: boolean;
  ripple?: boolean | "borderless";
  /** Pressed background for `feedback="highlight"` (iOS). */
  highlightColor?: string;
  hitSlop?: number | Insets;
  /** What its background makes of the ground: "surface" for a card, a pale tint or paper. */
  ground?: GroundName | undefined;
}

/** A button inside a row or a card is out of VoiceOver's reach, and nobody finds a long press by ear: the row offers them as its actions. */
export const spokenActions = (actions: readonly { label: string; run: () => void }[]): Pick<PressableProps, "accessibilityActions" | "onAccessibilityAction"> => ({
  accessibilityActions: actions.map((a) => ({ name: a.label, label: a.label })),
  onAccessibilityAction: (e: AccessibilityActionEvent) => actions.find((a) => a.label === e.nativeEvent.actionName)?.run(),
});

export function Press({ children, style, feedback = "scale", scaleOnAndroid, ripple = true, highlightColor, onPressIn, onPressOut, ground, ...rest }: PressProps) {
  const outer = useTheme();
  const own = ground && ground !== outer.ground ? themeFor(outer.scheme, ground) : outer;
  const fx = own.fx;
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const [pressed, setPressed] = useState(false);
  const scales = feedback === "scale" && !reduced && (Platform.OS === "ios" || scaleOnAndroid === true);
  const highlights = feedback === "highlight" && Platform.OS === "ios";
  const to = (v: number, ms: number) => Animated.timing(scale, { toValue: v, duration: ms, easing: ease, useNativeDriver: true }).start();
  const androidRipple =
    Platform.OS === "android" && ripple ? { color: fx.ripple, borderless: ripple === "borderless", foreground: ripple !== "borderless" } : undefined;
  return (
    <AnimatedPressable
      {...rest}
      android_ripple={androidRipple}
      onPressIn={(e: GestureResponderEvent) => {
        if (scales) to(pressScale, duration.micro);
        if (highlights) setPressed(true);
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        if (scales) to(1, duration.normal);
        if (highlights) setPressed(false);
        onPressOut?.(e);
      }}
      style={[boxed(own, style), highlights && pressed ? { backgroundColor: highlightColor ?? fx.pressed } : null, scales ? { transform: [{ scale }] } : null]}
    >
      {ground ? <Ground on={ground}>{children}</Ground> : children}
    </AnimatedPressable>
  );
}
