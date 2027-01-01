/**
 * Component kit on the "Green Room" tokens (docs/design/visual-language.md › Components).
 * Colours next to each other instead of lines: green canvas → white and pale cards → lime for what can be pressed.
 * Accessible labels everywhere; touch targets ≥ 44 pt (iOS) / 48 dp (Android).
 */
import { Children, Fragment, isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import { Dimensions, Animated, Keyboard, KeyboardAvoidingView, Modal, PixelRatio, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Switch, useWindowDimensions, type KeyboardTypeOptions, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type TextInputInstance, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { byPhrase, evenLines } from "../lib/even-lines.ts";
import { BUTTON_COLUMN, ColumnLimit, SHEET_COLUMN, useColumn } from "./column.tsx";
import { ActivityIndicator, Ground, Surface, Text, TextInput, View } from "./ground.tsx";
import { useGrowing } from "./growing.ts";
import { Icon, type IconName } from "./icons.tsx";
import { duration, ease, easeExit, useReducedMotion } from "./motion.ts";
import { EmptyArt } from "./paper.tsx";
import { useDarkBottom } from "./system-buttons.tsx";
import { Press } from "./press.tsx";
import { alpha, camera, cardRadius, gradient, isCjkText, isIOS, layout, onBrand, onCamera, pageInset, radius, textStyle, themeFor, touchTarget, useTheme, type Colors, type TextVariant, type Theme } from "./theme.ts";

export { isCjkText, setCjkText } from "./theme.ts";

/** What a card, a panel or a sheet that is not made with `Surface` puts around its content. */
export const SurfaceGround = ({ on = true, children }: { on?: boolean; children: ReactNode }) => <Ground on={on ? "surface" : "canvas"}>{children}</Ground>;

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

export function Txt(props: {
  children: ReactNode;
  v?: TextVariant;
  color?: string;
  style?: StyleProp<TextStyle>;
  lines?: number;
  center?: boolean;
  selectable?: boolean;
  /** Tabular numerals for counts, sizes and dates. */
  tabular?: boolean;
  weight?: "400" | "500" | "600" | "700";
  header?: boolean;
  /** How many characters surely fit on a line here, with type of the usual size: Chinese sentences no longer than that end their line with a comma or a full stop. */
  room?: number;
  /** The largest type here, as a multiple of the usual: labels in tiles and bars, whose width is given. */
  maxScale?: number;
  /** One line that gets smaller instead of being cut off. No padding on the text itself: Android counts it as room when it draws, and drops the last word. */
  fit?: boolean;
}) {
  const { c } = useTheme();
  const even = evenLines(props.children, props.lines);
  // Not where it may be cut off, and not where it may be copied: the copy would carry the marks that hold the words together.
  const said = even && !props.selectable && (props.lines === undefined || props.lines > 2) ? (props.children as string) : null;
  const shown = said === null ? props.children : byPhrase(said, props.room, PixelRatio.getFontScale());
  return (
    <Text
      numberOfLines={props.lines}
      maxFontSizeMultiplier={props.maxScale}
      adjustsFontSizeToFit={props.fit}
      minimumFontScale={props.fit ? 0.75 : undefined}
      // No single character left over for the last line; iOS does as it does in its own labels.
      textBreakStrategy={even ? "balanced" : "highQuality"}
      lineBreakStrategyIOS="standard"
      selectable={props.selectable}
      accessibilityRole={props.header ? "header" : undefined}
      accessibilityLabel={said !== null && shown !== said ? said : undefined}
      style={[
        textStyle(props.v ?? "body"),
        { color: props.color ?? c.text },
        props.weight ? { fontWeight: props.weight } : null,
        props.tabular ? { fontVariant: ["tabular-nums"] } : null,
        props.center ? { textAlign: "center" } : null,
        props.style,
      ]}
    >
      {shown}
    </Text>
  );
}

// ---------------------------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------------------------

export type ButtonKind = "primary" | "hero" | "secondary" | "tonal" | "ghost" | "danger" | "dangerGhost" | "text";

function buttonColors(kind: ButtonKind, { c, ground, scheme }: Theme): { bg: string; fg: string } {
  const card = ground === "surface";
  switch (kind) {
    case "primary":
    case "hero":
      return { bg: c.accent, fg: c.onAccent };
    // On the canvas the white one is easy to see; on a white card it is a pale green.
    case "secondary":
      return { bg: card ? c.bgSecondary : c.surface, fg: themeFor(scheme, "surface").c.text };
    // A pale lime is for white cards; on the canvas it would be as loud as the main button.
    case "tonal":
      return card ? { bg: c.primarySubtle, fg: c.primaryText } : { bg: c.quiet, fg: c.text };
    case "ghost":
      return { bg: "transparent", fg: c.textSecondary };
    case "danger":
      return { bg: themeFor(scheme, "surface").c.danger, fg: c.onPrimary };
    case "dangerGhost":
      return { bg: "transparent", fg: c.danger };
    case "text":
      return { bg: "transparent", fg: c.primary };
  }
}

export function Button(props: {
  title: string;
  onPress?: () => void;
  kind?: ButtonKind;
  size?: "md" | "sm";
  disabled?: boolean;
  loading?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const { shadow, fx } = theme;
  const kind = props.kind ?? "primary";
  const disabled = Boolean(props.disabled || props.loading);
  const { bg, fg } = buttonColors(kind, theme);
  // White and orange stand on their own: the words on them are not those of the canvas.
  const own = kind === "secondary" || kind === "danger" ? "surface" : undefined;
  const h = props.size === "sm" ? layout.buttonHeight.web : layout.buttonHeight.mobile;
  const elevation = kind === "hero" && !props.disabled ? { boxShadow: `${shadow.brand}, ${fx.highlight}` } : null;
  return (
    <Press
      ground={own}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.title}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled, busy: Boolean(props.loading) }}
      disabled={disabled}
      onPress={props.onPress}
      hitSlop={h < touchTarget ? (touchTarget - h) / 2 : undefined}
      style={[
        {
          minHeight: h,
          minWidth: kind === "text" || kind === "ghost" ? 0 : layout.minButtonWidth,
          borderRadius: radius.full,
          paddingHorizontal: kind === "text" ? 4 : props.size === "sm" ? 16 : 22,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: 8,
          backgroundColor: bg,
          overflow: Platform.OS === "android" ? "hidden" : undefined,
        },
        kind === "hero" ? { backgroundImage: gradient.brandCss } : null,
        elevation,
        props.disabled && !props.loading ? { opacity: 0.4 } : null,
        props.style,
      ]}
    >
      {props.loading ? <ActivityIndicator color={fg} /> : props.icon ? <Icon name={props.icon} size={20} color={fg} /> : null}
      {/* A little smaller before it is cut off: "用手機上的 AI …" says nothing. */}
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[textStyle(props.size === "sm" ? "subhead" : "headline"), { color: fg, flexShrink: 1 }, props.size === "sm" ? { fontWeight: "600" } : null]}>
        {props.title}
      </Text>
    </Press>
  );
}

