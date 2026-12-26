/**
 * The top bar of every screen that is not a tab: back, a title with a small line under it, actions. Drawn by the
 * screen itself so that the title can be tapped and the line can tell what the app is doing.
 */
import { router } from "expo-router";
import { useCallback, useState, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "../state/app.tsx";
import { useColumn } from "./column.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { IconButton, Screen, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { barHeight, isCjkText, useTheme } from "./theme.ts";

/** Back, or home when the screen was opened from a notification or a link. */
export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace("/(tabs)");
}

export function NavBar({
  title,
  subtitle,
  busy,
  onTitle,
  titleHint,
  actions,
  icon = "back",
  onBack = goBack,
  line,
}: {
  title: string;
  subtitle?: string;
  /** A small spinner after the subtitle: before it, it pushed the words aside whenever it came and went. */
  busy?: boolean;
  onTitle?: () => void;
  /** What a tap on the title does, for screen readers. */
  titleHint?: string;
  actions?: ReactNode;
  icon?: IconName;
  onBack?: () => void;
  /** Hairline below the bar (content scrolls under it). */
  line?: boolean;
}) {
  const { t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: c.bg, zIndex: 5 }}>
      {/* Large type needs the room: title and line would touch what stands below them. */}
      <View style={{ minHeight: barHeight + 2, paddingVertical: 4, flexDirection: "row", alignItems: "center", paddingLeft: 6 + side, paddingRight: 8 + side, gap: 2 }}>
        <IconButton icon={icon} label={t(icon === "close" ? "common.close" : "common.back")} onPress={onBack} size={44} />
        <Press
          accessibilityRole={onTitle ? "button" : "header"}
          accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
          accessibilityHint={titleHint}
          disabled={!onTitle}
          onPress={onTitle}
          ripple={false}
          style={{ flex: 1, paddingLeft: 2, justifyContent: "center" }}
        >
          <Txt v="headline" lines={1} style={{ lineHeight: isCjkText() ? 23 : 22 }}>
            {title}
          </Txt>
          {subtitle ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Txt v="label" color={c.textTertiary} lines={1} tabular style={{ fontWeight: "400", flexShrink: 1 }}>
                {subtitle}
              </Txt>
              {busy ? <ActivityIndicator size={11} color={c.primary} /> : null}
            </View>
          ) : null}
        </Press>
        {actions}
      </View>
      {line ? <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth, backgroundColor: c.borderStrong }} /> : null}
    </View>
  );
}

/** A word on the right of the bar: a white pill, like that of the assistant on the home screen. Tinted, it could hardly be seen on the canvas. */
export function BarPill({ title, icon, onPress, disabled }: { title: string; icon?: IconName; onPress: () => void; disabled?: boolean }) {
  const { c, shadow, scheme } = useTheme();
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      scaleOnAndroid
      style={{ minHeight: 36, borderRadius: 18, paddingLeft: icon ? 11 : 14, paddingRight: 14, marginRight: 8, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: scheme === "dark" ? c.elevated : c.surface, boxShadow: shadow.xs, overflow: "hidden", opacity: disabled ? 0.45 : 1 }}
    >
      {icon ? <Icon name={icon} size={18} color={c.primary} /> : null}
      <Txt v="subhead" weight="600" lines={1} maxScale={1.2}>
        {title}
      </Txt>
    </Press>
  );
}

/** Whether content has gone under the bar: `under` is the bar's `line`, `onScroll` belongs to the list below it. */
export function useUnder(): { under: boolean; onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void } {
  const [under, setUnder] = useState(false);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => setUnder(e.nativeEvent.contentOffset.y > 6), []);
  return { under, onScroll };
}

/** A scrolling screen under its bar: settings and everything else that is one column of cards. */
export function BarScreen({ children, bar, ...screen }: ComponentProps<typeof Screen> & { bar: Omit<ComponentProps<typeof NavBar>, "line"> }) {
  const { c } = useTheme();
  const { under, onScroll } = useUnder();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar {...bar} line={under} />
      <Screen {...screen} onScroll={onScroll}>
        {children}
      </Screen>
    </View>
  );
}
