/**
 * The always-dark capture screens (spec › Camera, review and crop): black canvas, white controls.
 * Wrap a screen in `DarkScreen`; kit components inside use the dark palette.
 */
import { useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SHEET_COLUMN } from "./column.tsx";
import { Text } from "./ground.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { BAR_LABEL, IconButton, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { useDarkBottom } from "./system-buttons.tsx";
import { alpha, camera, DARK_THEME, isCjkText, onBrand, onCamera, radius, textStyle, ThemeContext, touchTarget } from "./theme.ts";

/** Second line and inactive labels on the dark canvas. */
export const dimText = alpha(onCamera, 0.68);
/** Controls that sit on the canvas. */
export const darkSurface = "rgba(255,255,255,0.11)";

export function DarkScreen({ children }: { children?: ReactNode }) {
  // A light screen on top of this one has dark icons in the status bar again.
  const front = useIsFocused();
  useDarkBottom();
  return (
    <ThemeContext.Provider value={DARK_THEME}>
      {front ? <StatusBar style="light" /> : null}
      <View style={{ flex: 1, backgroundColor: camera.background }}>{children}</View>
    </ThemeContext.Provider>
  );
}

export const DARK_BAR_H = 52;

export function DarkTopBar({ title, subtitle, left, right, onTitle, titleHint }: { title: string; subtitle?: string; left?: ReactNode; right?: ReactNode; /** The title can be changed: a pencil stands next to it. */ onTitle?: () => void; titleHint?: string }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: camera.background, zIndex: 5 }}>
      <View style={{ height: DARK_BAR_H, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}>
        <View style={{ minWidth: 76, alignItems: "flex-start" }}>{left}</View>
        <Press
          accessibilityRole={onTitle ? "button" : "header"}
          accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
          accessibilityHint={onTitle ? titleHint : undefined}
          disabled={!onTitle}
          onPress={onTitle}
          ripple={false}
          style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center" }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" }}>
            <Text numberOfLines={1} style={[textStyle("headline"), { color: onCamera, flexShrink: 1, fontSize: 16, lineHeight: 22 }]}>
              {title}
            </Text>
            {onTitle ? <Icon name="edit" size={15} color={dimText} /> : null}
          </View>
          {subtitle ? (
            <Txt v="label" color={dimText} lines={1} style={{ fontWeight: "400" }}>
              {subtitle}
            </Txt>
          ) : null}
        </Press>
        <View style={{ minWidth: 76, flexDirection: "row", justifyContent: "flex-end", alignItems: "center" }}>{right}</View>
      </View>
    </View>
  );
}

/** A round tool on the dark canvas: white glyph on `controlBg`, caption under it. */
export function DarkTool({ icon, label, onPress, disabled, selected }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean; selected?: boolean }) {
  return (
    <View style={{ alignItems: "center", gap: 6, width: 68, opacity: disabled ? 0.4 : 1 }}>
      <IconButton tone="onDark" icon={icon} label={label} onPress={onPress} disabled={disabled} selected={selected} size={48} color={selected ? camera.frameLocked : onCamera} />
      <Text numberOfLines={1} style={[textStyle("label"), { color: alpha(onCamera, 0.72) }]}>
        {label}
      </Text>
    </View>
  );
}

export interface DarkAction {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** In use: the tool that is open, a setting that is on. */
  on?: boolean;
}

/** The tools of an editor side by side: glyph with its name, no background. */
export function DarkTools({ tools, inset = 6 }: { tools: readonly DarkAction[]; inset?: number }) {
  const c = DARK_THEME.c;
  return (
    <View style={{ width: "100%", maxWidth: SHEET_COLUMN, alignSelf: "center", flexDirection: "row", paddingHorizontal: inset, height: 60, alignItems: "center" }}>
      {tools.map((a) => (
        <Press
          key={a.label}
          accessibilityRole="button"
          accessibilityLabel={a.label}
          accessibilityState={{ disabled: Boolean(a.disabled), selected: a.on }}
          disabled={a.disabled}
          onPress={a.onPress}
          ripple={false}
          scaleOnAndroid
          style={{ flex: 1, minHeight: 54, alignItems: "center", justifyContent: "center", gap: 4, opacity: a.disabled ? 0.34 : 1 }}
        >
          <Icon name={a.icon} size={23} color={a.on ? c.primary : onCamera} />
          <Text numberOfLines={1} maxFontSizeMultiplier={BAR_LABEL} adjustsFontSizeToFit minimumFontScale={0.75} style={[textStyle("label"), { fontSize: 11.5, lineHeight: isCjkText() ? 16 : 14, letterSpacing: 0, color: a.on ? c.primary : alpha(onCamera, 0.78) }]}>
            {a.label}
          </Text>
        </Press>
      ))}
    </View>
  );
}