/** Icon-only button: 40 visual, ≥ 44/48 touch target. On the canvas it stands in a square with round corners that the ground shines through. */
export function IconButton(props: {
  icon: IconName;
  label: string;
  onPress?: () => void;
  onLongPress?: () => void;
  tone?: "ghost" | "tonal" | "surface" | "onDark";
  color?: string;
  size?: number;
  disabled?: boolean;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, ground, shadow } = useTheme();
  const tone = props.tone ?? "ghost";
  const box = props.size ?? 40;
  const framed = tone === "ghost" && ground === "canvas" && props.color === undefined;
  const bg = tone === "tonal" ? c.primarySubtle : tone === "surface" ? c.surface : tone === "onDark" ? camera.controlBg : framed ? c.quiet : "transparent";
  const fg = props.color ?? (tone === "tonal" ? c.primaryText : tone === "onDark" ? onCamera : c.text);
  return (
    <Press
      ground={tone === "tonal" || tone === "surface" ? "surface" : undefined}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: Boolean(props.disabled), selected: props.selected }}
      disabled={props.disabled}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      feedback="scale"
      ripple={framed ? true : "borderless"}
      hitSlop={Math.max(0, (touchTarget - box) / 2)}
      style={[
        { width: box, height: box, borderRadius: framed ? Math.round(box * 0.325) : box / 2, overflow: framed ? "hidden" : undefined, alignItems: "center", justifyContent: "center", backgroundColor: bg },
        tone === "surface" ? { boxShadow: shadow.sm } : null,
        props.disabled ? { opacity: 0.4 } : null,
        props.style,
      ]}
    >
      <Icon name={props.icon} size={Math.round(box * 0.55)} color={fg} />
    </Press>
  );
}

// ---------------------------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------------------------

/** Surface card: `lg` (iOS) / `md` (Android) radius, `sm` shadow; dark mode uses a ring. */
export function Card({
  children,
  selected,
  onPress,
  onLongPress,
  style,
  padded = true,
  accessibilityLabel,
  accessibilityHint,
}: {
  children: ReactNode;
  selected?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const { c, shadow } = useTheme();
  const s: StyleProp<ViewStyle> = [
    {
      borderRadius: cardRadius,
      backgroundColor: selected ? c.primarySubtle : c.surface,
      padding: padded ? 16 : 0,
      gap: 6,
      boxShadow: selected ? `0 0 0 2px ${c.primary}` : shadow.sm,
    },
    style,
  ];
  const inside = <SurfaceGround>{children}</SurfaceGround>;
  if (!onPress) return <View style={s}>{inside}</View>;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={s}
    >
      {inside}
    </Press>
  );
}

/** Group title above a card group: `footnote`, `textTertiary`, sentence case (spec › Cards and groups). */
export function GroupLabel({ children, action }: { children: string; action?: { label: string; onPress: () => void } }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: isIOS ? 16 : 4, marginBottom: 6 }}>
      <Txt v="footnote" color={c.textTertiary} weight="500" header style={{ flex: 1 }}>
        {children}
      </Txt>
      {action ? <TextLink label={action.label} onPress={action.onPress} small /> : null}
    </View>
  );
}

