/**
 * What every AI screen shows in the same way: a problem with its remedy, the ways to use AI without a
 * key, the quiet line under a result, and the working state with a way to stop.
 */
import type { AiProblem } from "@freedomscan/ai";
import { hue, type HueName } from "@freedomscan/ui/tokens";
import { router } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Linking, StyleSheet, View } from "react-native";
import { AiFailure, type AiAccount } from "../native/ai.ts";
import { useApp } from "../state/app.tsx";
import { useHue } from "./art.tsx";
import { leaveBasicMode, useBasicMode } from "./basic-mode.tsx";
import { errorText } from "./errors.ts";
import { Surface } from "./ground.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Button, Txt } from "./kit.tsx";
import { useReducedMotion } from "./motion.ts";
import { Press } from "./press.tsx";
import { onHue, radius, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";

type T = ReturnType<typeof useApp>["t"];

/** Any error of an AI screen as a problem with a remedy; null when the user stopped it. */
export function problemOf(e: unknown, t: T): AiProblem | null {
  if (e instanceof AiFailure) return e.problem;
  const message = errorText(t, e);
  return message ? { kind: "unknown", title: t("aix.failed"), message, action: "retry" } : null;
}

/** What went wrong and the one thing to do about it. */
export function AiProblemCard({ problem, onRetry }: { problem: AiProblem; onRetry?: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const settings = () => router.push("/me/ai" as never);
  const page = problem.url;
  const basic = useBasicMode();
  const main: { label: string; onPress: () => void } | null = basic
    ? { label: t("m.basic.go"), onPress: leaveBasicMode }
    : problem.action === "check_key" || problem.action === "change_model" || problem.action === "change_address" || problem.action === "change_region"
      ? { label: t("aix.fix.settings"), onPress: settings }
      : problem.action === "add_credit"
        ? page
          ? { label: t("aix.fix.credit"), onPress: () => void Linking.openURL(page) }
          : { label: t("aix.fix.settings"), onPress: settings }
        : null;
  return (
    <Surface accessibilityRole="alert" style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Icon name={problem.kind === "offline" ? "wifi" : "warning"} size={22} color={c.warning} />
        <View style={{ flex: 1, gap: 3 }}>
          <Txt v="subhead" weight="600">
            {problem.title}
          </Txt>
          <Txt v="footnote" color={c.textSecondary}>
            {problem.message}
          </Txt>
          {problem.detail && problem.kind !== "offline" ? (
            <Txt v="label" color={c.textTertiary} lines={3} selectable style={{ fontWeight: "400", marginTop: 2 }}>
              {problem.detail}
            </Txt>
          ) : null}
        </View>
      </View>
      {main || onRetry ? (
        <View style={{ flexDirection: "row", gap: 10 }}>
          {main ? <Button size="sm" kind="tonal" title={main.label} onPress={main.onPress} style={{ flex: 1 }} /> : null}
          {onRetry && problem.action !== "shorten" && problem.action !== "none" ? <Button size="sm" kind={main ? "secondary" : "tonal"} icon="retake" title={t("common.retry")} onPress={onRetry} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}
    </Surface>
  );
}

/** 「由 AI 產生，可能有錯」 */
export function AiNote({ text, account }: { text?: string; account?: string }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 4 }}>
      <Icon name="sparkle" size={13} color={c.textTertiary} />
      <Txt v="label" color={c.textTertiary} style={{ fontWeight: "400", flexShrink: 1 }}>
        {[text || t("aix.note"), account].filter(Boolean).join(" · ")}
      </Txt>
    </View>
  );
}

/**
 * For people without an account: use the AI app they have, or connect a service. Shown under what the
 * phone did by itself, never instead of it. With `onAnswer` the answer of that app can be brought back:
 * it reads the clipboard and says whether there was one.
 */
export function AiOffer({ title, text, onHandOff, handing, onAnswer }: { title: string; text?: string; onHandOff?: () => unknown; handing?: boolean; onAnswer?: () => Promise<boolean> }) {
  const { t } = useApp();
  const { c } = useTheme();
  const tone = useHue("violet");
  const back = useAnswer(onHandOff, onAnswer);
  if (back.waiting)
    return (
      <Surface style={{ borderRadius: radius.card, backgroundColor: tone.tint, backgroundImage: tone.css, padding: 16, gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Txt v="subhead" weight="600">
            {t("aix.back.title")}
          </Txt>
          <Txt v="footnote" color={c.textSecondary}>
            {t("aix.back.text")}
          </Txt>
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button size="sm" kind="secondary" title={t("aix.back.again")} onPress={() => void back.hand()} style={{ flex: 1 }} />
          <Button size="sm" kind="primary" title={t("aix.back.paste")} onPress={() => void back.paste()} style={{ flex: 1 }} />
        </View>
      </Surface>
    );
  return (
    <Surface style={{ borderRadius: radius.card, backgroundColor: tone.tint, backgroundImage: tone.css, padding: 16, gap: 14 }}>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Surface style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
          <Icon name="sparkle" size={22} color={tone.text} />
        </Surface>
        <View style={{ flex: 1, gap: 1 }}>
          <Txt v="subhead" weight="600">
            {title}
          </Txt>
          {text ? (
            <Txt v="footnote" color={c.textSecondary}>
              {text}
            </Txt>
          ) : null}
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 10 }}>
        {onHandOff ? <Button size="sm" kind="primary" title={t("aix.offer.app")} loading={handing} onPress={() => void back.hand()} style={{ flex: 1 }} /> : null}
        <Button size="sm" kind={onHandOff ? "secondary" : "primary"} title={t("aix.offer.account")} onPress={() => router.push("/me/ai" as never)} style={{ flex: 1 }} />
      </View>
    </Surface>
  );
}

/** The two steps without an account: give the request to another app, then bring its answer back. */
export function useAnswer(onHandOff?: () => unknown, onAnswer?: () => Promise<boolean>): { waiting: boolean; hand: () => Promise<void>; paste: () => Promise<void> } {
  const { t } = useApp();
  const [waiting, setWaiting] = useState(false);
  return {
    waiting,
    async hand() {
      const sent = await onHandOff?.();
      if (sent === true && onAnswer) setWaiting(true);
    },
    async paste() {
      const found = await onAnswer?.().catch(() => false);
      if (found) setWaiting(false);
      else toast(t("aix.back.none"), { tone: "warning" });
    },
  };
}

/** Three calm dots while the service thinks; still with reduced motion. */
export function Thinking({ color }: { color?: string }) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.timing(x, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [reduced]);
  return (
    <View style={{ flexDirection: "row", gap: 5, alignItems: "center", height: 20 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={i}
          style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color ?? c.primary, opacity: reduced ? 0.6 : x.interpolate({ inputRange: [0, 0.15 + i * 0.18, 0.4 + i * 0.18, 1], outputRange: [0.25, 1, 0.25, 0.25] }) }}
        />
      ))}
    </View>
  );
}

