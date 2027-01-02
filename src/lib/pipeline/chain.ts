/**
 * The page chain (§8.3 step 1), pure over RGBA: warp → mode step → one-tap fix → filter → adjust →
 * rotate. It runs on a ≤ 1200 px preview while the page is edited and once more on the
 * full-resolution crop when the document is saved. What the preview decided (MRZ turn and data
 * page, book gutter, the fixes that were applied) is handed to the full render, so both match.
 * A repair or a look that fails leaves the page as it was (`withFallback`), so no scan is lost.
 */
import {
  adjustImage,
  analyzeFilter,
  applyBrush,
  applyFilter,
  autoFix,
  cardCorners,
  cleanCarbonForm,
  cleanExamPaper,
  coverEdges,
  crop,
  detectFingers,
  fadeRuledLines,
  findBookGutter,
  findMrz,
  flattenBookSpread,
  flattenPage,
  isIdCard,
  isPhotograph,
  pageEdges,
  passportDataPageQuad,
  removeFingers,
  removeGutterShadow,
  resize,
  resizeToFit,
  rotate,
  warpPerspective,
  type AutoFixId,
  type FilterMode,
  type HandwritingSegmentation,
  type PageEdges,
  type Quad,
  type Rgb,
  type RgbaImage,
} from "@freedomscan/imaging";
import type { CaptureMode } from "@freedomscan/schema";
import { isFullFrame, quadBounds } from "../image-ops.ts";
import { withFallback } from "../safe.ts";
import { isNeutralAdjust, type AdjustValues } from "./page-edits.ts";
import {
  BLACK_PROBE_SIDE,
  blackInkLikely,
  CARBON_TINT,
  dataPageSize,
  denormQuad,
  denormRect,
  denormStroke,
  modeStepOf,
  normQuad,
  paperTint,
  passportPageRect,
  resolveFilter,
  rotateRect,
  type CustomsKind,
  type FlattenWish,
  type HandwritingChoice,
  type ModeFindings,
  type MrzFinding,
  type NormStroke,
  type Rotation,
} from "./plan.ts";

/** Step timings (ms) for the bench screen and the speed estimate. */
export type Trace = (step: string, ms: number) => void;

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

export function timed<T>(trace: Trace | undefined, step: string, fn: () => T): T {
  if (!trace) return fn();
  const t0 = now();
  const out = fn();
  trace(step, now() - t0);
  return out;
}

/** Whether the looks take a page for a photograph (`ModeFindings.photo`), if the mode has not said so. A card with a portrait is one. */
export const photoIn = (img: RgbaImage, found: ModeFindings, trace?: Trace): boolean | undefined =>
  found.photo ?? timed(trace, "photo", () => withFallback("imaging.isPhotograph", () => isIdCard(img) || isPhotograph(img), () => undefined));

/** What the user chose for a page (everything after the mode step). */
export interface PageEdit {
  filter: FilterMode;
  rotation: Rotation;
  autoFix: boolean;
  adjust: AdjustValues;
}

export interface ModeOptions {
  /** Book: two pages per capture (default on). */
  bookSplit: boolean;
  /** Exam: what to take off. */
  handwriting: HandwritingChoice;
  /** Exam: touch-ups on the blank page, per page part. */
  strokes: NormStroke[];
  /** Customs: what the page is ("auto" = by MRZ and paper colour). */
  customsKind: CustomsKind;
  /** Exam without the network: black pen too, at a risk for the print (experimental). */
  more?: boolean;
  /** Exam: what the network says about the page's ink. Null or absent: colours and shapes decide. */
  writing?: HandwritingSegmentation | null;
}

/** One output page of a capture (a book spread gives two). */
export interface ModePart {
  /** The page (exam: with everything that is written on it). */
  main: RgbaImage;
  /** The same page in the colours of the photo, when the step changed more than its shape. */
  plain?: RgbaImage;
  /** Exam: the blank paper (touch-ups applied). */
  blank?: RgbaImage;
  /** Exam: what brush touch-ups start from (the blank before them, its original, the paper when it is one colour). */
  brush?: { base: RgbaImage; cleaned: RgbaImage; paperColor?: Rgb };
}

export interface ModeResult {
  parts: ModePart[];
  found: ModeFindings;
}

