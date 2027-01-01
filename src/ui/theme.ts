/**
 * Theme for the app ("Green Room", docs/design/visual-language.md): semantic colours, elevation and
 * type roles from @freedomscan/ui/tokens, resolved per colour scheme, **ground** and platform.
 * Components read everything through `useTheme()`; no raw hex in screens.
 *
 * Three grounds: the green `canvas` of a screen, the `surface` of a card, a sheet or a page that lies on it, and the
 * `forest` of the bars at the bottom. In light mode they are pale green, white and deep green, so the same role (`text`,
 * `primary`, `danger` …) is another colour on each. `Canvas`, `Surface` and `Ground` (ground.tsx) say which one begins;
 * everything inside reads the right colours.
 */
import { brand, camera, canvas, chosen, forest, gradient, hatch, layout, motion, pageMargin, radius, semantic, shadow, space, typography } from "@freedomscan/ui/tokens";
import { createContext, useContext } from "react";
import { Dimensions, Platform } from "react-native";

export type Ground = "canvas" | "surface" | "forest";
export type Colors = { [K in keyof typeof semantic.light]: string } & {
  /** The top of the canvas' gradient, for bars that content goes under. `bg` is its lower end. */
  bgTop: string;
  /** Cards of the second rank on the canvas: the ground shines through. */
  quiet: string;
  /** The well behind a page in a grid, and a search field: lighter than the pale ground, and sunken on a card or in the dark. */
  tray: string;
  field: string;
  /** The bar at the bottom of a screen: a `Surface on="forest"`. */
  bar: string;
  /** The chosen chip, tab, day or row mark, and what stands on it. */
  chosen: string;
  onChosen: string;
};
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
  /** The ground of a screen. */
  canvas: string;
  /** Lines in the empty part of a progress bar. */
  hatch: string;
  /** A bar of a chart: firm at its top, gone at its foot. `barNow` is the one that waits for the user. */
  bar: string;
  barNow: string;
  /** The done part of a progress bar: lime on the dark, deeper on white and on the pale ground. */
  done: string;
  /** A panel that stands at the bottom and covers what goes on behind it. */
  rise: string;
}

export interface Theme {
  scheme: Scheme;
  ground: Ground;
  c: Colors;
  shadow: Shadows;
  fx: Effects;
}

export function colorsFor(scheme: Scheme, ground: Ground = "surface"): Colors {
  const v = canvas[scheme];
  // Made for both grounds, so a View needs not know on which one it stands.
  const shared = { bgSecondary: v.well, border: v.hairline, borderStrong: v.hairlineStrong, tray: v.well, field: v.well, bgTop: v.from, quiet: v.quiet, bar: forest[scheme].ground, chosen: chosen[scheme].fill, onChosen: chosen[scheme].ink };
  if (ground === "surface") return { ...semantic[scheme], ...shared, bg: scheme === "dark" ? v.to : SUNKEN };
  const light = scheme === "light" && ground === "canvas" ? { tray: v.quiet, field: semantic.light.surface } : null;
  const { text, textSecondary, textTertiary, textDisabled, primary, primaryText, borderControl, success, warning, danger, focus } = ground === "forest" ? forest[scheme] : v;
  return { ...semantic[scheme], ...shared, ...light, bg: ground === "forest" ? forest[scheme].ground : v.to, text, textSecondary, textTertiary, textDisabled, primary, primaryText, borderControl, success, warning, danger, focus };
}
/** `bg` inside white cards and sheets: groups and wells that have to be opaque. */
const SUNKEN = "#F0F5EC";

/** Flat at the top and from 70% on, so that bars there can stand on one colour and nobody sees where they begin. */
const ground = (scheme: Scheme) => `linear-gradient(180deg, ${canvas[scheme].from} 0%, ${canvas[scheme].from} 8%, ${canvas[scheme].to} 70%, ${canvas[scheme].to} 100%)`;

