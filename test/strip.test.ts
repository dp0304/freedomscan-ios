import { describe, expect, it } from "vitest";
import { bringInto } from "../src/lib/strip.ts";

// Nine tiles of 68 with gaps of 8 and edges of 16 on a screen 360 wide.
const whole = 16 * 2 + 9 * 68 + 8 * 8;
const tile = (i: number) => ({ x: 16 + i * 76, width: 68 });
const strip = (x: number) => ({ x, view: 360, whole });

describe("bringInto", () => {
  it("leaves the strip alone while the chosen one is in view", () => {
    expect(bringInto(tile(0), strip(0), true)).toBe(0);
    expect(bringInto(tile(2), strip(0))).toBe(0);
  });
  it("opens with a hidden one in the middle, never beyond the ends", () => {
    expect(bringInto(tile(5), strip(0), true)).toBe(Math.round(16 + 5 * 76 + 34 - 180));
    expect(bringInto(tile(8), strip(0), true)).toBe(whole - 360);
  });
  it("moves only as far as needed later, and shows a piece of the next one", () => {
    const x = bringInto(tile(4), strip(0));
    expect(x).toBe(16 + 4 * 76 + 68 + 36 - 360);
    expect(bringInto(tile(1), strip(300))).toBe(16 + 76 - 36);
  });
  it("does not move a strip that fits or was not measured", () => {
    expect(bringInto(tile(3), { x: 0, view: 800, whole: 400 })).toBe(0);
    expect(bringInto(tile(8), { x: 0, view: 0, whole })).toBe(0);
  });
});
