/**
 * Fields of several lines that grow while you type. React Native does this by itself on the iPhone; on Android (0.88) only
 * a text set from outside makes a field higher, typed lines don't: a long answer was written through a slit of three lines.
 * So the height follows what the field itself reports about its text.
 */
import { useState } from "react";
import { Platform, type TextInputProps } from "react-native";

/** Between `min` and `max` dp; above that the text scrolls inside. */
export function useGrowing(min: number, max: number): { onContentSizeChange?: TextInputProps["onContentSizeChange"]; height: { minHeight: number; maxHeight: number } } {
  const [text, setText] = useState(0);
  return {
    // Android counts the padding in, the iPhone doesn't.
    onContentSizeChange: Platform.OS === "android" ? (e) => setText(Math.ceil(e.nativeEvent.contentSize.height)) : undefined,
    height: { minHeight: Math.min(max, Math.max(min, text)), maxHeight: max },
  };
}
