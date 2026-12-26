/** The corner editor's geometry, and when the camera's outline is believed. */
import { describe, expect, it } from "vitest";
import type { Quad } from "@freedomscan/imaging";
import { isPage, moveCorner, moveEdge, place, toCorners, toQuad, turnBy, unturn } from "../src/lib/crop.ts";
import { trustLive } from "../src/lib/pipeline/capture-core.ts";

const W = 1200;
const H = 1600;
const MIN = 80;
/** A page seen a little from the side: top edge shorter than the bottom edge. */
const page = [300, 200, 900, 220, 1000, 1400, 200, 1380];

const slope = (c: readonly number[], a: number, b: number) => Math.atan2(c[b * 2 + 1]! - c[a * 2 + 1]!, c[b * 2]! - c[a * 2]!);

describe("corner editor", () => {
  it("moves a corner with the finger and stops at the photo's edge", () => {
    expect(moveCorner(page, 0, 250, 150, W, H, MIN)?.slice(0, 2)).toEqual([250, 150]);
    expect(moveCorner(page, 0, -90, -20, W, H, MIN)?.slice(0, 2)).toEqual([0, 0]);
  });

  it("refuses an outline that folds over or gets too small", () => {
    expect(moveCorner(page, 0, 1100, 1500, W, H, MIN)).toBeNull();
    expect(moveEdge(page, 0, 0, 1500, W, H, MIN)).toBeNull();
    expect(isPage([300, 200, 320, 200, 320, 1400, 300, 1400], MIN)).toBe(false);
  });

  it("pushes an edge parallel to itself while its ends slide along the sides", () => {
    const next = moveEdge(page, 0, 0, 100, W, H, MIN)!;
    expect(slope(next, 0, 1)).toBeCloseTo(slope(page, 0, 1), 6);
    expect(slope(next, 1, 2)).toBeCloseTo(slope(page, 1, 2), 6);
    expect(slope(next, 3, 0)).toBeCloseTo(slope(page, 3, 0), 6);
    expect(next.slice(4)).toEqual(page.slice(4));
    expect(next[1]).toBeGreaterThan(290);
  });

  it("keeps a pushed edge inside the photo without bending it", () => {
    const next = moveEdge(page, 1, 900, 0, W, H, MIN)!;
    expect(Math.max(next[2]!, next[4]!)).toBeLessThanOrEqual(W - 1 + 1e-6);
    expect(slope(next, 1, 2)).toBeCloseTo(slope(page, 1, 2), 6);
  });

  it("maps the finger back to the photo however the page is turned", () => {
    for (const deg of [0, 90, 180, 270]) {
      const a = place(300, 200, W, H, deg, 0.3, 200, 300);
      const b = place(340, 260, W, H, deg, 0.3, 200, 300);
      const d = unturn(b.x - a.x, b.y - a.y, deg, 0.3);
      expect(d.x).toBeCloseTo(40, 6);
      expect(d.y).toBeCloseTo(60, 6);
    }
    expect([turnBy(0, 90), turnBy(270, 0), turnBy(0, 270), turnBy(90, 270)]).toEqual([90, 90, -90, 180]);
  });
});

describe("live outline", () => {
  const at = (c: readonly number[]): Quad => toQuad(c.map((v, i) => v / (i % 2 === 0 ? W : H)));
  const found = (c: readonly number[], more: { detected?: boolean; uncertain?: boolean } = {}) => ({ quad: toQuad(c), detected: true, confidence: 0.9, uncertain: false, quality: null, ...more });

  it("keeps the photo's finer corners when both see the same page", () => {
    const live = page.map((v) => v + 12);
    expect(toCorners(trustLive(found(page, { uncertain: true }), { quad: at(live), confidence: 0.9 }, W, H).quad)).toEqual(page);
    expect(trustLive(found(page, { uncertain: true }), { quad: at(live), confidence: 0.9 }, W, H).uncertain).toBe(false);
  });

  it("takes what the user saw when the photo gives nothing or something else", () => {
    const wrong = found([0, 0, W - 1, 0, W - 1, H - 1, 0, H - 1], { detected: false, uncertain: true });
    const r = trustLive(wrong, { quad: at(page), confidence: 0.8 }, W, H);
    expect(r.detected).toBe(true);
    toCorners(r.quad).forEach((v, i) => expect(v).toBeCloseTo(page[i]!, 3));
  });

  it("leaves the photo's answer alone when that is sure, whatever the live picture took for the page", () => {
    const a = found(page);
    expect(trustLive(a, { quad: at([10, 10, 1100, 10, 1100, 700, 10, 700]), confidence: 0.95 }, W, H)).toBe(a);
  });

  it("does not believe an outline the camera was unsure of", () => {
    const a = found([10, 10, 1100, 10, 1100, 1500, 10, 1500], { uncertain: true });
    expect(trustLive(a, { quad: at(page), confidence: 0.4 }, W, H)).toBe(a);
    expect(trustLive(a, null, W, H)).toBe(a);
  });
});