/** A small choice on the canvas. `menu`: a tap opens more. */
export function DarkChip({ label, icon, selected, menu, disabled, onPress }: { label: string; icon?: IconName; selected?: boolean; menu?: boolean; disabled?: boolean; onPress: () => void }) {
  const c = DARK_THEME.c;
  const fg = selected ? c.onAccent : onCamera;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(selected), disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: (touchTarget - 34) / 2, bottom: (touchTarget - 34) / 2 }}
      style={{
        height: 34,
        borderRadius: 17,
        paddingLeft: icon ? 11 : 14,
        paddingRight: menu ? 9 : 14,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        backgroundColor: selected ? c.accent : darkSurface,
        opacity: disabled ? 0.4 : 1,
        overflow: "hidden",
      }}
    >
      {icon ? <Icon name={icon} size={17} color={fg} /> : null}
      <Text numberOfLines={1} style={[textStyle("subhead"), { color: fg, fontSize: 13.5, fontWeight: selected ? "600" : "500" }]}>
        {label}
      </Text>
      {menu ? <Icon name="chevronDown" size={17} color={selected ? fg : dimText} /> : null}
    </Press>
  );
}

/** Two or three words next to each other, one of them chosen; as wide as its words. */
export function DarkSwitch<T extends string>({ options, value, onChange }: { options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View accessibilityRole="tablist" style={{ height: 34, borderRadius: 17, backgroundColor: darkSurface, flexDirection: "row", padding: 3 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityLabel={o.label}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            hitSlop={{ top: 8, bottom: 8 }}
            style={{ height: 28, borderRadius: 14, paddingHorizontal: 13, justifyContent: "center", backgroundColor: on ? camera.frameLocked : "transparent" }}
          >
            <Text numberOfLines={1} style={[textStyle("subhead"), { fontSize: 13, lineHeight: 18, color: on ? onBrand : onCamera, fontWeight: on ? "600" : "500" }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Text action in the dark top bar (Save, Done). */
export function DarkBarAction({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const c = DARK_THEME.c;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={{ minHeight: 36, paddingHorizontal: 16, borderRadius: radius.full, backgroundColor: disabled ? camera.controlBg : c.accent, justifyContent: "center", overflow: "hidden" }}
    >
      <Text style={[textStyle("subhead"), { color: disabled ? alpha(onCamera, 0.5) : c.onAccent, fontWeight: "600" }]}>{label}</Text>
    </Press>
  );
}

/** Something about the page, over the canvas: what to look at, with the way to fix it. */
export function DarkPill({ text, icon, tone = "info", action, onPress }: { text: string; icon?: IconName; tone?: "info" | "success" | "warning" | "error"; /** What a tap does, in a word. */ action?: string; onPress?: () => void }) {
  const c = DARK_THEME.c;
  const fg = tone === "success" ? c.success : tone === "warning" ? c.warning : tone === "error" ? c.danger : onCamera;
  return (
    <Press
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={action ? `${text}, ${action}` : text}
      accessibilityLiveRegion="polite"
      disabled={!onPress}
      onPress={onPress}
      hitSlop={6}
      style={{ minHeight: 36, borderRadius: 18, paddingLeft: 12, paddingRight: 14, flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: camera.chip, overflow: "hidden", flexShrink: 1 }}
    >
      {icon ? <Icon name={icon} size={17} color={fg} /> : null}
      <Text numberOfLines={2} style={[textStyle("footnote"), { color: onCamera, flexShrink: 1 }]}>
        {text}
      </Text>
      {action ? <Text style={[textStyle("footnote"), { color: c.primaryText, fontWeight: "600" }]}>{action}</Text> : null}
    </Press>
  );
}