/** Flat page from the source: perspective warp to an explicit size (preview and full match), without the sliver of desk at its edges. */
export function warpTo(src: RgbaImage, quad: Quad, size: { width: number; height: number } | null, trace?: Trace): RgbaImage {
  if (isFullFrame(quad, src.width, src.height)) {
    if (!size || (size.width === src.width && size.height === src.height)) return src;
    return timed(trace, "warp", () => resizeTo(src, size.width, size.height));
  }
  return timed(trace, "warp", () =>
    withFallback(
      "imaging.warpPerspective",
      () => warpPerspective(src, quad, { ...size, trim: true }),
      () => {
        const c = crop(src, quadBounds(quad));
        return size ? resizeTo(c, size.width, size.height) : c;
      },
    ),
  );
}

export const resizeTo = (img: RgbaImage, width: number, height: number): RgbaImage => (img.width === width && img.height === height ? img : resize(img, width, height));

export const rotatePage = (img: RgbaImage, rotation: Rotation): RgbaImage => (rotation === 0 ? img : rotate(img, rotation));

/** Bends below this share of the longer side stay unless the user asks: nobody sees them, and drawing the page anew softens it. */
const VISIBLE_BOW = 0.004;

/** What `sheetStage` found on a sheet of paper or a card. */
export type SheetFindings = Pick<ModeFindings, "fingers" | "edges" | "bow" | "bend" | "corners">;

export interface SheetWish {
  /** Take off fingers, and the table that shows at the edges. */
  clean: boolean;
  flatten: FlattenWish;
  /** A card: fill its round corners. */
  corners?: boolean;
}

/** The photo a sheet was cut out of, and along which outline. */
export interface CutFrom {
  photo: RgbaImage;
  quad: Quad;
}

/**
 * A sheet of paper before anything else is done with it: fingers at its edge and the table beside it are
 * painted over while they still have their colour, then it is laid flat. On a card, the table that shows
 * outside its round corners goes. `replay` is what the preview found, so the full page is treated exactly
 * like it; without it, `from` tells what the table looks like (absent: the page is the whole photo).
 */
export function sheetStage(sheet: RgbaImage, wish: SheetWish, replay?: SheetFindings | null, trace?: Trace, from?: CutFrom | null): { image: RgbaImage; found: SheetFindings } {
  const found: SheetFindings = {};
  let image = sheet;
  if (wish.corners && !(replay && !replay.corners)) {
    const r = timed(trace, "corners", () => withFallback("imaging.cardCorners", () => cardCorners(sheet), () => null));
    if (r?.corners) {
      found.corners = true;
      image = r.image;
    }
  }
  if (wish.clean && (replay ? replay.fingers : timed(trace, "fingers", () => withFallback("imaging.detectFingers", () => detectFingers(sheet).boxes.length > 0, () => false)))) {
    image = timed(trace, "fingers", () => withFallback("imaging.removeFingers", () => removeFingers(sheet), () => sheet));
    if (image !== sheet) found.fingers = true;
  }
  // (what is bent shows against the table: it is covered on what gets drawn, not on what is looked at)
  let pixels = image;
  if (wish.clean) {
    const edges = replay ? replay.edges : from && timed(trace, "edges", () => withFallback<PageEdges | null>("imaging.pageEdges", () => pageEdges(image, from.photo, from.quad), () => null));
    if (edges) {
      pixels = timed(trace, "edges", () => withFallback("imaging.coverEdges", () => coverEdges(image, edges), () => image));
      if (pixels !== image) found.edges = edges;
    }
  }
  if (wish.flatten !== "never" && !(replay && !replay.bow)) {
    const long = Math.max(image.width, image.height);
    const minBow = replay?.bow ? (replay.bow * long) / 2 : wish.flatten === "auto" ? VISIBLE_BOW * long : undefined;
    const r = timed(trace, "flatten", () => withFallback("imaging.flattenPage", () => flattenPage(image, { pixels, ...(replay?.bend ? { bend: replay.bend } : minBow === undefined ? {} : { minBow }) }), () => null));
    if (r && !r.flat) {
      found.bow = Math.max(r.bow, r.sideBow) / long;
      if (r.bend) found.bend = r.bend;
      pixels = r.image;
    }
  }
  return { image: pixels, found };
}

