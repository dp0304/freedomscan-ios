import { useIsFocused } from "expo-router";
import { useEffect, useRef } from "react";
import { AppState, useWindowDimensions, type ViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "../../state/app.tsx";
import { barHeight } from "../theme.ts";

/** Long enough to read a line. */
const GLANCE_MS = 800;
const EVERY_MS = 200;

/**
 * Rows that were in sight for a moment have been read. `fresh`: those that count, `saw` hears of them. Returns what each
 * row takes as its `ref`.
 */
export function useGlance(fresh: readonly string[], saw: (ids: string[]) => void): (id: string) => (row: ViewInstance | null) => void {
  const rows = useRef(new Map<string, ViewInstance>());
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const front = useIsFocused();
  // Behind the lock of the app nobody sees anything.
  const { locked } = useApp();
  const waiting = fresh.join(" ");
  useEffect(() => {
    if (!front || locked || !waiting) return;
    const since = new Map<string, number>();
    const [top, bottom] = [insets.top + barHeight, height - insets.bottom];
    const timer = setInterval(() => {
      const now = Date.now();
      const read = [...since].flatMap(([id, at]) => (now - at >= GLANCE_MS ? [id] : []));
      if (AppState.currentState !== "active") return since.clear();
      if (read.length > 0) return saw(read);
      for (const id of waiting.split(" "))
        rows.current.get(id)?.measureInWindow((_x, y, _width, h) => {
          const middle = y + h / 2;
          if (h === 0 || middle < top || middle > bottom) since.delete(id);
          else if (!since.has(id)) since.set(id, now);
        });
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [front, locked, waiting, height, insets.top, insets.bottom]);
  return (id) => (row) => void (row ? rows.current.set(id, row) : rows.current.delete(id));
}
