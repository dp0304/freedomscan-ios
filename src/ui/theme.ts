/**
 * Theme for the app ("Quiet Paper", docs/design/visual-language.md): semantic colours, elevation and
 * type roles from @freedomscan/ui/tokens, resolved per colour scheme and platform.
 * Components read everything through `useTheme()`; no raw hex in screens.
 */
import { brand, camera, gradient, layout, motion, pageMargin, radius, semantic, shadow, space, typography } from "@freedomscan/ui/tokens";
import { createContext, useContext } from "react";
import { Dimensions, Platform } from "react-native";

export type Colors = { [K in keyof typeof semantic.light]: string };
export type Shadows = { [K in keyof typeof shadow.light]: string };
export type Scheme = "light" | "dark";

/** Extra per-scheme values that tokens.css has but tokens.ts does not (yet). */
export interface Effects {
  /** Top sheen on filled buttons (`--fs-highlight`). */
  highlight: string;
  /** Android ripple / pressed overlay on any surface. */
  ripple: string;
  /** Pressed row background on iOS (the "highlight" idiom). */
  pressed: string;
  /** Paper is never inverted; in dark mode thumbnails are dimmed (≈ brightness .92) by this veil. */
  paperDim: string;
}

export interface Theme {
  scheme: Scheme;
  c: Colors;
  shadow: Shadows;
  fx: Effects;
}

export const colorsFor = (scheme: Scheme): Colors => (scheme === "dark" ? semantic.dark : semantic.light);

const EFFECTS: Record<Scheme, Effects> = {
  light: { highlight: "inset 0 1px 0 rgba(255,255,255,0.16)", ripple: "rgba(16,24,40,0.10)", pressed: semantic.light.bgSecondary, paperDim: "transparent" },
  dark: { highlight: "inset 0 1px 0 rgba(255,255,255,0.10)", ripple: "rgba(255,255,255,0.12)", pressed: semantic.dark.bgSecondary, paperDim: "rgba(0,0,0,0.08)" },
};

export function themeFor(scheme: Scheme): Theme {
  return { scheme, c: colorsFor(scheme), shadow: scheme === "dark" ? shadow.dark : shadow.light, fx: EFFECTS[scheme] };
}

export const LIGHT_THEME = themeFor("light");
export const DARK_THEME = themeFor("dark");

export const ThemeContext = createContext<Theme>(LIGHT_THEME);
export const useTheme = () => useContext(ThemeContext);

export const isIOS = Platform.OS === "ios";
export const touchTarget = isIOS ? layout.touchTarget.ios : layout.touchTarget.android;
/** Cards and list groups. */
export const cardRadius = radius.card;
/** Page margin: 16 on phones, 20 on large phones. */
export const pageInset = Dimensions.get("window").width >= 400 ? pageMargin.phoneLarge : pageMargin.phone;
/** Height of the compact top bar (iOS navigation bar / Android small top app bar). */
export const barHeight = isIOS ? 44 : 56;
export const tabBarHeight = isIOS ? layout.tabBarHeight.ios : layout.tabBarHeight.android;
/** The scan button sits 12 above the tab bar; screens keep this much room above the bar. */
export const scanButtonRise = 12;

export { brand, camera, gradient, layout, motion, radius, space, typography };

let cjk = false;
/** CJK locales get the taller line heights and no Latin tracking (spec › Type). */
export function setCjkText(v: boolean): void {
  cjk = v;
}
export const isCjkText = () => cjk;

export type TextVariant = Exclude<keyof typeof typography, "bodyWeb">;
type Weight = "400" | "500" | "600" | "700";

/** Type role → RN text style. CJK gets the taller line height; Latin gets the negative tracking. */
export function textStyle(v: TextVariant, cjkText: boolean = cjk) {
  const t = typography[v];
  return {
    fontSize: t.size,
    lineHeight: cjkText ? t.lineHeightCjk : t.lineHeight,
    fontWeight: t.weight as Weight,
    letterSpacing: cjkText ? 0 : Math.round(t.tracking * t.size * 100) / 100,
  };
}

/** `#RRGGBB` + alpha → `rgba()`; for glows and veils derived from token colours. */
export function alpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1] as string, 16)},${parseInt(m[2] as string, 16)},${parseInt(m[3] as string, 16)},${a})`;
}

/** Glyphs and large text on the brand gradient stay white in both schemes (spec › Colour › Gradient). */
export const onBrand = "#FFFFFF";
/** White controls on the always-dark camera, review and crop screens. */
export const onCamera = camera.shutter;
