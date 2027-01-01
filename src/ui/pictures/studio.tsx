/**
 * Frame of the picture tools: the result large on the canvas, one panel of options below it, the
 * tools of that panel as tabs, and the main action at the bottom. From the bottom up: action, tabs,
 * options, picture.
 */
import Slider from "@react-native-community/slider";
import * as Haptics from "expo-haptics";
import { Stack } from "expo-router";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { type LayoutChangeEvent, PixelRatio, ScrollView, type ScrollViewInstance, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { bringInto } from "../../lib/strip.ts";
import { useApp } from "../../state/app.tsx";
import { SHEET_COLUMN, useColumn } from "../column.tsx";
import { Swatches } from "../editor/controls.tsx";
import { errorText } from "../errors.ts";
import { Canvas, Surface } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { BAR_LABEL, Button, SurfaceGround, Txt } from "../kit.tsx";
import { isReducedMotion } from "../motion.ts";
import { NavBar } from "../nav-bar.tsx";
import { Press } from "../press.tsx";
import { ProgressBar } from "../progress.tsx";
import { alpha, camera, isCjkText, onCamera, radius, type Scheme, touchTarget, useTheme } from "../theme.ts";
import type { Rendered } from "./use-render.ts";

export interface StudioTab<T extends string = string> {
  id: T;
  icon: IconName;
  label: string;
  /** A small dot: this option is on. */
  dot?: boolean;
}
export interface SideAction {
  icon: IconName;
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
}
export interface MainAction {
  title: string;
  icon?: IconName;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
}

/** Height of the options area; every tab fits in it, so the picture does not jump between tabs. */
export const OPTIONS_H = 112;
/** Text size in the small buttons next to the main one. They are 52 wide, so it grows only a little with the system's font. */
const SIDE_LABEL = 10;

export function Studio<T extends string>({
  title,
  subtitle,
  onTitle,
  titleHint,
  busy,
  actions,
  onBack,
  stage,
  wait,
  float,
  tabs,
  tab,
  onTab,
  options,
  optionsHeight = OPTIONS_H,
  side = [],
  main,
}: {
  title: string;
  subtitle?: string;
  onTitle?: () => void;
  titleHint?: string;
  busy?: boolean;
  actions?: ReactNode;
  onBack?: () => void;
  /** Draws the result into the free space. */
  stage: (box: { width: number; height: number }) => ReactNode;
  /** Nothing can be shown yet (or this preview has not come): the stage says so once that takes longer than a moment, and why when it failed. */
  wait?: boolean | Pick<Rendered<unknown>, "value" | "busy" | "error" | "again">;
  /** Over the lower edge of the stage: page counter, hints. */
  float?: ReactNode;
  tabs?: readonly StudioTab<T>[];
  tab?: T;
  onTab?: (id: T) => void;
  options?: ReactNode;
  optionsHeight?: number;
  side?: readonly SideAction[];
  main: MainAction;
}) {
  const { c, shadow, fx } = useTheme();
  const insets = useSafeAreaInsets();
  const { side: free, window } = useColumn();
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  return (
    <Canvas>
      <Stack.Screen options={{ headerShown: false }} />
      <NavBar title={title} subtitle={subtitle} onTitle={onTitle} titleHint={titleHint} busy={busy} actions={actions} onBack={onBack} />
      <View
        style={{ flex: 1, overflow: "hidden" }}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setBox((b) => (b && Math.abs(b.width - width) < 1 && Math.abs(b.height - height) < 1 ? b : { width, height }));
        }}
      >
        {box && box.height > 40 ? stage(box) : null}
        {wait === true || (wait && wait.value === null && wait.busy) ? <StageWait /> : wait && wait.value === null && wait.error ? <StageFault error={wait.error} again={wait.again} /> : null}
        {float ? (
          <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 10, alignItems: "center" }}>
            {float}
          </View>
        ) : null}
      </View>
      <Surface
        style={{
          backgroundColor: c.surface,
          borderTopLeftRadius: radius.xl,
          borderTopRightRadius: radius.xl,
          boxShadow: fx.rise,
          paddingBottom: Math.max(insets.bottom, 10),
        }}
      >
        {options ? (
          <View style={{ height: optionsHeight, justifyContent: "center", paddingTop: 8 }}>
            <SurfaceGround>{options}</SurfaceGround>
          </View>
        ) : null}
        {tabs && tabs.length > 1 ? (
          <View accessibilityRole="tablist" style={{ flexDirection: "row", paddingHorizontal: 8 + free, paddingTop: options ? 0 : 6 }}>
            {tabs.map((x) => (
              <Tab key={x.id} tab={x} on={x.id === tab} onPress={() => onTab?.(x.id)} />
            ))}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: Math.max(16, (window - SHEET_COLUMN) / 2), paddingTop: 8 }}>
          {side.map((a) => (
            <Press
              key={a.label}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              accessibilityState={{ disabled: Boolean(a.disabled || a.busy), busy: Boolean(a.busy) }}
              disabled={a.disabled || a.busy}
              onPress={a.onPress}
              style={{ width: 52, height: 50, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: c.bgSecondary, opacity: a.disabled || a.busy ? 0.4 : 1, overflow: "hidden" }}
            >
              <Icon name={a.icon} size={22} color={c.text} />
              <Txt v="caption" lines={1} color={c.textSecondary} style={{ fontSize: SIDE_LABEL * Math.min(1, 1.15 / PixelRatio.getFontScale()), lineHeight: 13, letterSpacing: 0 }}>
                {a.label}
              </Txt>
            </Press>
          ))}
          <Button kind="hero" icon={main.icon} title={main.title} loading={main.busy} disabled={main.disabled} onPress={main.onPress} style={{ flex: 1, boxShadow: shadow.xs }} />
        </View>
      </Surface>
    </Canvas>
  );
}

