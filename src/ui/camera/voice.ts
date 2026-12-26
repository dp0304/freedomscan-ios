/**
 * The camera's tips, spoken: for people who see badly, and for pages on the floor where nobody sees the
 * screen. With a screen reader on, that one speaks (Android reads the pill by itself, iOS is told to).
 */
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { canSpeak, hush, speakOnce } from "../../native/speech.ts";

/** A tip that only flashes up is not worth a word. */
const SETTLE = 250;
/** One that stays is said again: whoever listens can't look whether it is still there. */
const AGAIN = 6000;

export function useSpokenTips(text: string | null, on: boolean, locale: string): void {
  const [reader, setReader] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setReader, () => undefined);
    const sub = AccessibilityInfo.addEventListener("screenReaderChanged", setReader);
    return () => sub.remove();
  }, []);

  const last = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  useEffect(() => {
    if (!text || (reader ? Platform.OS !== "ios" : !on || !canSpeak)) return;
    const say = () => {
      last.current = { text, at: Date.now() };
      if (reader) AccessibilityInfo.announceForAccessibility(text);
      else void speakOnce(text, locale).catch(() => undefined);
    };
    const same = last.current.text === text ? AGAIN - (Date.now() - last.current.at) : 0;
    let id = setTimeout(function next() {
      say();
      id = setTimeout(next, AGAIN);
    }, Math.max(SETTLE, same));
    return () => clearTimeout(id);
  }, [text, on, locale, reader]);

  // Off, or away from the camera: silence at once.
  const speaks = on && !reader && canSpeak && text !== null;
  useEffect(() => (speaks ? () => void hush() : undefined), [speaks]);
}