/** One line while an answer is on its way: what happens, and a way out. */
export function AiWorking({ text, onStop, flat }: { text: string; onStop: () => void; /** Inside a card or a bar. */ flat?: boolean }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 16, paddingRight: 6, minHeight: 56 }, flat ? null : { borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm }]}>
      <Thinking />
      <Txt v="callout" color={c.textSecondary} style={{ flex: 1, paddingVertical: 10 }} >
        {text}
      </Txt>
      <Button kind="text" size="sm" title={t("aix.stop")} onPress={onStop} />
    </View>
  );
}

// Services --------------------------------------------------------------------------------------

/** No logos of other companies: a coloured tile with the first letter of the name. */
const TILES: Record<AiAccount["preset"], { hue: HueName; mark: string | IconName; icon?: boolean }> = {
  gemini: { hue: "cobalt", mark: "G" },
  openai: { hue: "emerald", mark: "O" },
  anthropic: { hue: "coral", mark: "C" },
  deepseek: { hue: "sky", mark: "D" },
  qwen: { hue: "violet", mark: "Q" },
  zhipu: { hue: "cobalt", mark: "Z" },
  kimi: { hue: "ink", mark: "K" },
  doubao: { hue: "teal", mark: "D" },
  siliconflow: { hue: "violet", mark: "S" },
  openrouter: { hue: "ink", mark: "R" },
  ollama: { hue: "amber", mark: "computer", icon: true },
  lmstudio: { hue: "pink", mark: "computer", icon: true },
  custom: { hue: "ink", mark: "link", icon: true },
};

export function ServiceTile({ preset, size = 44 }: { preset: AiAccount["preset"]; size?: number }) {
  const { hue: name, mark, icon } = TILES[preset];
  const h = hue[name];
  return (
    <View
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), alignItems: "center", justifyContent: "center", backgroundColor: h.main, backgroundImage: `linear-gradient(160deg, ${h.main} 0%, ${h.deep} 130%)` }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {icon ? (
        <Icon name={mark as IconName} size={Math.round(size * 0.55)} color={onHue} filled />
      ) : (
        <Txt v="headline" color={onHue} style={{ fontSize: Math.round(size * 0.5), lineHeight: Math.round(size * 0.62), fontWeight: "700" }}>
          {mark}
        </Txt>
      )}
    </View>
  );
}

/** A tappable row inside a card, with a hairline above all but the first. */
export function CardRow({ first, onPress, label, children, disabled }: { first?: boolean; onPress?: () => void; label: string; children: ReactNode; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <Press
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled || !onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 60, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: c.border }}
    >
      {children}
    </Press>
  );
}
