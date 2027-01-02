/**
 * Decisions of the scan pipeline that don't touch pixels (pure, unit-tested): working sizes, the
 * output resolution per mode and device speed, the physical size (dpi) of a page, which mode step
 * runs, how "auto" resolves per mode, and the geometry helpers for passports (MRZ → data page).
 */
import type { AutoFixId, FilterMode, MrzFormat, PageBend, PageEdges, Quad, Rect } from "@freedomscan/imaging";
import type { CaptureMode } from "@freedomscan/schema";
import { modeSpec } from "../camera.ts";

/** Detection, quality hints and corner editing run on this copy (long side, px). */
export const ANALYSIS_MAX_SIDE = 1600;
/** Interactive editing (filters, fixes, sliders, mode panels) runs on this preview. */
export const PREVIEW_MAX_SIDE = 1200;
/** The page a step sees that has to tell strokes apart, before its result is made as small as the preview (`finePage`). */
export const FINE_SIDE = 1600;
/** Filter-strip thumbnails. */
export const MINI_MAX_SIDE = 220;
/** Stored page (long side, px): ≈ 205 dpi on A4. */
export const OUTPUT_SIDE = 2400;
/** Small print (exams, forms, invoices, books…): ≈ 275 dpi on A4. */
export const OUTPUT_SIDE_HIGH = 3200;
/** Fallbacks for slow devices, largest first. */
export const OUTPUT_SIDES = [OUTPUT_SIDE_HIGH, 2800, OUTPUT_SIDE, 2000, ANALYSIS_MAX_SIDE] as const;
/** What one page may cost when saving (full chain, all its versions), before the output size steps down. */
export const PAGE_BUDGET_MS = 15000;
/** Cost per output megapixel assumed before this device has saved a page: ≈ 130–260 ms on the emulator, several times that on a slow phone. */
export const DEFAULT_MS_PER_MP = 800;
/** A page gets at most this many times the pixels the photo has of it: more would only make the file larger. */
const ENLARGE_MAX = 1.5;

/** Modes whose documents have small print, stamps or carbon writing: rendered at 3200. */
export const HIGH_RES_MODES: ReadonlySet<CaptureMode> = new Set<CaptureMode>([
  "exam_paper",
  "customs",
  "invoice",
  "book",
  "contract",
  "form",
  "tax_form",
]);

export type Rotation = 0 | 90 | 180 | 270;

/** Pixels of a page whose long side is `side`, assuming an A4-like aspect. */
export function megapixelsAt(side: number, aspect = 1 / Math.SQRT2): number {
  return (side * side * Math.min(aspect, 1 / aspect)) / 1e6;
}

/**
 * Long side of the stored page. High-resolution modes get 3200, the rest 2400; when this device's
 * speed (`msPerMp`, the whole full-resolution chain per output megapixel; `DEFAULT_MS_PER_MP` until
 * measured) says a page with its `variants` (an exam's original and blank paper: 2) would take
 * longer than `budgetMs`, step down until it fits (never below the analysis size).
 */
export function outputSideFor(mode: CaptureMode, msPerMp: number | null = null, budgetMs = PAGE_BUDGET_MS, variants = 1): number {
  if (modeSpec(mode).guide === "portrait") return ANALYSIS_MAX_SIDE;
  const wanted = HIGH_RES_MODES.has(mode) ? OUTPUT_SIDE_HIGH : OUTPUT_SIDE;
  const speed = msPerMp && Number.isFinite(msPerMp) && msPerMp > 0 ? msPerMp : DEFAULT_MS_PER_MP;
  for (const side of OUTPUT_SIDES) {
    if (side > wanted) continue;
    if (speed * megapixelsAt(side) * Math.max(1, variants) <= budgetMs) return side;
  }
  return ANALYSIS_MAX_SIDE;
}

/** The page's longer side in the photo (px). */
export function longSideIn(quad: Quad, scale: number): number {
  const d = (a: number, b: number) => Math.hypot(quad[a]!.x - quad[b]!.x, quad[a]!.y - quad[b]!.y) * scale;
  return Math.max(d(0, 1), d(1, 2), d(2, 3), d(3, 0));
}