/** MRZ → upright turn and (TD3) data page, as fractions of the upright page. */
export function locateMrz(page: RgbaImage, trace?: Trace): MrzFinding | null {
  const m = timed(trace, "findMrz", () => withFallback("imaging.findMrz", () => findMrz(page), () => null));
  if (!m || m.confidence < 0.3) return null;
  const rotation = m.rotation as Rotation;
  const turned = rotation === 90 || rotation === 270;
  const w = turned ? page.height : page.width;
  const h = turned ? page.width : page.height;
  const box = rotateRect(m.box, rotation, page.width, page.height);
  const crop = m.format === "TD3" ? passportPageRect(box, m.pitch, w, h) : null;
  const quad =
    m.format === "TD3" ? timed(trace, "dataPage", () => withFallback("imaging.passportDataPageQuad", () => passportDataPageQuad(page, m, { refine: true }), () => null)) : null;
  return { format: m.format, rotation, crop, quad: quad ? normQuad(quad, page.width, page.height) : null, pxPerMm: m.pitch / 2.54, confidence: m.confidence };
}

/**
 * No page of paper, whatever it looks like. An identity card and a passport's data page have a portrait on
 * a tinted pattern: taken for a page, the pattern is whitened and the portrait becomes a hard drawing.
 */
const PICTURES: ReadonlySet<CaptureMode> = new Set(["old_photo", "id_card"]);

/**
 * The mode's own step between warp and filter. `found` (from the preview) replaces the
 * measurements at full resolution so both renders agree.
 */
export function runModeStep(flat: RgbaImage, mode: CaptureMode, opts: ModeOptions, found?: ModeFindings, trace?: Trace): ModeResult {
  switch (modeStepOf(mode)) {
    case "book": {
      const gutter =
        found?.gutter ??
        timed(trace, "gutter", () => withFallback("imaging.findBookGutter", () => findBookGutter(flat).x / flat.width, () => 0.5));
      if (opts.bookSplit) {
        const pair = timed(trace, "flattenBookSpread", () =>
          withFallback<RgbaImage[] | null>(
            "imaging.flattenBookSpread",
            () => flattenBookSpread(flat, { gutterX: gutter * flat.width, fingers: "remove", shadow: "remove", cropToEdges: true }),
            () => null,
          ),
        );
        if (pair && pair.length === 2) return { parts: pair.map((main) => ({ main })), found: { gutter } };
        return { parts: [{ main: flat }], found: { gutter } };
      }
      const cleaned = timed(trace, "bookCleanup", () =>
        withFallback("imaging.removeGutterShadow", () => removeGutterShadow(withFallback("imaging.removeFingers", () => removeFingers(flat), () => flat)), () => flat),
      );
      return { parts: [{ main: cleaned }], found: { gutter } };
    }
    case "exam": {
      if (opts.handwriting === "keep") return { parts: [{ main: flat }], found: {} };
      const keepRed = opts.handwriting === "answers_only";
      // The strokes are taken off the photograph; white paper and crisp print are left to the look, as on every page.
      const res = timed(trace, "cleanExamPaper", () =>
        withFallback(
          "imaging.cleanExamPaper",
          () => cleanExamPaper(flat, { keepRed, blackInk: opts.more ? "remove" : "keep", whiten: false, base: false, ...(opts.writing ? { segmentation: opts.writing } : {}) }),
          () => null,
        ),
      );
      if (!res) return { parts: [{ main: flat }], found: {} };
      const part: ModePart = { main: flat, blank: res.image, brush: { base: flat, cleaned: res.image } };
      // With black ink kept, a quick check on a small copy says whether black answers are likely
      // left (the brush hint); the full-resolution render reuses the preview's answer.
      const network = Boolean(opts.writing);
      const blackLeft = network || opts.more ? false : (found?.blackLeft ?? blackAnswersLeft(flat, keepRed, trace));
      return { parts: [withStrokes(part, opts.strokes, trace)], found: { removed: res.stats.removedFraction, blackLeft, network } };
    }
    case "customs":
    case "passport": {
      const kind: CustomsKind = mode === "passport" ? "mrz" : opts.customsKind;
      const mrz = found && "mrz" in found ? (found.mrz ?? null) : kind === "auto" || kind === "mrz" ? locateMrz(flat, trace) : null;
      if (mrz && kind !== "carbon" && kind !== "document") {
        // The library's data page (snapped to the page edges), upright; else the MRZ-based crop.
        if (mrz.quad) {
          const q = denormQuad(mrz.quad, flat.width, flat.height);
          const dataPage = timed(trace, "warp", () => withFallback<RgbaImage | null>("imaging.warpPerspective", () => warpPerspective(flat, q, { ...dataPageSize(q), trim: true }), () => null));
          if (dataPage) return { parts: [{ main: dataPage }], found: { mrz, photo: true } };
        }
        let page = rotatePage(flat, mrz.rotation);
        if (mrz.crop) page = crop(page, denormRect(mrz.crop, page.width, page.height));
        return { parts: [{ main: page }], found: { mrz, photo: true } };
      }
      if (mode === "passport") return { parts: [{ main: flat }], found: { mrz: null, photo: true } };
      const carbon = kind === "carbon" || (kind === "auto" && (found?.carbon ?? paperTint(flat.data, flat.width, flat.height) >= CARBON_TINT));
      if (carbon) {
        const cleaned = timed(trace, "cleanCarbonForm", () =>
          withFallback("imaging.cleanCarbonForm", () => cleanCarbonForm(flat, { keepStamps: true, boostFaint: true }), () => null),
        );
        if (cleaned) return { parts: [{ main: cleaned, plain: flat }], found: { mrz: null, carbon: true } };
      }
      return { parts: [{ main: flat }], found: { mrz: null, carbon: false } };
    }
    case "ruled_lines":
      return { parts: [{ main: timed(trace, "cleanup", () => withFallback("imaging.fadeRuledLines", () => fadeRuledLines(flat), () => flat)), plain: flat }], found: {} };
    default:
      return { parts: [{ main: flat }], found: PICTURES.has(mode) ? { photo: true } : {} };
  }
}

