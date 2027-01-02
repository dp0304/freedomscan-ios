/** The colours of the app on its three grounds: the pale green canvas, a white card, the forest green of the bars. */
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Dimensions: { get: () => ({ width: 411, height: 914 }) }, Platform: { OS: "android" } }));
const { inkOn, lighter, themeFor } = await import("../src/ui/theme.ts");

const GROUNDS = ["canvas", "surface", "forest"] as const;
const INKS = ["text", "textSecondary", "textTertiary", "textDisabled", "primary", "primaryText", "borderControl", "success", "warning", "danger", "focus"] as const;
const root = join(import.meta.dirname, "..");
const files = globSync("{app,src}/**/*.tsx", { cwd: root }).filter((f) => !/^app.dev/.test(f));

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe("grounds", () => {
  it("a colour taken on one ground gets the ink of the same role on the other", () => {
    for (const from of GROUNDS) for (const to of GROUNDS) for (const role of INKS) expect(inkOn(themeFor("light", to), themeFor("light", from).c[role]), `${role}: ${from} → ${to}`).toBe(themeFor("light", to).c[role]);
  });
  it("colours that are no role stay as they are, and so does everything in the dark", () => {
    expect(inkOn(themeFor("light", "surface"), "#123456")).toBe("#123456");
    expect(inkOn(themeFor("light", "surface"), undefined)).toBeUndefined();
    expect(inkOn(themeFor("dark", "surface"), themeFor("light", "canvas").c.text)).toBe(themeFor("light", "canvas").c.text);
  });
  it("words are readable on each of them, in both modes", () => {
    const WORDS = ["text", "textSecondary", "textTertiary", "primary", "success", "warning", "danger"] as const;
    for (const scheme of ["light", "dark"] as const)
      for (const on of GROUNDS) {
        const { c } = themeFor(scheme, on);
        const grounds = on === "canvas" ? [c.bg, c.bgTop] : on === "forest" ? [c.bar] : [c.surface, c.elevated];
        for (const ground of grounds) for (const role of WORDS) expect(contrast(c[role], ground), `${scheme} ${on} ${role} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
  });
  it("a tint with white in it stays between the two", () => {
    expect(lighter("#000000", 0.5)).toBe("#808080");
    expect(lighter("#C3D9B3", 0)).toBe("#C3D9B3");
    expect(lighter("#C3D9B3", 1)).toBe("#FFFFFF");
  });
});

describe("how screens use them", () => {
  it("a dark bar is a forest ground: on any other its words would be dark on dark", () => {
    const bars = files.filter((f) => /backgroundColor: c\.bar\b/.test(readFileSync(join(root, f), "utf8")));
    expect(bars.length).toBeGreaterThan(1);
    for (const f of bars) expect(readFileSync(join(root, f), "utf8"), f).toMatch(/on="forest"/);
  });
  it("the lime is no colour for words and glyphs: on a pale ground nobody could read them", () => {
    const pale = files.flatMap((f) => [...readFileSync(join(root, f), "utf8").matchAll(/<(Txt|Text|Icon)\b[^>]*\bcolor[=:]\s*\{?c\.accent\b[^>]*/g)].map((m) => `${f}: ${m[0].slice(0, 80)}`));
    // The tick on the black knob of a switch.
    expect(pale.filter((p) => !p.startsWith("src/ui/kit.tsx: <Icon name=\"check\" size={16}"))).toEqual([]);
  });
});