/** `side`, but no blown-up copy of a small picture. */
export function sideWithin(side: number, inPhoto: number): number {
  return Math.min(side, Math.max(PREVIEW_MAX_SIDE, Math.round(inPhoto * ENLARGE_MAX)));
}

/** Running estimate of the full chain's cost per megapixel on this device (exponential average). */
export function updateSpeed(prev: number | null, ms: number, megapixels: number): number | null {
  if (!(megapixels > 0.05) || !(ms > 0)) return prev;
  const v = ms / megapixels;
  return prev === null ? v : prev * 0.6 + v * 0.4;
}

export interface PageSizeHint {
  /** Book mode: one page of a split spread (else the whole spread). */
  bookPage?: boolean;
  /** Region paper for plain documents (long side 297 mm for A4, 279.4 mm for Letter). */
  paper?: "A4" | "Letter";
  /** Known scale (e.g. from the MRZ character pitch): pixels per millimetre. */
  pxPerMm?: number;
}

/**
 * Pixels per inch of a rendered page, so the PDF page has the document's real size: an A4 page
 * comes out A4, an ID card 85.6 mm wide, a passport data page 125 mm, a receipt 80 mm. Uses the
 * long side (so landscape pages are right too) except for receipts (fixed width, any length).
 * dpi doesn't change when the page is turned, so it is computed before rotation.
 */
export function pageDpi(mode: CaptureMode, width: number, height: number, hint: PageSizeHint = {}): number {
  if (hint.pxPerMm && hint.pxPerMm > 0) return clampDpi(hint.pxPerMm * 25.4);
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const spec = modeSpec(mode);
  let px = long;
  let mm: number;
  switch (spec.guide) {
    case "card":
      mm = 85.6;
      break;
    case "passport":
      mm = 125;
      break;
    case "receipt":
      px = short;
      mm = 80;
      break;
    case "portrait":
      px = width;
      mm = 35;
      break;
    case "book":
      mm = hint.bookPage ? 210 : 297;
      break;
    default:
      mm = hint.paper === "Letter" ? 279.4 : 297;
  }
  if (mode === "customs" && spec.guide === "document") mm = 297;
  return clampDpi(px / (mm / 25.4));
}

function clampDpi(dpi: number): number {
  return Math.max(36, Math.min(1200, Math.round(dpi)));
}

/** The extra processing a mode adds between the warp and the filter. */
export type ModeStep = "book" | "exam" | "customs" | "passport" | "ruled_lines" | "none";

export function modeStepOf(mode: CaptureMode): ModeStep {
  switch (mode) {
    case "book":
      return "book";
    case "exam_paper":
      return "exam";
    case "customs":
      return "customs";
    case "passport":
      return "passport";
    default:
      return modeSpec(mode).cleanup;
  }
}

/** Modes whose pages are turned upright by their text. A portrait has none, a passport is turned by its MRZ, and half a book spread would end up on the wrong side. */
export const textTurns = (mode: CaptureMode): boolean => mode !== "id_photo" && mode !== "passport" && mode !== "book" && mode !== "old_photo" && mode !== "kids_art";

/** Bent paper: laid flat when it shows (part of the automatic fix), because the user asked, or never. */
export type FlattenWish = "auto" | "always" | "never";

/** Sheets of paper bend and are held with fingers. Cards and boards are not, a drawing has no lines to go by, and a book spread has its own step. */
export function canBend(mode: CaptureMode): boolean {
  if (mode === "old_photo" || mode === "kids_art" || mode === "whiteboard") return false;
  const { guide } = modeSpec(mode);
  return guide === "document" || guide === "receipt" || guide === "region";
}

/** What is to be done about bends on a page. */
export function flattenWish(mode: CaptureMode, page: { flatten?: FlattenWish; autoFix: boolean }): FlattenWish {
  if (!canBend(mode)) return "never";
  const wish = page.flatten ?? "auto";
  return wish === "auto" && !page.autoFix ? "never" : wish;
}