export function TextLink({ label, onPress, small, color, accessibilityHint }: { label: string; onPress: () => void; small?: boolean; color?: string; accessibilityHint?: string }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityHint={accessibilityHint} onPress={onPress} hitSlop={12} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingVertical: 4 })}>
      <Txt v={small ? "footnote" : "subhead"} color={color ?? c.primary} weight="600">
        {label}
      </Txt>
    </Pressable>
  );
}

/** A single card containing rows separated by hairlines inset to the text start. */
export function ListGroup({
  children,
  title,
  footer,
  inset = 16,
  style,
  action,
}: {
  children: ReactNode;
  title?: string;
  footer?: string;
  /** Where separators start: 16 (text), 58 (after a 30 icon tile), 64 (after a 36 thumb). */
  inset?: number;
  style?: StyleProp<ViewStyle>;
  action?: { label: string; onPress: () => void };
}) {
  const { c, shadow } = useTheme();
  const items = flatten(children);
  return (
    <View style={style}>
      {title ? <GroupLabel action={action}>{title}</GroupLabel> : null}
      <Surface style={{ borderRadius: cardRadius, backgroundColor: c.surface, boxShadow: shadow.sm }}>
        <View style={{ borderRadius: cardRadius, overflow: "hidden" }}>
          {items.map((child, i) => (
            <Fragment key={i}>
              {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: inset }} /> : null}
              {child}
            </Fragment>
          ))}
        </View>
      </Surface>
      {footer ? (
        <Txt v="footnote" color={c.textTertiary} room={16} style={{ paddingHorizontal: isIOS ? 16 : 4, marginTop: 8 }}>
          {footer}
        </Txt>
      ) : null}
    </View>
  );
}

function flatten(children: ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  Children.forEach(children, (child) => {
    if (child === null || child === undefined || child === false || child === true) return;
    if (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment) out.push(...flatten(child.props.children));
    else out.push(child);
  });
  return out;
}

export type Tone = "primary" | "success" | "warning" | "danger" | "neutral" | "brand";

export function toneColors(tone: Tone, c: Colors): { bg: string; fg: string } {
  switch (tone) {
    case "primary":
      return { bg: c.primarySubtleStrong, fg: c.primaryText };
    case "success":
      return { bg: c.successBg, fg: c.success };
    case "warning":
      return { bg: c.warningBg, fg: c.warning };
    case "danger":
      return { bg: c.dangerBg, fg: c.danger };
    case "neutral":
      return { bg: c.bgSecondary, fg: c.textSecondary };
    case "brand":
      return { bg: c.accent, fg: onBrand };
  }
}

/** Tonal icon tile (30 r8 in rows, 40 r10 in cards, 56 r16 for quick actions). `brand` = gradient. */
export function IconTile({ icon, tone = "primary", size = 30, style }: { icon: IconName; tone?: Tone; size?: number; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  const c = tone === "neutral" ? theme.c : themeFor(theme.scheme, "surface").c;
  const { bg, fg } = toneColors(tone, c);
  const r = size <= 32 ? radius.sm : size <= 44 ? radius.control : radius.lg;
  return (
    <Surface
      on={tone === "neutral" ? undefined : "surface"}
      style={[
        { width: size, height: size, borderRadius: r, backgroundColor: bg, alignItems: "center", justifyContent: "center" },
        tone === "brand" ? { backgroundImage: gradient.brandCss } : null,
        style,
      ]}
    >
      <Icon name={icon} size={Math.round(size * (size >= 52 ? 0.46 : 0.6))} color={fg} />
    </Surface>
  );
}

/** Inset-grouped row: optional leading (icon tile / thumb), title + subtitle, value, trailing, chevron. */
export function ListRow(props: {
  title: string;
  subtitle?: string;
  value?: string;
  icon?: IconName;
  tone?: Tone;
  left?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  chevron?: boolean;
  danger?: boolean;
  disabled?: boolean;
  selected?: boolean;
  /** Selection announced to assistive tech without the trailing checkmark (rows with their own mark). */
  checked?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  titleLines?: number;
  /** Document rows: 72 tall, title `secondary` 500. */
  tall?: boolean;
}) {
  const { c } = useTheme();
  const minHeight = props.tall ? 72 : isIOS ? 50 : 56;
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight, paddingHorizontal: 16, paddingVertical: props.subtitle ? 10 : 6 }}>
      {props.left ?? (props.icon ? <IconTile icon={props.icon} tone={props.tone ?? "primary"} /> : null)}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt
          v={props.tall ? "secondary" : "callout"}
          weight={props.tall ? "500" : undefined}
          color={props.danger ? c.danger : props.disabled ? c.textDisabled : c.text}
          lines={props.titleLines ?? 2}
        >
          {props.title}
        </Txt>
        {props.subtitle ? (
          <Txt v="footnote" color={c.textTertiary} lines={3} room={props.value ? 9 : 13}>
            {props.subtitle}
          </Txt>
        ) : null}
      </View>
      {props.value ? (
        <Txt v="callout" color={c.textTertiary} lines={1} style={{ maxWidth: "45%" }}>
          {props.value}
        </Txt>
      ) : null}
      {props.right}
      {props.selected ? <Icon name="check" size={20} color={c.primary} /> : null}
      {props.chevron ? <Icon name="chevron" size={isIOS ? 14 : 20} color={c.textTertiary} /> : null}
    </View>
  );
  if (!props.onPress) return <View accessible={Boolean(props.accessibilityLabel)} accessibilityLabel={props.accessibilityLabel}>{body}</View>;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? [props.title, props.value, props.subtitle].filter(Boolean).join(", ")}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: Boolean(props.disabled), selected: props.selected ?? props.checked }}
      disabled={props.disabled}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      feedback="highlight"
    >
      {body}
    </Press>
  );
}

