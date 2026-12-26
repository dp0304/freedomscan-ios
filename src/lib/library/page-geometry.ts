/** Layers and text of a page when the page is turned, cropped again or partly blacked out. */
import type { Point, Quad } from "@freedomscan/imaging";
import type { TextLayerWord } from "@freedomscan/pdf";
import { PAGE_UNITS, type InkStroke, type Layer, type LayerBox } from "@freedomscan/studio/types";
import type { Rotation } from "../pipeline/plan.ts";
import type { PageOcr } from "./pages.ts";

const norm = (deg: number): number => ((deg % 360) + 360) % 360;
export const addRotation = (a: Rotation | undefined, b: Rotation): Rotation => norm((a ?? 0) + b) as Rotation;

/** A similarity on the page: where a point goes, how lengths and angles change (page units). */
interface PageMap {
  point(x: number, y: number): [number, number];
  scale: number;
  turn: number;
}

function mapBox<T extends LayerBox>(l: T, m: PageMap): T {
  const [cx, cy] = m.point(l.cx, l.cy);
  return { ...l, cx, cy, w: l.w * m.scale, h: l.h * m.scale, rotation: norm(l.rotation + m.turn) };
}

function mapStroke(s: InkStroke, m: PageMap): InkStroke {
  const points = s.points.slice();
  for (let i = 0; i + 1 < points.length; i += 3) {
    const [x, y] = m.point(points[i]!, points[i + 1]!);
    points[i] = x;
    points[i + 1] = y;
  }
  return { ...s, points, width: s.width * m.scale };
}

function mapLayer(l: Layer, m: PageMap): Layer {
  switch (l.kind) {
    case "image":
      return mapBox(l, m);
    case "text":
      return { ...mapBox(l, m), size: l.size * m.scale };
    case "shape":
      return { ...mapBox(l, m), strokeWidth: l.strokeWidth * m.scale };
    case "ink":
      return { ...l, strokes: l.strokes.map((s) => mapStroke(s, m)) };
    case "watermark":
      return { ...l, rotation: norm(l.rotation + m.turn), size: l.size * m.scale, gapX: l.gapX * m.scale, gapY: l.gapY * m.scale };
    // Titles and page numbers belong to the margins of the page as it is read: they stay upright.
    case "margin":
      return l;
  }
}

/** Layers of a page of `width × height` px after the page was turned clockwise. */
export function turnLayers(layers: readonly Layer[], degrees: Rotation, width: number, height: number): Layer[] {
  if (degrees === 0 || layers.length === 0) return [...layers];
  const W = PAGE_UNITS;
  const H = (PAGE_UNITS * height) / width;
  // The page is always 1000 units wide, so after a quarter turn the unit itself changes.
  const scale = degrees === 180 ? 1 : W / H;
  const point = (x: number, y: number): [number, number] =>
    degrees === 90 ? [(H - y) * scale, x * scale] : degrees === 180 ? [W - x, H - y] : [y * scale, (W - x) * scale];
  return layers.map((l) => mapLayer(l, { point, scale, turn: degrees }));
}

/** Words of a page after the page was turned clockwise. */
export function turnWords(words: readonly TextLayerWord[], degrees: Rotation): TextLayerWord[] {
  if (degrees === 0) return [...words];
  return words.map((w) => {
    const [x0, y0, x1, y1] = w.box;
    const box: TextLayerWord["box"] = degrees === 90 ? [1 - y1, x0, 1 - y0, x1] : degrees === 180 ? [1 - x1, 1 - y1, 1 - x0, 1 - y0] : [y0, 1 - x1, y1, 1 - x0];
    return { ...w, box };
  });
}

// ---------------------------------------------------------------------------------------------
// What a redaction hides
// ---------------------------------------------------------------------------------------------

/** Layers under which nothing may stay readable, in the picture or in the text layer. */
export const hides = (l: Layer): boolean => !l.hidden && l.kind === "shape" && (l.shape === "redact" || l.shape === "mosaic");