/** Exam: what to take off the paper (§8.6). */
export type HandwritingChoice = "keep" | "all" | "answers_only";
/** Customs: what a page is (auto = decided per page from the MRZ and the paper colour). */
export type CustomsKind = "auto" | "mrz" | "carbon" | "document";

/** What the mode step found on a page (shown as chips, reused by the full-resolution render). */
export interface ModeFindings {
  /** Fingers at the edge were painted over. */
  fingers?: boolean;
  /** The table outside the round corners of a card was painted over. */
  corners?: boolean;
  /** Table that showed at the edges of a sheet, beside paper that curls or is torn: where, so that it can be covered at any size. */
  edges?: PageEdges;
  /** Bent paper that was laid flat: how far its lines bowed, as a share of the longer side. Absent: it was flat. */
  bow?: number;
  /** … and how it was bent, so that it is laid flat in the same way at any size. What was found on one size (writing, brush strokes) lies where it did on the other. */
  bend?: PageBend;
  /** Book: the spread's gutter, as a fraction of the flat width. */
  gutter?: number;
  /** Customs / passport: the machine readable zone, if any. */
  mrz?: MrzFinding | null;
  /** Customs: coloured / carbon paper → cleanCarbonForm. */
  carbon?: boolean;
  /** Exam: share of the page taken off (0..1). */
  removed?: number;
  /** Exam, black ink kept: black-pen answers are probably still on the blank paper (brush hint). */
  blackLeft?: boolean;
  /** Exam: the network told writing from print, so black pen is off as well. */
  network?: boolean;
  /**
   * A photograph (its light parts are part of the picture, not paper to be made white) or a page: decided on
   * the preview, or by the mode, and kept, so that the stored page and the thumbnails are treated alike.
   * Absent: there is no paper on it, or nobody has looked yet.
   */
  photo?: boolean;
}

/**
 * Long side of the quick black-ink check on an exam page (a hint only, so a reduced copy will do).
 * The experimental classifier depends on stroke width in pixels: at 800 px an answered exam
 * resized the way Android does it (bilinear) read 0.002–0.008, below the threshold; at 1000 px it
 * separates best for both resamplings (see BLACK_INK_LEFT). About 1 s on Hermes.
 */
export const BLACK_PROBE_SIDE = 1000;
/**
 * Black-pen strokes per print stroke from which answers are probably left on the blank paper.
 * Bench at 1000 px (area and Android-like bilinear resizing): answered exams 0.015–0.041; printed
 * pages (contracts, invoices, a form, a book, a receipt, show-through) ≤ 0.008.
 */
export const BLACK_INK_LEFT = 0.01;

/** Whether the experimental black-ink classes suggest black answers on the page. */
export function blackInkLikely(pixels: { handwriting: number; print: number }): boolean {
  return pixels.handwriting / Math.max(1, pixels.print) >= BLACK_INK_LEFT;
}

export interface MrzFinding {
  format: MrzFormat | null;
  /** Clockwise turn applied to make the page upright. */
  rotation: Rotation;
  /** Data page inside the upright page (fractions 0..1), or null when the whole page is kept. */
  crop: Rect | null;
  /**
   * Data page corners from the library (`passportDataPageQuad`), as fractions of the flat page
   * before any turn, in document order (top-left, top-right, bottom-right, bottom-left of the
   * upright page). Preferred over `crop`, which stays as the fallback.
   */
  quad?: Quad | null;
  /** Pixels per millimetre from the MRZ character pitch (2.54 mm), in the upright page. */
  pxPerMm: number;
  confidence: number;
}

/** "Auto" per mode: carbon forms are already cleaned; everything else is up to the page itself. */
export function resolveFilter(filter: FilterMode, found: ModeFindings | null | undefined): FilterMode {
  return filter === "auto" && found?.carbon ? "original" : filter;
}

/** Default filter of a new page. */
export const defaultFilterFor = (mode: CaptureMode): FilterMode => modeSpec(mode).defaultFilter;

