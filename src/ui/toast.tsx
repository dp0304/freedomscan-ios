/**
 * Toasts (spec › Overlays › Toast): `inverse` pill with `onInverse` text, 24 radius, `lg` shadow,
 * a leading status icon and an optional action (Undo) in the inverse scheme's link colour.
 * Shown above the tab bar / bottom bar of the current screen for as long as it takes to read
 * (`toastTime`), or until it is touched; slides in, or fades with reduced motion.
 */
import { useIsFocused, usePathname } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Animated, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { toastTime } from "../lib/toast-time.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Txt } from "./kit.tsx";
import { duration, ease, easeExit, useReducedMotion } from "./motion.ts";
import { LIGHT_THEME, pageInset, radius, scanButtonRise, tabBarHeight, ThemeContext, themeFor, useTheme } from "./theme.ts";

export type ToastTone = "neutral" | "success" | "warning" | "error";
type Action = { label: string; onPress: () => void };

interface ToastState {
  id: number;
  text: string;
  tone: ToastTone;
  action?: Action;
  /** The other answer: it is a question then (`offer`). */
  other?: Action;
  /** Stands above the system's own picture of what was copied. */
  aboveCopy?: boolean;
}
let current: ToastState | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * `toast(text)`, `toast(text, { label, onPress })` (Undo) or `toast(text, { tone, action })`. What it gives back takes the
 * message away again: a word about the screen somebody is on goes when they leave it.
 */
export function toast(text: string, opts?: Action | { tone?: ToastTone; action?: Action; aboveCopy?: boolean }): () => void {
  const action = opts && "onPress" in opts ? opts : opts?.action;
  const tone = opts && "tone" in opts && opts.tone ? opts.tone : "neutral";
  const id = ++seq;
  current = { id, text, tone, ...(action ? { action } : {}), ...(opts && "aboveCopy" in opts && opts.aboveCopy ? { aboveCopy: true } : {}) };
  emit();
  return () => dismiss(id);
}

/** Something the app could do from now on, asked in passing: two answers under the text, and none is one, too. */
export function offer(text: string, yes: Action, no: Action): void {
  current = { id: ++seq, text, tone: "neutral", action: yes, other: no };
  emit();
}
/** A question takes longer than a message: it has to be understood first. */
const OFFER_MS = 16_000;

const dismiss = (id: number) => {
  if (current?.id === id) {
    current = null;
    emit();
  }
};

/** How far the system's picture of what was copied reaches up from its own bar at the bottom. */
const COPY_PICTURE = 100;

const TAB_ROUTES = new Set(["/", "/documents", "/tools", "/me"]);
/** Screens with one button pinned to the bottom. */
const BUTTON_ROUTES = new Set(["/crop", "/onboarding", "/wallet", "/move", "/me/rules", "/me/rules-edit", "/me/rules-try"]);

let lift: number | null = null;

/** For screens whose bars at the bottom change their height: how high they are now, the safe area included. */
export function useToastLift(height: number): void {
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused || height <= 0) return undefined;
    lift = height;
    emit();
    return () => {
      if (lift !== height) return;
      lift = null;
      emit();
    };
  }, [focused, height]);
}

/** Room to leave under the toast on the other screens: the tab bar, a bottom action bar, or nothing. */
function obstruction(pathname: string): number {
  if (TAB_ROUTES.has(pathname)) return tabBarHeight + scanButtonRise;
  if (pathname.startsWith("/document/")) return 122;
  if (pathname === "/review") return 190;
  if (BUTTON_ROUTES.has(pathname) || pathname.startsWith("/tools/") || pathname.startsWith("/doc/")) return 78;
  if (pathname === "/camera") return 150;
  return 0;
}

const ICON: Record<ToastTone, IconName | null> = { neutral: null, success: "checkCircle", warning: "warning", error: "error" };

export function ToastHost() {
  const { scheme, c, shadow } = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const reduced = useReducedMotion();
  const t = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  const raised = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => lift,
  );
  const [shown, setShown] = useState<ToastState | null>(t);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (t) {
      setShown(t);
      progress.setValue(0);
      Animated.timing(progress, { toValue: 1, duration: duration.normal, easing: ease, useNativeDriver: true }).start();
      const h = setTimeout(() => dismiss(t.id), t.other ? OFFER_MS : toastTime(t.text, Boolean(t.action)));
      return () => clearTimeout(h);
    }
    Animated.timing(progress, { toValue: 0, duration: Math.round(duration.normal * 0.7), easing: easeExit, useNativeDriver: true }).start(({ finished }) => {
      if (finished) setShown(null);
    });
    return undefined;
  }, [t]);

  if (!shown) return null;
  // A black block with the light inks of the canvas; in dark mode a light one with the inks of paper.
  const over = scheme === "dark" ? LIGHT_THEME : themeFor("light", "forest");
  const inv = over.c;
  const actionColor = inv.primary;
  const icon = ICON[shown.tone];
  const iconColor = shown.tone === "success" ? inv.success : shown.tone === "warning" ? inv.warning : inv.danger;
  const translateY = reduced ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  return (
    <ThemeContext.Provider value={over}>
    <Animated.View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: pageInset,
        right: pageInset,
        bottom: Math.max(raised ?? insets.bottom + obstruction(pathname), shown.aboveCopy ? insets.bottom + COPY_PICTURE : 0) + 12,
        alignItems: "center",
        opacity: progress,
        transform: [{ translateY }],
      }}
    >
      <View
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        // Out of the way at once for whoever has read it. (Beside the answers to a question somebody only missed.)
        onTouchEnd={shown.other ? undefined : () => dismiss(shown.id)}
        style={{
          width: "100%",
          maxWidth: 560,
          minHeight: 48,
          backgroundColor: c.inverse,
          borderRadius: 24,
          paddingLeft: icon ? 14 : 16,
          paddingRight: shown.action && !shown.other ? 6 : 16,
          paddingTop: shown.other ? 10 : 8,
          paddingBottom: shown.other ? 4 : 8,
          ...(shown.other ? {} : { flexDirection: "row", alignItems: "center", gap: 10 }),
          boxShadow: shadow.lg,
        }}
      >
        {icon ? <Icon name={icon} size={20} color={iconColor} /> : null}
        {/* Broken after a comma, never with one character alone on the second line; an answer beside it takes a third of the line. */}
        <Txt v="secondary" color={c.onInverse} room={shown.action && !shown.other ? 12 : 18} style={[{ paddingVertical: 4 }, shown.other ? null : { flex: 1 }]}>
          {shown.text}
        </Txt>
        {shown.other ? (
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 4, marginRight: -10 }}>
            <Answer action={shown.other} color={c.onInverse} onDone={() => dismiss(shown.id)} />
            {shown.action ? <Answer action={shown.action} color={actionColor} onDone={() => dismiss(shown.id)} /> : null}
          </View>
        ) : shown.action ? (
          <Answer action={shown.action} color={actionColor} onDone={() => dismiss(shown.id)} />
        ) : null}
      </View>
    </Animated.View>
    </ThemeContext.Provider>
  );
}

function Answer({ action, color, onDone }: { action: Action; color: string; onDone: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      hitSlop={8}
      onPress={() => {
        onDone();
        action.onPress();
      }}
      style={({ pressed }) => ({ minHeight: 40, paddingHorizontal: 12, borderRadius: radius.sm, justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
    >
      <Txt v="secondary" weight="600" color={color}>
        {action.label}
      </Txt>
    </Pressable>
  );
}