/** The picture a look starts from: "original" is the page as photographed, only cut out and straight. */
export const pictureOf = (part: ModePart, filter: FilterMode): RgbaImage => (filter === "original" ? (part.plain ?? part.main) : part.main);

/** Exam: whether black-pen answers are probably still on the page after a removal that keeps black ink. */
export function blackAnswersLeft(page: RgbaImage, keepRed: boolean, trace?: Trace): boolean {
  return timed(trace, "blackCheck", () =>
    withFallback(
      "imaging.cleanExamPaper",
      () => {
        const small = Math.max(page.width, page.height) > BLACK_PROBE_SIDE ? resizeToFit(page, BLACK_PROBE_SIDE) : page;
        return blackInkLikely(cleanExamPaper(small, { keepRed, blackInk: "remove", whiten: false, base: false }).stats.pixels);
      },
      () => false,
    ),
  );
}

/** Exam: the brush touch-ups (補擦 / 還原) on the blank paper of a part. */
export function withStrokes(part: ModePart, strokes: NormStroke[], trace?: Trace): ModePart {
  if (!part.brush || !part.blank || strokes.length === 0) return part;
  const { base, cleaned, paperColor } = part.brush;
  const px = strokes.map((s) => denormStroke(s, cleaned.width, cleaned.height));
  const blank = timed(trace, "brush", () => withFallback("imaging.applyBrush", () => applyBrush(base, cleaned, px, paperColor ? { paperColor } : {}), () => cleaned));
  return { ...part, blank };
}

/**
 * `moire`: the one-tap fix's moiré score of the unfixed page. A de-moiréd screen photo no longer
 * shows its pattern, so without it "auto" would threshold the faint residue into dashes.
 * `photo`: whether it is a photograph, if that is known (`ModeFindings.photo`).
 */
export function filterPage(img: RgbaImage, filter: FilterMode, moire?: number | null, writing?: HandwritingSegmentation | null, photo?: boolean): RgbaImage {
  const opts = { ...(moire != null ? { moire } : {}), ...(writing ? { segmentation: writing } : {}), ...(photo !== undefined ? { photo } : {}) };
  return withFallback("imaging.applyFilter", () => applyFilter(img, filter, opts), () => img);
}