/** Catalog keys of the one-tap fixes, in the order they are applied. */
export const FIX_LABEL_KEYS: Record<AutoFixId, string> = {
  shadows: "m.fix.shadows",
  lighting: "m.fix.lighting",
  color_cast: "m.fix.color_cast",
  show_through: "m.fix.show_through",
  moire: "m.fix.moire",
  grain: "m.fix.grain",
  sharpen: "m.fix.sharpen",
  specks: "m.fix.specks",
};

/** Size registry id for a document found by its MRZ (TD3 passport page, TD1 card, TD2). */
export function copySizeForMrz(format: MrzFormat | null): "passport" | "id1" | "id2" {
  return format === "TD3" ? "passport" : format === "TD1" ? "id1" : "id2";
}

/** OCR-B MRZ characters are 10 per inch. */
export const MRZ_PITCH_MM = 2.54;
/** Distance from the bottom of a TD3 MRZ's second line to the page's bottom edge (≈, mm). */
export const TD3_MRZ_BOTTOM_MM = 9;
export const TD3_MM = { width: 125, height: 88 } as const;

/** A quad in pixels as fractions of a `width` × `height` image, and back. */
export function normQuad(q: Quad, width: number, height: number): Quad {
  return q.map((p) => ({ x: p.x / width, y: p.y / height })) as Quad;
}
export function denormQuad(q: Quad, width: number, height: number): Quad {
  return q.map((p) => ({ x: p.x * width, y: p.y * height })) as Quad;
}

/** Output size of the TD3 data page warped from `quad` (pixels): 125 : 88 at the quad's own scale. */
export function dataPageSize(q: Quad): { width: number; height: number } {
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const pxPerMm = Math.max(d(q[0], q[1]), d(q[3], q[2])) / TD3_MM.width;
  return { width: Math.max(1, Math.round(TD3_MM.width * pxPerMm)), height: Math.max(1, Math.round(TD3_MM.height * pxPerMm)) };
}

/** Rect after turning an image of `w × h` clockwise by `rotation` (continuous coordinates). */
export function rotateRect(r: Rect, rotation: Rotation, w: number, h: number): Rect {
  switch (rotation) {
    case 90:
      return { x: h - (r.y + r.height), y: r.x, width: r.height, height: r.width };
    case 180:
      return { x: w - (r.x + r.width), y: h - (r.y + r.height), width: r.width, height: r.height };
    case 270:
      return { x: r.y, y: w - (r.x + r.width), width: r.height, height: r.width };
    default:
      return r;
  }
}

/**
 * Where the TD3 data page (125 × 88 mm, MRZ at the bottom) sits in an upright page, from the MRZ
 * box and character pitch alone: interim geometry until the library's MRZ → data-page helper
 * lands. Horizontally centred on the MRZ; when the page below the MRZ ends at the image edge (the
 * detector outlined the booklet) that edge is used. Returns fractions of the image, or null when
 * the page doesn't fit in the image (then the whole page is kept).
 */
export function passportPageRect(box: Rect, pitch: number, width: number, height: number): Rect | null {
  if (!(pitch > 0) || !(width > 0) || !(height > 0)) return null;
  const s = pitch / MRZ_PITCH_MM;
  const pw = TD3_MM.width * s;
  const ph = TD3_MM.height * s;
  const mrzBottom = box.y + box.height;
  const edgeGap = (height - mrzBottom) / s;
  const bottom = edgeGap >= 3 && edgeGap <= 14 ? height : mrzBottom + TD3_MRZ_BOTTOM_MM * s;
  const cx = width / 2 >= box.x && width / 2 <= box.x + box.width && Math.abs(width - pw) / pw < 0.08 ? width / 2 : box.x + box.width / 2;
  let x = cx - pw / 2;
  let y = bottom - ph;
  // Tolerate a few millimetres outside the frame (clamped), not more.
  const slack = 6 * s;
  if (x < -slack || y < -slack || x + pw > width + slack || bottom > height + slack) return null;
  x = Math.max(0, x);
  y = Math.max(0, y);
  const r = Math.min(width, x + pw);
  const b = Math.min(height, bottom);
  // Nothing to gain when the page already is the data page.
  if (x <= 2 && y <= 2 && width - r <= 2 && height - b <= 2) return null;
  return { x: x / width, y: y / height, width: (r - x) / width, height: (b - y) / height };
}

