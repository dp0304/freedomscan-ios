/**
 * Where a screen, a card or a sheet begins: each says what its content stands on, and everything inside (`Txt`, `Icon`,
 * buttons, chips, fields) takes its colours from there. See theme.ts.
 */
import { useContext, type ReactNode, type Ref } from "react";
import {
  ActivityIndicator as Spinner,
  StyleSheet,
  Text as PlainText,
  TextInput as PlainInput,
  View as PlainView,
  type ActivityIndicatorProps,
  type ColorValue,
  type TextInputInstance,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewProps,
} from "react-native";
import { inkOn, ThemeContext, themeFor, type Ground as GroundName, type Theme } from "./theme.ts";

/** Changes the ground without drawing anything. `on` undefined: it stays as it is. */
export function Ground({ on = "surface", children }: { on?: GroundName | undefined; children: ReactNode }) {
  const theme = useContext(ThemeContext);
  return theme.ground === on ? <>{children}</> : <ThemeContext.Provider value={themeFor(theme.scheme, on)}>{children}</ThemeContext.Provider>;
}

/** The green ground of a screen, from edge to edge. */
export function Canvas({ style, children, ...rest }: ViewProps) {
  const theme = useContext(ThemeContext);
  return (
    <PlainView {...rest} style={[{ flex: 1, backgroundColor: theme.c.bg, backgroundImage: theme.fx.canvas }, style]}>
      <Ground on="canvas">{children}</Ground>
    </PlainView>
  );
}

/** A `View` with a light background (`surface`, `elevated`, paper, a pale tint): what stands in it is dark in light mode. */
export function Surface({ on = "surface", style, children, ...rest }: ViewProps & { on?: GroundName | undefined }) {
  const theme = useContext(ThemeContext);
  const ground = on ?? theme.ground;
  return (
    <PlainView {...rest} style={boxed(themeFor(theme.scheme, ground), style)}>
      <Ground on={ground}>{children}</Ground>
    </PlainView>
  );
}

const ink = (theme: Theme, color: ColorValue | null | undefined): ColorValue | undefined => (typeof color === "string" ? inkOn(theme, color) : (color ?? undefined));
/** The style again when its colour belongs to the other ground. */
function inked(theme: Theme, style: TextProps["style"]): TextProps["style"] {
  const asked = (StyleSheet.flatten(style) as TextStyle | undefined)?.color;
  const color = ink(theme, asked);
  return color === asked ? style : [style, { color }];
}

const LINES = ["borderColor", "borderLeftColor", "borderTopColor", "borderBottomColor", "backgroundColor"] as const;
/** Outlines and dots drawn in the colour of a role take the ink of the ground, too. */
export function boxed<S extends ViewProps["style"]>(theme: Theme, style: S): S {
  if (theme.scheme === "dark") return style;
  const asked = StyleSheet.flatten(style) as Record<string, unknown> | undefined;
  let own: Record<string, ColorValue | undefined> | null = null;
  for (const k of LINES) {
    const was = asked?.[k];
    if (typeof was !== "string") continue;
    const now = inkOn(theme, was);
    if (now !== was) (own ??= {})[k] = now;
  }
  return own ? ([style, own] as unknown as S) : style;
}

/** A view whose outline or filling has the colour of a role (`borderControl`, `primary`, `warning` …). Plain boxes need no more than React Native's. */
export function View({ style, ...rest }: ViewProps) {
  return <PlainView {...rest} style={boxed(useContext(ThemeContext), style)} />;
}

/** React Native's own, with the ink of the ground they stand on (`inkOn`). Import them from here instead. */
export function Text({ style, ref, ...rest }: TextProps & { ref?: Ref<never> }) {
  return <PlainText {...rest} ref={ref as never} style={inked(useContext(ThemeContext), style)} />;
}
export function TextInput({ style, placeholderTextColor, selectionColor, cursorColor, ref, ...rest }: TextInputProps & { ref?: Ref<TextInputInstance> }) {
  const theme = useContext(ThemeContext);
  return <PlainInput {...rest} ref={ref} placeholderTextColor={ink(theme, placeholderTextColor)} selectionColor={ink(theme, selectionColor)} cursorColor={ink(theme, cursorColor)} style={boxed(theme, inked(theme, style))} />;
}
export function ActivityIndicator({ color, ...rest }: ActivityIndicatorProps) {
  return <Spinner {...rest} color={ink(useContext(ThemeContext), color)} />;
}