function effects(scheme: Scheme, on: Ground): Effects {
  const dark = scheme === "dark" || on === "forest";
  return {
    highlight: "inset 0 1px 0 rgba(255,255,255,0.30)",
    ripple: dark ? "rgba(222,250,205,0.14)" : "rgba(18,26,16,0.10)",
    pressed: canvas[scheme].well,
    paperDim: scheme === "dark" ? "rgba(0,0,0,0.08)" : "transparent",
    canvas: ground(scheme),
    hatch: hatch[dark ? "dark" : "light"],
    bar: `linear-gradient(180deg, ${dark ? brand[400] : brand[600]} 0%, ${brand[400]} 45%, ${alpha(brand[400], 0.16)} 100%)`,
    barNow: `linear-gradient(180deg, ${semantic[dark ? "dark" : "light"].warning} 0%, ${alpha(semantic[dark ? "dark" : "light"].warning, 0.3)} 100%)`,
    done: dark ? gradient.brandCss : `linear-gradient(90deg, ${brand[500]} 0%, ${brand[600]} 100%)`,
    rise: scheme === "dark" ? "0 0 0 1px rgba(222,250,205,0.08)" : "0 -10px 28px -14px rgba(12,18,10,0.38)",
  };
}

const make = (scheme: Scheme, on: Ground): Theme => ({ scheme, ground: on, c: colorsFor(scheme, on), shadow: scheme === "dark" ? shadow.dark : shadow.light, fx: effects(scheme, on) });
const THEMES: Record<Scheme, Record<Ground, Theme>> = {
  light: { canvas: make("light", "canvas"), surface: make("light", "surface"), forest: make("light", "forest") },
  dark: { canvas: make("dark", "canvas"), surface: make("dark", "surface"), forest: make("dark", "forest") },
};
export const themeFor = (scheme: Scheme, on: Ground = "canvas"): Theme => THEMES[scheme][on];

/** The inks on white: for what is drawn on paper in either mode. */
export const LIGHT_THEME = themeFor("light", "surface");
/** The screens that are always dark: camera, review, editors. */
export const DARK_THEME = themeFor("dark");

export const ThemeContext = createContext<Theme>(THEMES.light.canvas);
export const useTheme = () => useContext(ThemeContext);

const INKS = ["text", "textSecondary", "textTertiary", "textDisabled", "primary", "primaryText", "borderControl", "success", "warning", "danger", "focus"] as const;
/** The ink of a role on any other ground → its ink on this one. */
function inksFrom(on: Ground, others: readonly Ground[]): ReadonlyMap<string, string> {
  return new Map(others.flatMap((g) => INKS.map((r) => [THEMES.light[g].c[r], THEMES.light[on].c[r]] as const)));
}
const ON: Record<Ground, ReadonlyMap<string, string>> = {
  surface: inksFrom("surface", ["canvas", "forest"]),
  canvas: inksFrom("canvas", ["surface", "forest"]),
  forest: inksFrom("forest", ["canvas", "surface"]),
};
/**
 * The colour a role has where it is drawn. A screen takes its colours once, on the canvas, and hands them to texts inside
 * its cards; `Txt` and `Icon` ask here for the ink of the same role on their own ground. Colours that are no role stay.
 */
export function inkOn(theme: Theme, color: string): string;
export function inkOn(theme: Theme, color: string | undefined): string | undefined;
export function inkOn(theme: Theme, color: string | undefined): string | undefined {
  if (!color || theme.scheme === "dark") return color;
  return ON[theme.ground].get(color) ?? color;
}

export const isIOS = Platform.OS === "ios";
export const touchTarget = isIOS ? layout.touchTarget.ios : layout.touchTarget.android;
/** Cards and list groups. */
export const cardRadius = radius.card;
/** Rows of one card that are views of their own overlap by this much, or the ground shines through between them. */
export const SEAM = -1;
/** Page margin: 16 on phones, 20 on large phones. */
export const pageInset = Dimensions.get("window").width >= 400 ? pageMargin.phoneLarge : pageMargin.phone;
/** Height of the compact top bar (iOS navigation bar / Android small top app bar). */
export const barHeight = isIOS ? 44 : 56;
export const tabBarHeight = isIOS ? layout.tabBarHeight.ios : layout.tabBarHeight.android;
/** The scan button sits 12 above the tab bar; screens keep this much room above the bar. */
export const scanButtonRise = 12;

export { brand, camera, gradient, hatch, layout, motion, radius, space, typography };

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

/** `#RRGGBB` with this much white in it. */
export function lighter(hex: string, white: number): string {
  const n = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - white) + 255 * white).toString(16).padStart(2, "0");
  return `#${n(1)}${n(3)}${n(5)}`.toUpperCase();
}

/** Glyphs and words on the accent and the brand gradient: nearly black in both schemes. */
export const onBrand: string = semantic.light.onAccent;
/** Glyphs and words on the strong tones of a hue (`main` → `deep`): white in both schemes. */
export const onHue = "#FFFFFF";
/** White controls on the always-dark camera, review and crop screens. */
export const onCamera = camera.shutter;
