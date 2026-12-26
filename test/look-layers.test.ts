/** The filter screen of a saved document: a signature and black bars stay in sight whatever the page looks like. */
import { describe, expect, it } from "vitest";
import type { Layer } from "@freedomscan/studio/types";
import type { PageState } from "../src/lib/library/pages.ts";
import { sessionOf } from "../src/lib/library/from-photo.ts";
import { paintFor, paintOf, pictureShown } from "../src/lib/look-layers.ts";
import { DEFAULT_SESSION_OPTIONS } from "../src/lib/session.ts";

const uri = (file: string) => `file:///lib/${file}`;
const bar = { id: "bar", kind: "shape", shape: "redact", cx: 300, cy: 200, w: 200, h: 40, rotation: 0, fill: "#111111", stroke: null, strokeWidth: 0 } as unknown as Layer;
const signature = { id: "sig", kind: "image", role: "signature", asset: "ink", cx: 700, cy: 1200, w: 240, h: 90, rotation: 0 } as unknown as Layer;

const page = (over: Partial<PageState> = {}): PageState => ({
  key: "p1",
  image: "p1-with-layers.jpg",
  thumb: "t.jpg",
  width: 1000,
  height: 1400,
  dpi: 120,
  photo: { file: "photo.jpg", width: 1600, height: 2000 },
  render: {
    mode: "document",
    options: DEFAULT_SESSION_OPTIONS,
    quad: [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ],
    aspect: 1000 / 1400,
    captureId: "c",
    part: null,
    filter: "auto",
    rotation: 0,
    autoFix: true,
    fixes: [],
    adjust: { brightness: 0, contrast: 0, sharpness: 0 },
    strokes: [],
    customsKind: "auto",
    found: null,
    variant: "main",
  },
  base: "p1-plain.jpg",
  layers: [bar, signature],
  assets: { ink: "ink.png" },
  ocr: null,
  ...over,
});

describe("a stored page while its look is changed", () => {
  it("shows the stored picture, with everything on it, until something was changed", () => {
    const stored = page();
    const start = sessionOf(stored, uri).page;
    // What the page is made again from has no layers: it must never be shown by itself.
    expect(start.outputUri).toBe(uri("p1-plain.jpg"));
    expect(pictureShown(stored, null, uri)?.uri).toBe(uri("p1-with-layers.jpg"));
    expect(pictureShown(stored, { shown: null, changed: false }, uri)?.uri).toBe(uri("p1-with-layers.jpg"));
    // The first preview is still being made.
    expect(pictureShown(stored, { shown: null, changed: true }, uri)?.uri).toBe(uri("p1-with-layers.jpg"));
    // Changed and changed back.
    expect(pictureShown(stored, { shown: { uri: "file:///new.jpg", width: 800, height: 1120 }, changed: false }, uri)?.uri).toBe(uri("p1-with-layers.jpg"));
    expect(pictureShown(stored, { shown: { uri: "file:///new.jpg", width: 800, height: 1120 }, changed: true }, uri)).toEqual({ uri: "file:///new.jpg", width: 800, height: 1120 });
  });

  it("paints what lies on the page on the new picture, each thing on its spot of the paper", () => {
    const stored = page();
    const start = { ...sessionOf(stored, uri).page, outputWidth: 800, outputHeight: 1120 };
    const same = paintFor(stored, { ...start, filter: "bw" }, uri)!;
    expect(same.layers).toEqual([bar, signature]);
    expect(same.assets).toEqual({ ink: uri("ink.png") });

    // Upside down: the bar in the upper left is in the lower right.
    const turned = paintFor(stored, { ...start, rotation: 180 }, uri)!;
    const moved = turned.layers[0] as typeof bar & { cx: number; cy: number };
    expect(moved.cx).toBeCloseTo(700, 0);
    expect(moved.cy).toBeCloseTo(1200, 0);
  });

  it("paints them where they are when the page is cut as before (handwriting taken off)", () => {
    expect(paintOf(page({ stamped: { title: "A", page: 2, pages: 3, date: "d" } }), uri)).toEqual({ layers: [bar, signature], assets: { ink: uri("ink.png") }, info: { title: "A", page: 2, pages: 3, date: "d" } });
  });

  it("paints nothing on a page without anything on it", () => {
    const stored = page({ layers: [], assets: {}, base: null });
    expect(paintOf(stored, uri)).toBeNull();
    expect(paintFor(stored, sessionOf(stored, uri).page, uri)).toBeNull();
  });
});