/** A box touches a turned box when no side separates them (all in page units). */
function touches(x0: number, y0: number, x1: number, y1: number, l: LayerBox): boolean {
  const a = (l.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const hw = l.w / 2;
  const hh = l.h / 2;
  const ex = Math.abs(hw * c) + Math.abs(hh * s);
  const ey = Math.abs(hw * s) + Math.abs(hh * c);
  if (x1 <= l.cx - ex || x0 >= l.cx + ex || y1 <= l.cy - ey || y0 >= l.cy + ey) return false;
  // Axes of the turned box.
  const mx = (x0 + x1) / 2 - l.cx;
  const my = (y0 + y1) / 2 - l.cy;
  const bw = (x1 - x0) / 2;
  const bh = (y1 - y0) / 2;
  return Math.abs(mx * c + my * s) < hw + Math.abs(bw * c) + Math.abs(bh * s) && Math.abs(-mx * s + my * c) < hh + Math.abs(bw * s) + Math.abs(bh * c);
}

type Cover = Layer & LayerBox;
const coversOf = (layers: readonly Layer[]): Cover[] => layers.filter(hides) as Cover[];
/** `high`: height of the page in page units. */
const covered = (w: Pick<TextLayerWord, "box">, cover: readonly Cover[], high: number): boolean =>
  cover.some((l) => touches(w.box[0] * PAGE_UNITS, w.box[1] * high, w.box[2] * PAGE_UNITS, w.box[3] * high, l));

/** Those of `places` that lie under a redaction, also when only a part of them does. The page as it is now. */
export function hiddenOf<T extends Pick<TextLayerWord, "box">>(places: readonly T[], layers: readonly Layer[], width: number, height: number): T[] {
  const cover = coversOf(layers);
  return cover.length === 0 ? [] : places.filter((w) => covered(w, cover, (PAGE_UNITS * height) / width));
}

/**
 * The text of a page as it may be shown and exported: turned with the page, without the words under
 * a redaction. Those stay out of the PDF's text layer, the search index and "copy text".
 * `width` / `height`: the page as it is now.
 */
export function visibleText(ocr: PageOcr, turn: Rotation | undefined, layers: readonly Layer[], width: number, height: number): PageOcr {
  const words = turn ? turnWords(ocr.words, turn) : ocr.words;
  const layout = ocr.layout && turn ? { ...ocr.layout, rotation: norm(ocr.layout.rotation - turn) as Rotation } : ocr.layout;
  const cover = coversOf(layers);
  const base: PageOcr = { ...ocr, words, ...(layout ? { layout } : {}) };
  if (cover.length === 0) return base;
  const H = (PAGE_UNITS * height) / width;
  const kept = words.filter((w) => !covered(w, cover, H));
  if (kept.length === words.length && words.length > 0) return base;
  // The reading order text can't be cut by boxes: it is put together again from the words left.
  const { layout: _dropped, ...rest } = base;
  return { ...rest, words: kept, text: joinWords(kept) };
}

/**
 * The other way round, before a corrected text is stored: `shown` came from `visibleText`, so the
 * words under a redaction of `before` go back in, each where it was read. They are hidden again by
 * the redaction and there again without it.
 */
export function withHidden(shown: PageOcr, before: PageOcr, turn: Rotation | undefined, layers: readonly Layer[], width: number, height: number): PageOcr {
  const cover = coversOf(layers);
  const H = (PAGE_UNITS * height) / width;
  const old = turn ? turnWords(before.words, turn) : before.words;
  const words = [...shown.words];
  let at = 0;
  let any = false;
  for (const w of old) {
    if (covered(w, cover, H)) {
      words.splice(at++, 0, w);
      any = true;
      continue;
    }
    // Goes on behind the word that stands where this one stood.
    const x = (w.box[0] + w.box[2]) / 2;
    const y = (w.box[1] + w.box[3]) / 2;
    const now = words.findIndex((o, i) => i >= at && o.box[0] <= x && o.box[2] >= x && o.box[1] <= y && o.box[3] >= y);
    if (now >= 0) at = now + 1;
  }
  if (!any) return shown;
  const { layout: _none, ...rest } = shown;
  return { ...rest, words, text: joinWords(words) };
}

/** Written without blanks between words. (Korean has them.) */
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** Plain text of words in reading order: a new line where a word starts lower or further left. */
export function joinWords(words: readonly TextLayerWord[]): string {
  let out = "";
  let prev: TextLayerWord | null = null;
  for (const w of words) {
    if (prev) {
      const h = Math.max(1e-4, Math.min(prev.box[3] - prev.box[1], w.box[3] - w.box[1]));
      const lower = (w.box[1] + w.box[3]) / 2 - (prev.box[1] + prev.box[3]) / 2 > h * 0.6;
      if (lower || w.box[0] < prev.box[0] - h) out += "\n";
      else if (!(CJK.test(out.slice(-1)) && CJK.test(w.text.slice(0, 1)))) out += " ";
    }
    out += w.text;
    prev = w;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Cropping again
// ---------------------------------------------------------------------------------------------

/** Solves the 8 unknowns of the projective map unit square → quad. */
function squareToQuad(q: Quad): number[] {
  const [p0, p1, p2, p3] = q;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}

function invert(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
}

function apply(m: number[], x: number, y: number): Point {
  const w = m[6]! * x + m[7]! * y + m[8]! || 1e-9;
  return { x: (m[0]! * x + m[1]! * y + m[2]!) / w, y: (m[3]! * x + m[4]! * y + m[5]!) / w };
}

/** How a page was cut from its photo. `width`/`height`: the page in px, after `rotation`. */
export interface Cut {
  quad: Quad;
  rotation: Rotation;
  width: number;
  height: number;
}

/** Fractions of the page as shown → fractions of the flat page before its turn. */
function unturn(x: number, y: number, r: Rotation): Point {
  return r === 90 ? { x: y, y: 1 - x } : r === 180 ? { x: 1 - x, y: 1 - y } : r === 270 ? { x: 1 - y, y: x } : { x, y };
}
function turn(x: number, y: number, r: Rotation): Point {
  return r === 90 ? { x: 1 - y, y: x } : r === 180 ? { x: 1 - x, y: 1 - y } : r === 270 ? { x: y, y: 1 - x } : { x, y };
}

/**
 * Layers after the page was cut from the photo with other corners or another turn: each one stays on
 * the spot of the paper it was put on.
 */
export function recutLayers(layers: readonly Layer[], from: Cut, to: Cut): Layer[] {
  const same = from.rotation === to.rotation && from.quad.every((p, i) => Math.abs(p.x - to.quad[i]!.x) < 1e-4 && Math.abs(p.y - to.quad[i]!.y) < 1e-4);
  if (same || layers.length === 0) return [...layers];
  const toPhoto = squareToQuad(from.quad);
  const toFlat = invert(squareToQuad(to.quad));
  const H0 = (PAGE_UNITS * from.height) / from.width;
  const H1 = (PAGE_UNITS * to.height) / to.width;
  const point = (x: number, y: number): [number, number] => {
    const flat = unturn(x / PAGE_UNITS, y / H0, from.rotation);
    const photo = apply(toPhoto, flat.x, flat.y);
    const back = apply(toFlat, photo.x, photo.y);
    const shown = turn(back.x, back.y, to.rotation);
    return [shown.x * PAGE_UNITS, shown.y * H1];
  };
  // Scale and angle from what happens to a short line in the middle of the page.
  const [ax, ay] = point(PAGE_UNITS / 2 - 50, H0 / 2);
  const [bx, by] = point(PAGE_UNITS / 2 + 50, H0 / 2);
  const scale = Math.max(0.1, Math.min(10, Math.hypot(bx - ax, by - ay) / 100));
  const angle = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
  return layers.map((l) => mapLayer(l, { point, scale, turn: Math.abs(angle) < 0.05 ? 0 : angle }));
}
