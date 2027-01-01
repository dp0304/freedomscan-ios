/**
 * Android's own buttons at the bottom (or the line of the gestures): dark on a pale screen, light where the app has a
 * dark bar of its own there. The status bar at the top is expo-status-bar's.
 */
import { useIsFocused } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { systemButtons } from "../native/entry.ts";
import { useTheme } from "./theme.ts";

let bars = 0;
const listeners = new Set<() => void>();
const add = (n: number) => {
  bars += n;
  for (const fn of listeners) fn();
};

/** For what fills the bottom of the screen with a dark colour. Under another screen it does not count. */
export function useDarkBottom(there = true): void {
  const front = useIsFocused() && there;
  useEffect(() => {
    if (!front) return;
    add(1);
    return () => add(-1);
  }, [front]);
}

/** Once, at the root. */
export function SystemButtons() {
  const { scheme } = useTheme();
  const bar = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => bars > 0,
  );
  useEffect(() => systemButtons(scheme === "light" && !bar, !bar), [scheme, bar]);
  return null;
}