/** Kept for older imports: a row in a group. */
export const Row = ListRow;

export function ToggleRow({ title, desc, value, onChange, disabled, icon, tone }: { title: string; desc?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; icon?: IconName; tone?: Tone }) {
  return (
    <ListRow
      title={title}
      subtitle={desc}
      icon={icon}
      tone={tone}
      disabled={disabled}
      accessibilityLabel={title}
      right={<Toggle label={title} value={value} onChange={onChange} disabled={disabled} />}
    />
  );
}

/** iOS: the native switch. Android: a Material 3 switch (track 52×32, thumb grows when on). */
export function Toggle({ value, onChange, disabled, label }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    if (isIOS) return;
    Animated.timing(anim, { toValue: value ? 1 : 0, duration: reduced ? 0 : duration.normal, easing: ease, useNativeDriver: true }).start();
  }, [value, reduced]);
  if (isIOS) {
    return <Switch accessibilityLabel={label} value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: c.accentPressed, false: c.bgSecondary }} />;
  }
  const x = anim.interpolate({ inputRange: [0, 1], outputRange: [0, 20] });
  const scale = anim.interpolate({ inputRange: [0, 1], outputRange: [16 / 24, 1] });
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      hitSlop={8}
      style={{ width: 52, height: 48, justifyContent: "center", opacity: disabled ? 0.38 : 1 }}
    >
      <View
        style={{
          width: 52,
          height: 32,
          borderRadius: 16,
          backgroundColor: value ? c.accent : c.bgSecondary,
          borderWidth: 2,
          borderColor: value ? c.onAccent : c.borderControl,
          justifyContent: "center",
        }}
      >
        <Animated.View
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            marginLeft: 2,
            backgroundColor: value ? c.onAccent : c.borderControl,
            alignItems: "center",
            justifyContent: "center",
            transform: [{ translateX: x }, { scale }],
          }}
        >
          {value ? <Icon name="check" size={16} color={c.accent} /> : null}
        </Animated.View>
      </View>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------------------------
// Pills, chips, segmented
// ---------------------------------------------------------------------------------------------

/** Status pill: 22 tall, full radius, `label` text, leading 6 px dot or 12 px icon. */
export function StatusPill({ label, tone = "neutral", icon, dot = true }: { label: string; tone?: "neutral" | "info" | "success" | "warning" | "danger"; icon?: IconName; dot?: boolean }) {
  const theme = useTheme();
  const c = tone === "neutral" ? theme.c : themeFor(theme.scheme, "surface").c;
  const bg = tone === "info" ? c.primarySubtle : tone === "success" ? c.successBg : tone === "warning" ? c.warningBg : tone === "danger" ? c.dangerBg : c.bgSecondary;
  const fg = tone === "info" ? c.primaryText : tone === "success" ? c.success : tone === "warning" ? c.warning : tone === "danger" ? c.danger : c.textSecondary;
  return (
    <Surface on={tone === "neutral" ? undefined : "surface"} style={{ flexDirection: "row", alignItems: "center", gap: 5, minHeight: 22, borderRadius: radius.full, paddingHorizontal: 8, backgroundColor: bg, alignSelf: "flex-start" }}>
      {icon ? <Icon name={icon} size={12} color={fg} /> : dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} /> : null}
      <Text numberOfLines={1} style={[textStyle("label"), { color: fg, lineHeight: 16 }]}>
        {label}
      </Text>
    </Surface>
  );
}

/** Kept for older imports. */
export function Badge({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "warning" | "success" | "danger" | "info" }) {
  return <StatusPill label={label} tone={tone} />;
}

