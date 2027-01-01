/**
 * Questions before something is lost: the same call as `Alert.alert`. iOS shows its own alert; Android's
 * is replaced with a card in the app's look, dark on the dark screens.
 */
import { usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Animated, Modal, Pressable, StyleSheet, View } from "react-native";
import { bySentence } from "../lib/even-lines.ts";
import { useApp } from "../state/app.tsx";
import { Button, Txt } from "./kit.tsx";
import { duration, ease, easeExit, useReducedMotion } from "./motion.ts";
import { DARK_THEME, isIOS, radius, ThemeContext, themeFor, useTheme } from "./theme.ts";

export interface AskButton {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
}
interface Question {
  title: string;
  message?: string;
  buttons: AskButton[];
}

let show: ((q: Question) => void) | null = null;

export function ask(title: string, message?: string, buttons: AskButton[] = [{ text: "OK" }]): void {
  if (isIOS || !show) Alert.alert(title, message, buttons);
  else show({ title, buttons, ...(message ? { message } : {}) });
}

const DARK_ROUTES = /^\/(camera|review|crop)$|\/(edit|fill|crop|enhance|view)$/;

export function AskHost() {
  const [question, setQuestion] = useState<Question | null>(null);
  const { locked } = useApp();
  const dark = DARK_ROUTES.test(usePathname());
  const theme = useTheme();
  useEffect(() => {
    show = setQuestion;
    return () => {
      show = null;
    };
  }, []);
  // It would open above the lock, for everybody to answer: it waits.
  return question && !locked ? (
    <ThemeContext.Provider value={dark ? DARK_THEME : themeFor(theme.scheme, "surface")}>
      <Dialog q={question} onGone={() => setQuestion((now) => (now === question ? null : now))} />
    </ThemeContext.Provider>
  ) : null;
}

function Dialog({ q, onGone }: { q: Question; onGone: () => void }) {
  const { c, shadow } = useTheme();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const leaving = useRef(false);
  useEffect(() => {
    Animated.timing(progress, { toValue: 1, duration: duration.normal, easing: ease, useNativeDriver: true }).start();
  }, []);
  const answer = (b?: AskButton) => {
    if (leaving.current) return;
    leaving.current = true;
    Animated.timing(progress, { toValue: 0, duration: duration.micro, easing: easeExit, useNativeDriver: true }).start(() => {
      onGone();
      b?.onPress?.();
    });
  };
  const cancel = q.buttons.find((b) => b.style === "cancel");
  // Two answers fit side by side when they are short; the safe one stands on the left.
  const usual = q.buttons.find((b) => !b.style || b.style === "default");
  const row = q.buttons.length === 2 && q.buttons.every((b) => width(b.text) <= 9);
  const order = row ? [...q.buttons].sort((a, b) => Number(b.style === "cancel") - Number(a.style === "cancel")) : [...q.buttons].sort((a, b) => Number(a.style === "cancel") - Number(b.style === "cancel"));
  return (
    <Modal visible transparent statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={() => (cancel || q.buttons.length === 1 ? answer(cancel ?? q.buttons[0]) : undefined)}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 28 }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay, opacity: progress }]}>
          <Pressable style={{ flex: 1 }} accessible={false} importantForAccessibility="no" onPress={() => cancel && answer(cancel)} />
        </Animated.View>
        <Animated.View
          accessibilityRole="alert"
          accessibilityViewIsModal
          style={{ width: "100%", maxWidth: 360, borderRadius: radius.xl, backgroundColor: c.elevated, boxShadow: shadow.lg, padding: 22, paddingBottom: 18, gap: 8, opacity: progress, transform: [{ scale: reduced ? 1 : progress.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }}
        >
          <Txt v="title" header style={{ fontSize: 20, lineHeight: 28 }}>
            {q.title}
          </Txt>
          {q.message ? (
            <Txt v="callout" color={c.textSecondary} room={12}>
              {bySentence(q.message)}
            </Txt>
          ) : null}
          <View style={{ flexDirection: row ? "row" : "column", gap: 10, marginTop: 12 }}>
            {order.map((b) => (
              // Of several answers the first one is the usual one; what is lost for good steps back behind it.
              <Button key={b.text} title={b.text} kind={b.style === "cancel" ? "secondary" : b.style === "destructive" ? (usual ? "dangerGhost" : "danger") : b === usual ? "primary" : "tonal"} onPress={() => answer(b)} style={row ? { flex: 1 } : undefined} />
            ))}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/** Roughly how wide: a CJK character counts two. */
const width = (s: string) => [...s].reduce((n, ch) => n + (ch > "⺀" ? 2 : 1), 0) / 1.4;
