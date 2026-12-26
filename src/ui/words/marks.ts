/**
 * How words that went and words that came for them look in a text, wherever the app shows a change. Never with a line
 * through what is gone: it makes 三 of 二 and 日 of 口, and hides 一 altogether. The order and an arrow say which one is
 * the old one, and only the new one is bold.
 */
import type { TextStyle } from "react-native";
import { useTheme } from "../theme.ts";

export function useMarks(): { gone: TextStyle; fresh: TextStyle } {
  const { c } = useTheme();
  return { gone: { color: c.danger, backgroundColor: c.dangerBg }, fresh: { color: c.success, backgroundColor: c.successBg, fontWeight: "600" } };
}