/** In the middle of an empty stage. `text`: what is being done; `value`: how far (0..1), null when nobody can tell. */
export function StageWait({ text, value = null }: { text?: string; value?: number | null }) {
  const { t } = useApp();
  // Most previews are there in a moment: until then nothing flickers.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <View pointerEvents="none" accessibilityLiveRegion="polite" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", gap: 18, paddingHorizontal: 32, paddingBottom: 32 }]}>
      <Txt v="headline" center>
        {text ?? t("pi.wait")}
      </Txt>
      <ProgressBar value={value} width={200} />
    </View>
  );
}

/** The preview did not come: why, and a way to try again. */
function StageFault({ error, again }: { error: unknown; again: () => void }) {
  const { t } = useApp();
  return (
    <View accessibilityLiveRegion="polite" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", gap: 18, paddingHorizontal: 32, paddingBottom: 32 }]}>
      <Txt v="headline" center>
        {errorText(t, error) ?? t("er.failed")}
      </Txt>
      <Button kind="tonal" size="md" title={t("common.retry")} onPress={again} />
    </View>
  );
}

function Tab<T extends string>({ tab, on, onPress }: { tab: StudioTab<T>; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const fg = on ? c.primaryText : c.textSecondary;
  return (
    <Press accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: on }} onPress={onPress} ripple={false} scaleOnAndroid style={{ flex: 1, minHeight: 52, alignItems: "center", justifyContent: "center", gap: 2 }}>
      <View style={{ width: 52, height: 27, alignItems: "center", justifyContent: "center" }}>
        <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, borderRadius: 14, backgroundColor: c.primarySubtle, opacity: on ? 1 : 0 }} />
        <Icon name={tab.icon} size={21} color={fg} filled={on} />
        {tab.dot ? <View style={{ position: "absolute", top: 3, right: 11, width: 7, height: 7, borderRadius: 4, backgroundColor: c.primary }} /> : null}
      </View>
      <Txt v="caption" lines={1} color={fg} maxScale={BAR_LABEL} fit style={{ fontSize: 11.5, lineHeight: isCjkText() ? 16 : 14, letterSpacing: 0, fontWeight: on ? "600" : "500" }}>
        {tab.label}
      </Txt>
    </Press>
  );
}