export interface FinishResult {
  image: RgbaImage;
  /** Fixes applied (null when the one-tap fix is off). */
  fixes: AutoFixId[] | null;
  /** Moiré score the one-tap fix measured (null when it did not run). */
  moire?: number | null;
}

/**
 * One-tap fix. `replay` repeats a decision taken on the preview (nothing else is looked for but grain,
 * which the small copy hardly has); without it the page is measured and only what it needs is fixed.
 * A look always follows (the original goes without fixes), so shadows, dim light and the lamp's tint are
 * listed here and taken away by the look, which has to see the light as it was photographed. The one
 * page without a look is the copy for the reader (`readingCopyOf`): grain may stay on it (`reading`),
 * for the reader makes no more mistakes with it.
 */
export function fixStage(img: RgbaImage, on: boolean, replay: AutoFixId[] | null | undefined, trace?: Trace, photo?: boolean, reading = false): FinishResult {
  if (!on) return { image: img, fixes: null };
  const res = timed(trace, "autoFix", () =>
    withFallback(
      "imaging.autoFix",
      () => autoFix(img, { ...(replay ? { replay } : {}), ...(reading ? { skip: ["grain"] } : {}), beforeLook: true, ...(photo !== undefined ? { photo } : {}) }),
      () => null,
    ),
  );
  return res ? { image: res.image, fixes: res.applied, moire: res.analysis.moire?.score ?? null } : { image: img, fixes: [], moire: null };
}

/**
 * The look a new page starts with: its filter — or, for a photo of a screen with pale print, the calm
 * one "auto" finds for it. A screen's pattern is measured once, on the page before the one-tap fix
 * (`moire`, from `fixStage`); the full-size render repeats the fix without measuring, so it is told by name.
 */
export function startFilter(img: RgbaImage, filter: FilterMode, found: ModeFindings | null | undefined, moire: number | null | undefined, trace?: Trace): FilterMode {
  if (resolveFilter(filter, found) !== "auto") return filter;
  const auto = timed(trace, "autoPick", () => withFallback("imaging.analyzeFilter", () => analyzeFilter(img, { ...(moire == null ? {} : { moire }), ...(found?.photo !== undefined ? { photo: found.photo } : {}) }), () => null));
  return auto?.reason === "moire" ? auto.mode : filter;
}

/**
 * The look: the filter, with "auto" resolved for what the mode found (see `resolveFilter`). `moire`
 * is the one-tap fix's measurement (`FinishResult.moire`), so "auto" still knows a de-moiréd screen
 * photo. `writing`: what the network says about the ink, for the look without handwriting.
 */
export function lookStage(img: RgbaImage, filter: FilterMode, found: ModeFindings | null | undefined, trace?: Trace, moire?: number | null, writing?: HandwritingSegmentation | null): RgbaImage {
  const f = resolveFilter(filter, found);
  return f === "original" ? img : timed(trace, "filter", () => filterPage(img, f, moire, writing, found?.photo));
}

export function adjustStage(img: RgbaImage, adjust: AdjustValues, trace?: Trace): RgbaImage {
  if (isNeutralAdjust(adjust)) return img;
  return timed(trace, "adjust", () =>
    withFallback("imaging.adjustImage", () => adjustImage(img, { brightness: adjust.brightness, contrast: adjust.contrast, sharpness: adjust.sharpness }), () => img),
  );
}

/**
 * After the mode step: one-tap fix (when on) → filter → adjust → rotate.
 * `fixes` replays a decision taken on the preview (see `fixStage`).
 */
export function finishPage(
  img: RgbaImage,
  edit: PageEdit,
  ctx: { found?: ModeFindings | null; fixes?: AutoFixId[] | null; rotate?: boolean; writing?: HandwritingSegmentation | null },
  trace?: Trace,
): FinishResult {
  const fixed = fixStage(img, edit.autoFix, ctx.fixes, trace, ctx.found?.photo, edit.filter === "original");
  let out = lookStage(fixed.image, edit.filter, ctx.found, trace, fixed.moire, ctx.writing);
  out = adjustStage(out, edit.adjust, trace);
  if (ctx.rotate !== false && edit.rotation) out = timed(trace, "rotate", () => rotatePage(out, edit.rotation));
  return { image: out, fixes: fixed.fixes };
}