/** Filter / choice chip: a step lighter than the ground; the chosen one is filled and has a tick. */
export function Chip({ label, selected, onPress, icon, disabled }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; disabled?: boolean }) {
  const { c, ground } = useTheme();
  const fg = selected ? c.onChosen : c.text;
  return (
    <Press
      ground={selected ? "surface" : undefined}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(selected), disabled: Boolean(disabled) }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={Math.max(0, (touchTarget - 36) / 2)}
      style={{
        minHeight: 36,
        paddingHorizontal: 14,
        borderRadius: radius.full,
        backgroundColor: selected ? c.chosen : ground === "surface" ? c.bgSecondary : c.quiet,
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "row",
        gap: 6,
        opacity: disabled ? 0.4 : 1,
        overflow: Platform.OS === "android" ? "hidden" : undefined,
      }}
    >
      {selected && !icon ? <Icon name="check" size={16} color={fg} /> : icon ? <Icon name={icon} size={16} color={selected ? fg : c.textSecondary} /> : null}
      <Text numberOfLines={1} style={[textStyle("subhead"), { color: fg }]}>
        {label}
      </Text>
    </Press>
  );
}

export function ChipRow({ children, scroll }: { children: ReactNode; scroll?: boolean }) {
  if (scroll) {
    return (
      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -pageInset, flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: pageInset, paddingVertical: 4 }}>
        {children}
      </ScrollView>
    );
  }
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

/** Segmented control: a `bgSecondary` pill, the chosen part filled. */
export function Segmented<T extends string>({ options, value, onChange, style }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const [w, setW] = useState(0);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const x = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    Animated.timing(x, { toValue: index, duration: reduced ? 0 : duration.normal, easing: ease, useNativeDriver: true }).start();
  }, [index, reduced]);
  const seg = w > 0 ? (w - 6) / options.length : 0;
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={[{ flexDirection: "row", backgroundColor: c.bgSecondary, borderRadius: radius.full, padding: 3, minHeight: 42 }, style]}
    >
      {seg > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 3,
            bottom: 3,
            left: 3,
            width: seg,
            borderRadius: radius.full,
            backgroundColor: c.chosen,
            transform: [{ translateX: Animated.multiply(x, seg) }],
          }}
        />
      ) : null}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.label}
            onPress={() => onChange(o.value)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 }}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[textStyle("subhead"), { color: on ? c.onChosen : c.textSecondary, fontWeight: on ? "600" : "500" }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------------------------

/** Sunken search field (spec › Inputs › Search). */
export function SearchField(props: { value: string; onChangeText: (v: string) => void; placeholder: string; label: string; autoFocus?: boolean; onSubmit?: () => void; onFocus?: () => void; onBlur?: () => void; clearLabel?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: touchTarget, borderRadius: radius.full, backgroundColor: c.field, paddingLeft: 16, paddingRight: 6 }}>
      <Icon name="search" size={20} color={c.textTertiary} />
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder}
        placeholderTextColor={c.textTertiary}
        accessibilityLabel={props.label}
        returnKeyType="search"
        onSubmitEditing={props.onSubmit}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
        selectionColor={c.primary}
        cursorColor={c.primary}
        // As high as the pill: measured from the text, the field of a value set from outside comes out too low to show it.
        style={[textStyle("callout"), { flex: 1, alignSelf: "stretch", minHeight: touchTarget, color: c.text, paddingVertical: 0, textAlignVertical: "center", lineHeight: undefined }]}
      />
      {props.value ? (
        <Pressable accessibilityRole="button" accessibilityLabel={props.clearLabel ?? "Clear"} onPress={() => props.onChangeText("")} hitSlop={10} style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: c.textTertiary, alignItems: "center", justifyContent: "center" }}>
            <Icon name="close" size={14} color={c.bg} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Text field: label above, `surface` fill on the canvas, `borderControl` outline on cards, `primary` focus border. */