type Placed = { x: number; width: number };
const Strip = createContext<((item: Placed) => void) | null>(null);

/** Give the result to `onLayout` of a direct child of a strip: while it is chosen, the strip keeps it in view. */
function useChosen(on: boolean): (e: LayoutChangeEvent) => void {
  const bring = useContext(Strip);
  const at = useRef<Placed | null>(null);
  useEffect(() => {
    if (on && at.current) bring?.(at.current);
  }, [on]);
  return (e) => {
    const { x, width } = e.nativeEvent.layout;
    at.current = { x, width };
    if (on) bring?.(at.current);
  };
}

/** Anything else that can be chosen in a strip. */
export function InStrip({ on, children }: { on: boolean; children: ReactNode }) {
  return <View onLayout={useChosen(on)}>{children}</View>;
}

/** Scrolls sideways and starts where the chosen one is; what was chosen last time is never out of sight. */
function ChosenStrip({ children, style, contentStyle, place }: { children: ReactNode; style: StyleProp<ViewStyle>; contentStyle: StyleProp<ViewStyle>; place?: { current: number } }) {
  const list = useRef<ScrollViewInstance>(null);
  const [from] = useState({ x: place?.current ?? 0, y: 0 });
  const now = useRef<{ x: number; view: number; whole: number; item: Placed | null; shown: boolean }>({ x: from.x, view: 0, whole: 0, item: null, shown: false });
  const show = () => {
    const s = now.current;
    if (!s.item || s.view === 0 || s.whole === 0) return;
    const x = bringInto(s.item, s, !s.shown);
    if (Math.abs(x - s.x) > 1) list.current?.scrollTo({ x, animated: s.shown && !isReducedMotion() });
    s.x = x;
    s.shown = true;
    s.item = null;
  };
  const [bring] = useState(() => (item: Placed) => {
    now.current.item = item;
    show();
  });
  return (
    <ScrollView
      ref={list}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentOffset={from}
      scrollEventThrottle={64}
      onScroll={(e) => {
        now.current.x = e.nativeEvent.contentOffset.x;
        if (place) place.current = now.current.x;
      }}
      onLayout={(e) => {
        now.current.view = e.nativeEvent.layout.width;
        show();
      }}
      onContentSizeChange={(w) => {
        now.current.whole = w;
        show();
      }}
      style={style}
      contentContainerStyle={contentStyle}
    >
      <Strip.Provider value={bring}>{children}</Strip.Provider>
    </ScrollView>
  );
}

/** Options side by side, more of them than fit. `place` remembers how far it was scrolled when the strip goes away and comes back. */
export function OptionStrip({ children, gap = 8, style, place }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle>; place?: { current: number } }) {
  const { side } = useColumn();
  return (
    <ChosenStrip place={place} style={{ flexGrow: 0 }} contentStyle={[{ gap, paddingHorizontal: 16 + side, paddingVertical: 5, alignItems: "center" }, style]}>
      {children}
    </ChosenStrip>
  );
}

/** A choice with a small drawing of what it does. */
export function OptionTile({ label, on, onPress, children, width = 68, height = 62, disabled }: { label: string; on: boolean; onPress: () => void; children: ReactNode; width?: number; height?: number; disabled?: boolean }) {
  const { c } = useTheme();
  const placed = useChosen(on);
  return (
    <Press
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled: Boolean(disabled) }}
      onLayout={placed}
      disabled={disabled}
      onPress={() => {
        if (!on) void Haptics.selectionAsync().catch(() => undefined);
        onPress();
      }}
      ripple={false}
      scaleOnAndroid
      style={{ width, alignItems: "center", gap: 5, opacity: disabled ? 0.4 : 1 }}
    >
      <Surface on={on ? "surface" : undefined} style={{ width, height, borderRadius: radius.md, alignItems: "center", justifyContent: "center", overflow: "hidden", backgroundColor: on ? c.primarySubtle : c.bgSecondary, borderWidth: 2, borderColor: on ? c.chosen : "transparent" }}>{children}</Surface>
      <Txt v="caption" lines={1} color={on ? c.primaryText : c.textSecondary} fit style={{ fontWeight: on ? "600" : "500", letterSpacing: 0 }}>
        {label}
      </Txt>
    </Press>
  );
}

