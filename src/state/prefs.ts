/** Small choices a tool remembers for next time, kept with the app settings. */
import { useCallback } from "react";
import { useApp } from "./app.tsx";

/**
 * `const [format, setFormat] = usePref("images.format", "jpg", (v): v is "jpg" | "png" => v === "jpg" || v === "png");`
 * Give `ok` for everything but free text: the saved value may come from another version of the app.
 */
export function usePref<T extends string | number | boolean | null>(key: string, initial: T, ok?: (v: unknown) => v is T): [T, (v: T) => void] {
  const { settings, update } = useApp();
  const saved = settings.prefs[key];
  const value = saved !== undefined && (ok ? ok(saved) : typeof saved === typeof initial) ? (saved as T) : initial;
  const set = useCallback((v: T) => update((s) => ({ ...s, prefs: { ...s.prefs, [key]: v } })), [update, key]);
  return [value, set];
}