export function TextField(props: {
  label?: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  helper?: string;
  error?: string | null;
  autoFocus?: boolean;
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: TextInputProps["autoCapitalize"];
  autoCorrect?: boolean;
  /** What the phone may fill in by itself. */
  autoComplete?: TextInputProps["autoComplete"];
  onSubmitEditing?: () => void;
  onBlur?: () => void;
  accessibilityLabel?: string;
  returnKeyType?: TextInputProps["returnKeyType"];
  maxLength?: number;
  /** What the eye in a `secure` field does, for screen readers. */
  revealLabel?: string;
  /** Several lines; the field grows with the text. */
  multiline?: boolean;
}) {
  const { c } = useTheme();
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const lines = useGrowing(104, 240);
  const input = useRef<TextInputInstance>(null);
  // Android ignores `autoFocus` inside a Modal (sheets) until its window has focus: focus after the slide-in.
  useEffect(() => {
    if (!props.autoFocus || isIOS) return;
    const id = setTimeout(() => input.current?.focus(), duration.panel + 50);
    return () => clearTimeout(id);
  }, []);
  return (
    <View style={{ gap: 6 }}>
      {props.label ? (
        <Txt v="subhead" color={c.text}>
          {props.label}
        </Txt>
      ) : null}
      <Surface style={{ justifyContent: "center" }}>
        <TextInput
          ref={input}
          value={props.value}
          onChangeText={props.onChangeText}
          placeholder={props.placeholder}
          placeholderTextColor={c.textTertiary}
          autoFocus={isIOS ? props.autoFocus : false}
          secureTextEntry={props.secure && !shown}
          keyboardType={props.keyboardType}
          autoCapitalize={props.autoCapitalize}
          autoCorrect={props.autoCorrect}
          autoComplete={props.autoComplete}
          onSubmitEditing={props.onSubmitEditing}
          returnKeyType={props.returnKeyType}
          multiline={props.multiline}
          onContentSizeChange={props.multiline ? lines.onContentSizeChange : undefined}
          maxLength={props.maxLength}
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          selectionColor={c.primary}
          cursorColor={c.primary}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            props.onBlur?.();
          }}
          style={[
            textStyle("body"),
            {
              minHeight: 50,
              borderRadius: radius.md,
              backgroundColor: c.surface,
              borderWidth: focused ? 2 : 1,
              borderColor: props.error ? c.danger : focused ? c.primary : c.borderControl,
              paddingLeft: focused ? 13 : 14,
              paddingRight: props.secure ? 48 : focused ? 13 : 14,
              paddingVertical: 12,
              color: c.text,
              lineHeight: undefined,
            },
            props.multiline ? { ...lines.height, textAlignVertical: "top" } : null,
          ]}
        />
        {props.secure ? (
          <IconButton icon={shown ? "eyeOff" : "eye"} label={props.revealLabel ?? ""} selected={shown} color={c.textSecondary} size={40} onPress={() => setShown(!shown)} style={{ position: "absolute", right: 5 }} />
        ) : null}
      </Surface>
      {props.error ? (
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          <Icon name="error" size={16} color={c.danger} />
          <Txt v="footnote" color={c.danger} style={{ flex: 1 }}>
            {props.error}
          </Txt>
        </View>
      ) : props.helper ? (
        <Txt v="footnote" color={c.textTertiary}>
          {props.helper}
        </Txt>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------------------------

export function Banner({ kind = "info", text, title, action }: { kind?: "info" | "success" | "warning" | "error"; text: string; title?: string; action?: { label: string; onPress: () => void } }) {
  const { c } = themeFor(useTheme().scheme, "surface");
  const bg = kind === "success" ? c.successBg : kind === "warning" ? c.warningBg : kind === "error" ? c.dangerBg : c.primarySubtle;
  // The tints are light ground: their words are those of a white card.
  const fg = kind === "success" ? c.success : kind === "warning" ? c.warning : kind === "error" ? c.danger : c.primaryText;
  const icon: IconName = kind === "success" ? "checkCircle" : kind === "info" ? "info" : kind === "error" ? "error" : "warning";
  return (
    <Surface accessibilityRole={kind === "error" || kind === "warning" ? "alert" : undefined} style={{ backgroundColor: bg, borderRadius: radius.md, paddingVertical: 12, paddingHorizontal: 14, flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
      <Icon name={icon} size={20} color={fg} style={{ marginTop: isCjkText() ? 1 : 0 }} />
      <View style={{ flex: 1, gap: 4 }}>
        {title ? (
          <Txt v="subhead" weight="600" color={c.text}>
            {title}
          </Txt>
        ) : null}
        <Txt v="footnote" color={c.text} room={13} style={{ fontSize: 14, lineHeight: isCjkText() ? 21 : 20 }}>
          {text}
        </Txt>
        {action ? (
          <View style={{ alignSelf: "flex-start", marginTop: 2 }}>
            <TextLink label={action.label} onPress={action.onPress} color={fg} />
          </View>
        ) : null}
      </View>
    </Surface>
  );
}

/** Empty state (spec › Empty states): composed 120 px illustration, `headline`, body ≤ 36ch, actions. */
export function EmptyState({ icon = "scan", title, body, children, compact }: { icon?: IconName; title: string; body?: string; children?: ReactNode; compact?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: compact ? 16 : 32, paddingHorizontal: 8 }}>
      <EmptyArt icon={icon} size={compact ? 96 : layout.emptyIllustration} />
      <Txt v="headline" center style={{ marginTop: 12, maxWidth: 320 }}>
        {title}
      </Txt>
      {body ? (
        <Txt v="secondary" color={c.textSecondary} center room={14} style={{ maxWidth: 300 }}>
          {body}
        </Txt>
      ) : null}
      {children ? <View style={{ gap: 10, alignSelf: "stretch", marginTop: 16 }}>{children}</View> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------------------------

/** How much of the screen the keyboard covers, in dp. */
export function useKeyboardHeight(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    // How much of the screen the keyboard covers. Android's reported height leaves out the navigation-bar strip
    // under the keys (edge-to-edge), so measure from the keyboard's top edge instead.
    const show = Keyboard.addListener(isIOS ? "keyboardWillShow" : "keyboardDidShow", (e) =>
      setH(!isIOS && e.endCoordinates.screenY > 0 ? Dimensions.get("screen").height - e.endCoordinates.screenY : e.endCoordinates.height),
    );
    const hide = Keyboard.addListener(isIOS ? "keyboardWillHide" : "keyboardDidHide", () => setH(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return h;
}

/**
 * Bottom sheet (spec › Overlays): `elevated`, `xl` top corners, grabber, `overlay` scrim.
 * Slides up (300 ms); reduced motion fades. Drag the grabber down or tap the scrim to close.
 */
export function Sheet({
  visible,
  onClose,
  title,
  header,
  children,
  footer,
  closeLabel,
  background,
}: {
  visible: boolean;
  onClose: () => void;
  /** Names the sheet for assistive tech, and is shown unless `header` replaces it. */
  title: string;
  /** Own header row (document menu); the close button stays. */
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  closeLabel?: string;
  /** Default `elevated`. Sheets made of white cards are green like a screen. */
  background?: string;
}) {
  // A sheet may be opened from inside a card: what it stands on is its own affair.
  const ground = background ? "canvas" : "surface";
  const { c, shadow } = themeFor(useTheme().scheme, ground);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const keyboard = useKeyboardHeight();
  const [mounted, setMounted] = useState(visible);
  const progress = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      drag.setValue(0);
      Animated.timing(progress, { toValue: 1, duration: reduced ? duration.normal : duration.panel, easing: ease, useNativeDriver: true }).start();
    } else if (mounted) {
      Animated.timing(progress, { toValue: 0, duration: Math.round(duration.panel * 0.7), easing: easeExit, useNativeDriver: true }).start(({ finished }) => finished && setMounted(false));
    }
  }, [visible]);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 96 || g.vy > 1.2) onCloseRef.current();
        else Animated.timing(drag, { toValue: 0, duration: duration.normal, easing: ease, useNativeDriver: true }).start();
      },
    }),
  ).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  if (!mounted) return null;
  const translateY = reduced ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [height * 0.6, 0] });
  const typing = !isIOS && keyboard > 0;
  const below = typing ? 16 : Math.max(insets.bottom, 16);
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay, opacity: progress }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={closeLabel ?? "Close"} style={{ flex: 1 }} onPress={onClose} />
        </Animated.View>
        <KeyboardAvoidingView behavior={isIOS ? "padding" : undefined} style={{ maxHeight: height - insets.top - 24, width: "100%", maxWidth: SHEET_COLUMN, alignSelf: "center" }}>
          <Animated.View
            accessibilityViewIsModal
            style={{
              // Long content scrolls inside; the footer stays in view.
              flexShrink: 1,
              backgroundColor: background ? c.bg : c.elevated,
              borderTopLeftRadius: radius.xl,
              borderTopRightRadius: radius.xl,
              boxShadow: shadow.lg,
              // Without a footer a long list goes on to the lower edge of the screen; cut off above the home bar it looked broken.
              paddingBottom: (typing ? keyboard : 0) + (footer ? below : 0),
              opacity: reduced ? progress : 1,
              transform: [{ translateY: Animated.add(translateY, drag) }],
            }}
          >
            <Ground on={ground}>
              <View {...pan.panHandlers} style={{ paddingTop: 8, paddingBottom: 4 }}>
                <View style={{ alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: c.borderStrong }} />
                <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 20, paddingRight: 12, paddingTop: 8, minHeight: 48, gap: 8 }}>
                  {header ? (
                    <View style={{ flex: 1 }}>{header}</View>
                  ) : (
                    <Txt v="headline" header style={{ flex: 1, fontSize: 19 }}>
                      {title}
                    </Txt>
                  )}
                  <IconButton icon="close" label={closeLabel ?? "Close"} onPress={onClose} size={32} color={c.textSecondary} style={{ backgroundColor: c.bgSecondary, borderRadius: 11 }} />
                </View>
              </View>
              <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 + (footer ? 0 : below), gap: 12 }} style={{ flexGrow: 0 }}>
                <ColumnLimit max={SHEET_COLUMN} framed>
                  {children}
                </ColumnLimit>
              </ScrollView>
              {footer ? <View style={{ paddingHorizontal: 20, paddingTop: 8, gap: 8 }}>{footer}</View> : null}
            </Ground>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

