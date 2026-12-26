/**
 * Motion (spec › Motion): micro 120 ms, normal 200 ms, panel 300 ms; exits at ~70 %.
 * Reduced motion: durations drop to fades only and the press scale is 1.
 */
import { motion } from "@freedomscan/ui/tokens";
import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Easing } from "react-native";
import { useReducedMotion as settingAtStart } from "react-native-reanimated";

// Known at once: the system's answer below comes after the first screen has been drawn, and that screen moved.
let reduced = settingAtStart();
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  if (v === reduced) return;
  reduced = v;
  listeners.forEach((l) => l());
};
void AccessibilityInfo.isReduceMotionEnabled()
  .then(set)
  .catch(() => undefined);
AccessibilityInfo.addEventListener("reduceMotionChanged", set);

/** True when the user asked the system to reduce motion. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => reduced,
  );
}

export const isReducedMotion = () => reduced;

/** `--fs-ease` / `--fs-ease-exit` as RN easings. */
export const ease = Easing.bezier(0.2, 0, 0, 1);
export const easeExit = Easing.bezier(0.3, 0, 1, 1);
export const duration = motion.duration;
export const pressScale = motion.pressScale;