/** Fractions → pixels (rounded inwards, at least 1 px). */
export function denormRect(r: Rect, width: number, height: number): Rect {
  const x = Math.max(0, Math.round(r.x * width));
  const y = Math.max(0, Math.round(r.y * height));
  const w = Math.max(1, Math.min(width - x, Math.round(r.width * width)));
  const h = Math.max(1, Math.min(height - y, Math.round(r.height * height)));
  return { x, y, width: w, height: h };
}

/** Paper tint of a page (0 = neutral): saturation of the bright paper pixels' mean colour. */
export function paperTint(data: Uint8ClampedArray, width: number, height: number): number {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 40000)));
  // Brightest 35 % of the sampled pixels are taken as paper.
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4;
      hist[(0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0)) | 0]!++;
      n++;
    }
  }
  let acc = 0;
  let cut = 255;
  for (; cut > 0; cut--) {
    acc += hist[cut]!;
    if (acc >= n * 0.35) break;
  }
  let r = 0;
  let g = 0;
  let b = 0;
  let m = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4;
      const R = data[p] ?? 0;
      const G = data[p + 1] ?? 0;
      const B = data[p + 2] ?? 0;
      if (0.299 * R + 0.587 * G + 0.114 * B < cut) continue;
      r += R;
      g += G;
      b += B;
      m++;
    }
  }
  if (!m) return 0;
  const mx = Math.max(r, g, b) / m;
  const mn = Math.min(r, g, b) / m;
  return mx > 0 ? (mx - mn) / mx : 0;
}

/** Coloured paper (pink / yellow / blue carbon copies) above this tint. */
export const CARBON_TINT = 0.07;

/** Normalised brush stroke (exam touch-ups): points and radius as fractions of the page width. */
export interface NormStroke {
  points: { x: number; y: number }[];
  radius: number;
  action: "erase" | "restore";
}

/** Stroke in page pixels (points are fractions of width / height, radius of the width). */
export function denormStroke(s: NormStroke, width: number, height: number): { points: { x: number; y: number }[]; radius: number; action: "erase" | "restore" } {
  return { points: s.points.map((p) => ({ x: p.x * width, y: p.y * height })), radius: Math.max(1, s.radius * width), action: s.action };
}

/** Size (px) of a page warped from a quad with this aspect, fitted to a long side. */
export function fitAspect(aspect: number, longSide: number): { width: number; height: number } {
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1 / Math.SQRT2;
  return a >= 1
    ? { width: Math.round(longSide), height: Math.max(1, Math.round(longSide / a)) }
    : { width: Math.max(1, Math.round(longSide * a)), height: Math.round(longSide) };
}

/**
 * A point on the page as shown (fractions, after turning it clockwise by `rotation`) → the same
 * point on the page before the turn (where brush strokes are applied).
 */
export function unrotateNorm(p: { x: number; y: number }, rotation: Rotation): { x: number; y: number } {
  switch (rotation) {
    case 90:
      return { x: p.y, y: 1 - p.x };
    case 180:
      return { x: 1 - p.x, y: 1 - p.y };
    case 270:
      return { x: 1 - p.y, y: p.x };
    default:
      return p;
  }
}

/**
 * Share of a page's pixels that carry colour (sampled). ≈ 0 for pages stored in black and white
 * or grayscale: pen colours can no longer be told apart there (exam tool hint).
 */
export function colorShare(data: Uint8ClampedArray, width: number, height: number): number {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 60000)));
  let n = 0;
  let colored = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      n++;
      if (Math.max(r, g, b) - Math.min(r, g, b) > 24) colored++;
    }
  }
  return n ? colored / n : 0;
}

/** Below this share a page is treated as black and white / grayscale. */
export const COLORLESS_SHARE = 0.001;