/** A choice list inside a sheet: radio-style rows with a check on the selected one. */
export function OptionList<T extends string | number>({ options, value, onChange }: { options: { value: T; label: string; desc?: string }[]; value: T | null; onChange: (v: T) => void }) {
  const { c } = useTheme();
  return (
    <View style={{ borderRadius: radius.md, backgroundColor: c.bgSecondary, overflow: "hidden" }}>
      {options.map((o, i) => (
        <Fragment key={String(o.value)}>
          {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 16 }} /> : null}
          <ListRow title={o.label} subtitle={o.desc} selected={o.value === value} onPress={() => onChange(o.value)} />
        </Fragment>
      ))}
    </View>
  );
}

/** Action rows inside a sheet ("More"): icon, label, optional value; full-bleed press feedback. */
export function MenuList({ items }: { items: { icon: IconName; label: string; onPress: () => void; danger?: boolean; value?: string; disabled?: boolean }[] }) {
  const { c } = useTheme();
  return (
    <View style={{ marginHorizontal: -20 }}>
      {items.map((it) => (
        <Press
          key={it.label}
          accessibilityRole="button"
          accessibilityLabel={it.value ? `${it.label}, ${it.value}` : it.label}
          accessibilityState={{ disabled: Boolean(it.disabled) }}
          disabled={it.disabled}
          onPress={it.onPress}
          feedback="highlight"
          style={{ flexDirection: "row", alignItems: "center", gap: 16, minHeight: touchTarget + 4, paddingHorizontal: 20, opacity: it.disabled ? 0.4 : 1 }}
        >
          <Icon name={it.icon} size={22} color={it.danger ? c.danger : c.textSecondary} />
          <Txt v="callout" color={it.danger ? c.danger : c.text} style={{ flex: 1 }} lines={1}>
            {it.label}
          </Txt>
          {it.value ? (
            <Txt v="subhead" color={c.textTertiary} lines={1} style={{ maxWidth: "50%" }}>
              {it.value}
            </Txt>
          ) : null}
        </Press>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

/** Scrolling content of a screen; the `Canvas` behind it stays where it is. iOS large titles collapse with `contentInsetAdjustmentBehavior`. */
export function Screen({
  children,
  scroll = true,
  style,
  gap = 24,
  bottom = 32,
  safeBottom = true,
  onScroll,
}: {
  children: ReactNode;
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
  gap?: number;
  /** Extra room at the end (e.g. above a bottom bar). */
  bottom?: number;
  /** False when a bar below the screen already keeps clear of the home indicator. */
  safeBottom?: boolean;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
}) {
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  if (!scroll) return <View style={[{ flex: 1 }, style]}>{children}</View>;
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentInsetAdjustmentBehavior="automatic"
      onScroll={onScroll}
      scrollEventThrottle={onScroll ? 32 : undefined}
      contentContainerStyle={[{ paddingHorizontal: pageInset + side, paddingTop: 12, paddingBottom: (safeBottom ? insets.bottom : 0) + bottom, gap }, style]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {children}
    </ScrollView>
  );
}

/** Kept for older imports: a titled block of content. */
export function Section({ title, children, action }: { title?: string; children: ReactNode; action?: { label: string; onPress: () => void } }) {
  return (
    <View>
      {title ? <GroupLabel action={action}>{title}</GroupLabel> : null}
      <View style={{ gap: 8 }}>{children}</View>
    </View>
  );
}

/** Labels under the pictures in a bar have a fifth or a sixth of the screen each: larger type would be cut off there ("Documen…"). */
export const BAR_LABEL = 1.15;

/**
 * Bottom action bar (spec › Mobile screens › Document): `surface` with a hairline top, icon-plus-label
 * actions of equal width, above the safe area.
 */
export function ActionBar({ actions }: { actions: { icon: IconName; label: string; onPress: () => void; disabled?: boolean; danger?: boolean }[] }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  useDarkBottom();
  return (
    <Surface on="forest"
      style={{
        flexDirection: "row",
        backgroundColor: c.bar,
        paddingHorizontal: 8 + side,
        paddingTop: 6,
        paddingBottom: Math.max(insets.bottom, 8),
      }}
    >
      {actions.map((a) => {
        const fg = a.disabled ? c.textDisabled : a.danger ? c.danger : c.text;
        return (
          <Press
            key={a.label}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            accessibilityState={{ disabled: Boolean(a.disabled) }}
            disabled={a.disabled}
            onPress={a.onPress}
            feedback="scale"
            ripple="borderless"
            style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 4, minHeight: 56 }}
          >
            <Icon name={a.icon} size={24} color={fg} />
            <Text numberOfLines={1} maxFontSizeMultiplier={BAR_LABEL} adjustsFontSizeToFit minimumFontScale={0.75} style={[textStyle("label"), { color: a.disabled ? c.textDisabled : a.danger ? c.danger : c.textSecondary }]}>
              {a.label}
            </Text>
          </Press>
        );
      })}
    </Surface>
  );
}

/** How far the canvas grows over what goes on below a bar. */
const VEIL = 22;

/** What scrolls under a bar at the bottom fades into it instead of being cut off by an edge. Stands on the bar, over the content. */
export function BottomVeil() {
  const { c } = useTheme();
  return <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: -VEIL, height: VEIL, backgroundImage: `linear-gradient(to top, ${c.bg}, ${alpha(c.bg, 0)})` }} />;
}

/** Bar pinned to the bottom (above the safe area): primary actions on onboarding, review, tools. `veil` false: it stands on something else than the canvas. */
export function BottomBar({ children, style, veil = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; veil?: boolean }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { window } = useColumn();
  return (
    <View style={[{ paddingHorizontal: Math.max(pageInset, (window - BUTTON_COLUMN) / 2), paddingTop: 12, paddingBottom: Math.max(insets.bottom, 12) + 4, backgroundColor: veil ? c.bg : undefined, gap: 10 }, style]}>
      {veil ? <BottomVeil /> : null}
      {children}
    </View>
  );
}