/** A value from least to most, with its name and what it is now. */
export function ValueSlider({ label, value, min, max, step = 1, format, onChange, onDone, marks }: { label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string; onChange: (v: number) => void; onDone?: (v: number) => void; /** Words at both ends. */ marks?: readonly [string, string] }) {
  const { c } = useTheme();
  const { side } = useColumn();
  // Not driven while a finger is on it: that makes the thumb jump.
  const [from, setFrom] = useState({ n: 0, value });
  const [own, setOwn] = useState(value);
  useEffect(() => {
    if (Math.abs(own - value) < step / 2) return;
    setOwn(value);
    setFrom((f) => ({ n: f.n + 1, value }));
  }, [value]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: touchTarget, paddingHorizontal: 18 + side }}>
      <Txt v="subhead" lines={1} style={{ minWidth: 48, maxWidth: 96 }}>
        {label}
      </Txt>
      {marks ? (
        <Txt v="caption" color={c.textTertiary}>
          {marks[0]}
        </Txt>
      ) : null}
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
        onSlidingComplete={(v) => onDone?.(v)}
        minimumTrackTintColor={c.primary}
        maximumTrackTintColor={c.borderStrong}
        thumbTintColor={c.primary}
      />
      {marks ? (
        <Txt v="caption" color={c.textTertiary}>
          {marks[1]}
        </Txt>
      ) : null}
      {format ? (
        <Txt v="footnote" color={c.textSecondary} tabular style={{ minWidth: 42, textAlign: "right" }}>
          {format(own)}
        </Txt>
      ) : null}
    </View>
  );
}

/** Words to choose from, in one line; for few short options. */
export function WordChoice<T extends string | number>({ label, options, value, onChange }: { label?: string; options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { c } = useTheme();
  const { side } = useColumn();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: touchTarget, paddingLeft: 18 + side }}>
      {label ? (
        <Txt v="subhead" lines={1} style={{ minWidth: 48, maxWidth: 110 }}>
          {label}
        </Txt>
      ) : null}
      <ChosenStrip style={{ flex: 1, flexGrow: 1 }} contentStyle={{ gap: 6, paddingRight: 16 + side, alignItems: "center" }}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <InStrip key={String(o.value)} on={on}>
              <Press ground={on ? "surface" : undefined}
                accessibilityRole="radio"
                accessibilityLabel={label ? `${label}, ${o.label}` : o.label}
                accessibilityState={{ checked: on }}
                onPress={() => onChange(o.value)}
                hitSlop={{ top: 6, bottom: 6 }}
                style={{ minHeight: 36, minWidth: 44, paddingHorizontal: 13, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.chosen : c.bgSecondary, overflow: "hidden" }}
              >
                <Txt v="subhead" lines={1} color={on ? c.onChosen : c.text} style={{ fontWeight: on ? "600" : "500" }}>
                  {o.label}
                </Txt>
              </Press>
            </InStrip>
          );
        })}
      </ChosenStrip>
    </View>
  );
}

export const PAPER_COLORS = ["#FFFFFF", "#F4EFE4", "#EAF1FF", "#EAF7F0", "#FFF0EC", "#101828"] as const;

export function ColorRow({ label, colors, value, onChange, more }: { label: string; colors: readonly string[]; value: string; onChange: (c: string) => void; more?: boolean }) {
  const { side } = useColumn();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: touchTarget, paddingLeft: 18 + side }}>
      <Txt v="subhead" lines={1} style={{ minWidth: 48, maxWidth: 96 }}>
        {label}
      </Txt>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 12 + side }}>
        <Swatches colors={colors} value={value} onChange={onChange} more={more ?? false} />
      </ScrollView>
    </View>
  );
}

