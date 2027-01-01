/** Controls of the page editor's panels: colours, sliders, glyph choices. Always dark. */
import Slider from "@react-native-community/slider";
import { useEffect, useState } from "react";
import { ScrollView, View, type StyleProp, type ViewStyle } from "react-native";
import { useApp } from "../../state/app.tsx";
import { darkSurface, dimText } from "../dark.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { alpha, DARK_THEME, onCamera, useTheme } from "../theme.ts";

export const INK_COLORS = ["#111827", "#12329B", "#E5484D"] as const;
export const PEN_COLORS = ["#E5484D", "#12329B", "#111827", "#2E5BFF", "#12A150", "#F2800D", "#7C3AED", "#FFFFFF"] as const;
export const MARKER_COLORS = ["#FFD60A", "#6EE79B", "#8CCBFF", "#FF9ECF", "#FFB866"] as const;
export const MARK_COLORS = ["#667085", "#2E5BFF", "#E5484D", "#12A150", "#111827"] as const;
const MORE = [
  ["#000000", "#344054", "#667085", "#98A2B3", "#D0D5DD", "#FFFFFF"],
  ["#7A271A", "#B42318", "#E5484D", "#F97066", "#FDA29B", "#FEE4E2"],
  ["#7A2E0E", "#B54708", "#F2800D", "#FDB022", "#FEDF89", "#FFFAEB"],
  ["#054F31", "#067647", "#12A150", "#47CD89", "#A6F4C5", "#ECFDF3"],
  ["#0B1F6B", "#12329B", "#2E5BFF", "#7D9BFF", "#B9C9FF", "#EEF2FF"],
  ["#42156B", "#5925DC", "#7C3AED", "#D444F1", "#FF9ECF", "#FFE4F1"],
] as const;

/** Colour dots; the last one opens all colours. */
export function Swatches({ colors, value, onChange, more = true, style }: { colors: readonly string[]; value: string | null; onChange: (c: string) => void; more?: boolean; style?: StyleProp<ViewStyle> }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const own = value !== null && !colors.some((x) => x.toLowerCase() === value.toLowerCase()) ? value : null;
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 2 }, style]}>
      {[...colors, ...(own ? [own] : [])].map((x) => (
        <Swatch key={x} color={x} on={value?.toLowerCase() === x.toLowerCase()} label={`${t("ed.color")} ${x}`} onPress={() => onChange(x)} />
      ))}
      {more ? (
        <Press accessibilityRole="button" accessibilityLabel={t("ed.color.more")} onPress={() => setOpen(true)} ripple={false} scaleOnAndroid style={{ width: 38, height: 38, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: "#7C3AED", backgroundImage: "linear-gradient(135deg, #FDB022 0%, #E5484D 38%, #7C3AED 68%, #2E5BFF 100%)" }} />
        </Press>
      ) : null}
      <Sheet visible={open} onClose={() => setOpen(false)} title={t("ed.color")} closeLabel={t("common.close")}>
        <View style={{ gap: 10, paddingBottom: 12 }}>
          {MORE.map((row, i) => (
            <View key={i} style={{ flexDirection: "row", justifyContent: "space-between" }}>
              {row.map((x) => (
                <Swatch
                  key={x}
                  color={x}
                  size={36}
                  on={value?.toLowerCase() === x.toLowerCase()}
                  label={`${t("ed.color")} ${x}`}
                  onPress={() => {
                    setOpen(false);
                    onChange(x);
                  }}
                />
              ))}
            </View>
          ))}
        </View>
      </Sheet>
    </View>
  );
}

function Swatch({ color, on, label, onPress, size = 24 }: { color: string; on: boolean; label: string; onPress: () => void; size?: number }) {
  const { c } = useTheme();
  const dark = /^#(0|1|2)/.test(color);
  return (
    <Press accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: on }} onPress={onPress} ripple={false} scaleOnAndroid hitSlop={3} style={{ width: size + 14, height: size + 14, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: size + 10, height: size + 10, borderRadius: (size + 10) / 2, borderWidth: 2, borderColor: on ? c.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, borderWidth: dark || color === "#FFFFFF" ? 1 : 0, borderColor: alpha("#FFFFFF", dark ? 0.34 : 0.7) }} />
      </View>
    </Press>
  );
}

/** A named slider with its value. The owner is told while it moves, and once when it is let go. */
export function EditSlider({ icon, label, value, min, max, step = 1, format, onChange, onDone }: { icon?: IconName; label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string; onChange: (v: number) => void; onDone?: () => void }) {
  const c = DARK_THEME.c;
  // The slider is not driven while a finger is on it: that makes it jump.
  const [from, setFrom] = useState({ n: 0, value });
  const [own, setOwn] = useState(value);
  useEffect(() => {
    if (Math.abs(own - value) < step / 2) return;
    setOwn(value);
    setFrom((f) => ({ n: f.n + 1, value }));
  }, [value]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 150 }}>
      {icon ? <Icon name={icon} size={19} color={dimText} /> : null}
      <Slider
        key={from.n}
        accessibilityLabel={label}
        style={{ flex: 1, height: 40 }}
        minimumValue={min}
        maximumValue={max}
        step={step}
        value={from.value}
        onValueChange={(v) => {
          setOwn(v);
          onChange(v);
        }}
        onSlidingComplete={() => onDone?.()}
        minimumTrackTintColor={c.primary}
        maximumTrackTintColor={alpha(onCamera, 0.24)}
        thumbTintColor={onCamera}
      />
      {format ? (
        <Txt v="footnote" color={onCamera} tabular style={{ width: 40, textAlign: "right" }}>
          {format(value)}
        </Txt>
      ) : null}
    </View>
  );
}

/** Glyph buttons side by side, one of them (or none) chosen. */
export function GlyphChoice<T extends string>({ options, value, onChange }: { options: readonly { value: T; icon: IconName; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      {options.map((o) => (
        <GlyphButton key={o.value} icon={o.icon} label={o.label} on={o.value === value} onPress={() => onChange(o.value)} />
      ))}
    </View>
  );
}

export function GlyphButton({ icon, label, on, disabled, onPress }: { icon: IconName; label: string; on?: boolean; disabled?: boolean; onPress: () => void }) {
  const c = DARK_THEME.c;
  return (
    <Press ground={on ? "surface" : undefined}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(on), disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={3}
      style={{ width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.primarySubtleStrong : darkSurface, opacity: disabled ? 0.4 : 1, overflow: "hidden" }}
    >
      <Icon name={icon} size={21} color={on ? c.primaryText : onCamera} />
    </Press>
  );
}

/** One line of a panel. `scroll`: it may be wider than the screen. */
export function PanelRow({ children, scroll, style }: { children: React.ReactNode; scroll?: boolean; style?: StyleProp<ViewStyle> }) {
  if (scroll)
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={[{ minHeight: 44, alignItems: "center", gap: 8, paddingHorizontal: 16 }, style]}>
        {children}
      </ScrollView>
    );
  return <View style={[{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16 }, style]}>{children}</View>;
}

export function PanelHint({ children }: { children: string }) {
  return (
    <Txt v="footnote" color={dimText} style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
      {children}
    </Txt>
  );
}
