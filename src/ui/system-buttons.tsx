/**
 * What the system draws over the app. Android's own buttons at the bottom (or the line of the gestures): dark on a pale
 * screen, light where the app has a dark bar of its own there. The status bar at the top: expo-status-bar's on Android;
 * on iOS every screen of the stack decides for itself, and without a word from it the phone's own mode does.
 */
import { useIsFocused, useNavigation } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { systemButtons } from "../native/entry.ts";
import { useApp } from "../state/app.tsx";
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

/** The option of a screen for a status bar that can be read on the ground of this mode. */
export function statusSigns(scheme: "light" | "dark"): { statusBarStyle?: "light" | "dark" } {
  return Platform.OS === "ios" ? { statusBarStyle: scheme === "dark" ? "light" : "dark" } : {};
}

/** How many dark parts a screen has: a camera can open inside an editor, and the editor stays dark after it. */
const lit = new WeakMap<object, number>();

/** In a screen that is dark at the top in both modes: light signs in the status bar for as long as this is there. */
export function LightSigns() {
  const navigation = useNavigation();
  const front = useIsFocused();
  // The mode of the app: inside a dark screen `useTheme` always says dark.
  const { scheme } = useApp();
  useLayoutEffect(() => {
    if (Platform.OS !== "ios") return;
    lit.set(navigation, (lit.get(navigation) ?? 0) + 1);
    navigation.setOptions(statusSigns("dark"));
    return () => {
      const left = (lit.get(navigation) ?? 1) - 1;
      lit.set(navigation, left);
      if (left === 0) navigation.setOptions(statusSigns(scheme));
    };
  }, [navigation, scheme]);
  // A light screen on top of this one has dark signs again.
  return front ? <StatusBar style="light" /> : null;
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