/** Two or three rows of options in one tab. */
export function OptionRows({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1, justifyContent: "space-evenly" }}>{children}</View>;
}

/** Under the small dark labels that float over a stage. */
export const stagePill = (scheme: Scheme): string => (scheme === "dark" ? alpha(camera.chip, 0.94) : alpha(camera.panel, 0.84));

/** Small dark label on the stage: "2 / 5", or a hint. */
export function StagePill({ text, icon, onPress, label }: { text: string; icon?: IconName; onPress?: () => void; label?: string }) {
  const { c, scheme } = useTheme();
  const fg = onCamera;
  return (
    <Press
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={label ?? text}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={8}
      style={{ minHeight: 30, maxWidth: "88%", borderRadius: 15, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: stagePill(scheme), overflow: "hidden", borderWidth: scheme === "dark" ? StyleSheet.hairlineWidth : 0, borderColor: c.borderStrong }}
    >
      {icon ? <Icon name={icon} size={15} color={fg} /> : null}
      <Txt v="footnote" lines={2} color={fg} tabular style={{ fontWeight: "500", flexShrink: 1 }}>
        {text}
      </Txt>
    </Press>
  );
}

/** A dashed tile that brings something new in. */
export function AddTile({ icon, label, onPress, width = 76, height = 84, disabled }: { icon: IconName; label: string; onPress: () => void; width?: number; height?: number; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress} style={{ width, height, borderRadius: radius.md, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.borderStrong, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 4, overflow: "hidden", opacity: disabled ? 0.4 : 1 }}>
      <Icon name={icon} size={22} color={c.primary} />
      <Txt v="caption" lines={1} color={c.textSecondary} style={{ letterSpacing: 0 }}>
        {label}
      </Txt>
    </Press>
  );
}

/** Something to do with the picture, or, with `on`, something that is on or off. */
export function ActionTile({ icon, label, on, onPress, width = 88, disabled }: { icon: IconName; label: string; on?: boolean; onPress: () => void; width?: number; disabled?: boolean }) {
  const { c } = useTheme();
  const toggles = on !== undefined;
  return (
    <Press ground={on ? "surface" : undefined}
      accessibilityRole={toggles ? "switch" : "button"}
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), ...(toggles ? { checked: on } : {}) }}
      disabled={disabled}
      onPress={() => {
        if (toggles) void Haptics.selectionAsync().catch(() => undefined);
        onPress();
      }}
      style={{ width, height: 78, borderRadius: radius.md, borderWidth: 2, borderColor: on ? c.chosen : "transparent", backgroundColor: on ? c.primarySubtle : c.bgSecondary, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 4, overflow: "hidden", opacity: disabled ? 0.4 : 1 }}
    >
      <Icon name={icon} size={23} color={on ? c.primary : c.text} filled={on} />
      <Txt v="caption" lines={1} color={on ? c.primaryText : c.textSecondary} style={{ letterSpacing: 0, fontWeight: on ? "600" : "500" }}>
        {label}
      </Txt>
      {on ? (
        <View style={{ position: "absolute", top: 5, right: 5 }}>
          <Icon name="checkCircle" size={16} color={c.primary} filled />
        </View>
      ) : null}
    </Press>
  );
}

/** What is filled in for one field; a tap opens the form. */
export function FieldTile({ label, value, empty, onPress, width = 142 }: { label: string; value: string; empty: string; onPress: () => void; width?: number }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={`${label}, ${value || empty}`} onPress={onPress} style={{ width, height: 76, borderRadius: radius.md, backgroundColor: c.bgSecondary, padding: 12, justifyContent: "space-between", overflow: "hidden" }}>
      <Txt v="caption" lines={1} color={c.textSecondary} style={{ letterSpacing: 0 }}>
        {label}
      </Txt>
      <Txt v="subhead" lines={1} color={value ? c.text : c.textTertiary} weight={value ? "600" : "400"}>
        {value.replace(/\s+/g, " ") || empty}
      </Txt>
    </Press>
  );
}
