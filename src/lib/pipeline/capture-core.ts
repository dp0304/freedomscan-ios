/**
 * Photo → page pipeline, platform-free: decoding, encoding and files go through `PixelIo`, so the
 * same code runs in the engine's worker (canvas codecs, V8 / JavaScriptCore with a JIT) and in
 * tests.
 *
 * 1. `capture`: the photo is decoded upright at ≤ 1600 px for detection, quality hints and the
 *    corner editor; the photo itself is kept as the page's full-resolution source.
 * 2. `renderPreview`: warp → mode step → fix → filter → adjust → rotate on a ≤ 1200 px page, with
 *    the intermediate images cached so filter, fix and slider changes only redo what changed.
 * 3. `renderFull` (on save): the page's region of the photo at 2400 / 3200 px, through the same
 *    chain, replaying what the preview decided (MRZ turn and crop, gutter, fixes).
 */
import { FILTER_INFO, type AutoFixId, type FilterMode, type HandwritingSegmentation, type Quad, type Rect, type RgbaImage } from "@freedomscan/imaging";
import type { CaptureMode } from "@freedomscan/schema";
import { flawOf, modeSpec } from "../camera.ts";
import { shortId } from "../ids.ts";
import { clampQuad, fitWithin, isConvexQuad, quadBounds, scaleQuad } from "../image-ops.ts";
import { partsFor, type FullRender, type SessionOptions, type SessionPage } from "../session.ts";
import { analyzePage, downscale, makeThumbnail, type PageAnalysis } from "./capture.ts";
import {
  adjustStage,
  finishPage,
  fixStage,
  lookStage,
  photoIn,
  pictureOf,
  resizeTo,
  rotatePage,
  runModeStep,
  sheetStage,
  startFilter,
  timed,
  warpTo,
  withStrokes,
  type ModePart,
  type ModeResult,
  type Trace,
} from "./chain.ts";
import { editOf, fullKey, isFixed, isFullCurrent, modeKey, modeOptionsOf, NO_ADJUST, pageAspect, sheetWish, takesOff, writingKey } from "./page-edits.ts";
import {
  ANALYSIS_MAX_SIDE,
  defaultFilterFor,
  FINE_SIDE,
  fitAspect,
  longSideIn,
  MINI_MAX_SIDE,
  outputSideFor,
  PAGE_BUDGET_MS,
  pageDpi,
  PREVIEW_MAX_SIDE,
  resolveFilter,
  sideWithin,
  TD3_MM,
  updateSpeed,
  type ModeFindings,
} from "./plan.ts";

export interface PixelIo {
  /** Decode upright (EXIF applied), at most `maxSide` px. `width` / `height`: the photo's own size, upright. */
  load(uri: string, maxSide: number): Promise<{ image: RgbaImage; width: number; height: number }>;
  /** Part of a photo: `rect` in upright photo pixels, scaled by `scale` (≤ 1). */
  region(uri: string, rect: Rect, scale: number): Promise<RgbaImage>;
  /** Encode to a JPEG file in the cache; returns its uri. */
  save(img: RgbaImage, name: string, quality: number): Promise<string>;
  /**
   * Which ink of a flat page is writing, by the network. `key` stands for the page: whoever makes
   * its other size gets the same answer. Null: there is no network here, or it failed.
   */
  writing?(key: string, page: () => RgbaImage | Promise<RgbaImage>): Promise<HandwritingSegmentation | null>;
  /** Let other work (cancellation, messages) run between heavy steps. */
  pause(): Promise<void>;
}

export type Variant = "main" | "blank";

export interface FullOptions {
  /** Force the stored page's long side (bench); default by mode and device speed. */
  side?: number;
  trace?: Trace;
  paper?: "A4" | "Letter";
}

/** The outline on the camera's picture, as fractions of the upright photo. */
export interface LiveOutline {
  quad: Quad;
  confidence: number;
}

export interface PhotoTask {
  uri: string;
  live?: LiveOutline | null;
  filter?: FilterMode | null;
}

/** From here the live outline counts: it was drawn over the page while the user pressed. */
const LIVE_TRUST = 0.7;
/** Corners this close to each other (share of the diagonal) are the same page. */
const SAME_PAGE = 0.07;

/**
 * The photo is measured again, longer and in finer detail than the live picture. Where that is sure it
 * counts: on real photos it is wrong far less often than the live outline. Where it isn't, what the
 * user saw outlined decides.
 */
export function trustLive(a: PageAnalysis, live: LiveOutline | null | undefined, width: number, height: number): PageAnalysis {
  if ((a.detected && !a.uncertain) || !live || live.confidence < LIVE_TRUST) return a;
  const quad = clampQuad(live.quad.map((p) => ({ x: p.x * width, y: p.y * height })) as Quad, width, height);
  if (!isConvexQuad(quad)) return a;
  const off = Math.max(...quad.map((p, i) => Math.hypot(p.x - a.quad[i]!.x, p.y - a.quad[i]!.y))) / Math.hypot(width, height);
  if (a.detected && off <= SAME_PAGE) return { ...a, uncertain: false };
  return { ...a, quad, detected: true, confidence: live.confidence, uncertain: false };
}

export interface SavedImage {
  uri: string;
  width: number;
  height: number;
}

/** Bounded cache: pixels are big. */
class Lru<V> {
  private m = new Map<string, V>();
  constructor(private max: number) {}
  get(k: string): V | undefined {
    const v = this.m.get(k);
    if (v !== undefined) {
      this.m.delete(k);
      this.m.set(k, v);
    }
    return v;
  }
  set(k: string, v: V): void {
    this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
  }
  deleteWhere(pred: (k: string) => boolean): void {
    for (const k of [...this.m.keys()]) if (pred(k)) this.m.delete(k);
  }
  clear(): void {
    this.m.clear();
  }
}

function previewSize(page: SessionPage, src: RgbaImage, mode: CaptureMode): { width: number; height: number } {
  if (modeSpec(mode).guide === "portrait") return fitWithin(src.width, src.height, PREVIEW_MAX_SIDE);
  return fitAspect(page.aspect, PREVIEW_MAX_SIDE);
}

function partOf(result: ModeResult, page: SessionPage) {
  return result.parts[page.part === "right" ? 1 : 0] ?? result.parts[0]!;
}

/** What the fix starts from: the page in the colours its look needs, or the blank paper with its touch-ups. */
function pickVariant(part: ModePart, page: SessionPage, variant: Variant, trace?: Trace): RgbaImage {
  return variant === "blank" ? (withStrokes(part, page.strokes, trace).blank ?? part.main) : pictureOf(part, page.filter);
}

/** The pictures of a part, made as small as the preview. */
function partAt(part: ModePart, size: { width: number; height: number }): ModePart {
  const done = new Map<RgbaImage, RgbaImage>();
  const at = (img: RgbaImage): RgbaImage => {
    if (img.width <= size.width) return img;
    const hit = done.get(img) ?? resizeTo(img, size.width, size.height);
    done.set(img, hit);
    return hit;
  };
  return {
    main: at(part.main),
    ...(part.plain && { plain: at(part.plain) }),
    ...(part.blank && { blank: at(part.blank) }),
    ...(part.brush && { brush: { ...part.brush, base: at(part.brush.base), cleaned: at(part.brush.cleaned) } }),
  };
}

async function timedAsync<T>(trace: Trace | undefined, step: string, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  const out = await fn();
  trace?.(step, Date.now() - t0);
  return out;
}

export class CaptureCore {
  /** ≤ 1600 px decoded sources, by capture. */
  private analysis = new Lru<RgbaImage>(6);
  /** Preview-size mode step results, by capture and what they depend on. */
  private modeResults = new Lru<ModeResult>(5);
  /** The mode step's result as fine as the photo allows, for the capture it was last needed for. */
  private fineResults = new Lru<ModeResult>(1);
  /** Preview after the fix (before the filter), by page + variant, the photo's own colours apart. */
  private fixed = new Lru<{ key: string; image: RgbaImage; fixes: AutoFixId[] | null; moire: number | null; found: ModeFindings }>(8);
  /** Preview after the filter (before adjust / rotate), by page + variant. */
  private looks = new Lru<{ key: string; image: RgbaImage }>(4);
  /** Filter-strip thumbnails: key → file uri. */
  private minis = new Map<string, string>();
  /** What the network said about a page's ink: the stored page loses the same strokes as its preview. */
  private writings = new Lru<{ found: HandwritingSegmentation | null }>(6);
  /** Measured cost of the full-resolution chain on this device (ms per output megapixel). */
  speedMsPerMp: number | null = null;
  private io: PixelIo;

  constructor(io: PixelIo) {
    this.io = io;
  }

  forgetPage(id: string): void {
    this.fixed.deleteWhere((k) => k.startsWith(`${id}|`));
    this.looks.deleteWhere((k) => k.startsWith(`${id}|`));
  }

  forgetAll(): void {
    this.analysis.clear();
    this.modeResults.clear();
    this.fineResults.clear();
    this.fixed.clear();
    this.looks.clear();
    this.minis.clear();
    this.writings.clear();
  }

  /** The network's opinion about a page, asked for once. `flat`: the page, as large as the photo allows. */
  private async writingOf(key: string, flat: () => RgbaImage | Promise<RgbaImage>, trace?: Trace): Promise<HandwritingSegmentation | null> {
    const { writing } = this.io;
    if (!writing) return null;
    const hit = this.writings.get(key);
    if (hit) return hit.found;
    const found = await timedAsync(trace, "handwriting", () => writing(key, flat));
    this.writings.set(key, { found });
    return found;
  }

  /** The same for the look without handwriting, which every mode has. Null: another look. `full`: the page at full size, when it is there. */
  private async lookWriting(mode: CaptureMode, options: SessionOptions, page: SessionPage, found: ModeFindings, full: RgbaImage | null, trace?: Trace): Promise<HandwritingSegmentation | null> {
    if (resolveFilter(page.filter, found) !== "no_handwriting") return null;
    return this.writingOf(
      writingKey(page, mode, options),
      async () => {
        if (full) return full;
        const { result } = await this.modeResult(mode, options, page, trace);
        const small = pictureOf(partOf(result, page), page.filter);
        const fine = await this.finePage(page, trace);
        if (!fine || fine.width <= small.width) return small;
        const flat = sheetStage(fine, sheetWish(mode, page), found, trace).image;
        return pictureOf(partOf(runModeStep(flat, mode, { ...modeOptionsOf(page, options), handwriting: "keep", strokes: [] }, found, trace), page), page.filter);
      },
      trace,
    );
  }

  async analysisImageOf(page: Pick<SessionPage, "captureId" | "sourceUri">): Promise<RgbaImage> {
    const hit = this.analysis.get(page.captureId);
    if (hit) return hit;
    const { image } = await this.io.load(page.sourceUri, ANALYSIS_MAX_SIDE);
    this.analysis.set(page.captureId, image);
    return image;
  }

  /**
   * Photo → page(s) of `mode`, preview rendered (a split book spread gives two pages). `live`: the
   * outline the camera showed when the picture was taken; `filter`: the look to start with.
   */
  async capture(input: PhotoTask, mode: CaptureMode, options: SessionOptions, trace?: Trace): Promise<SessionPage[]> {
    const captureId = shortId();
    const src = await timedAsync(trace, "decode", () => this.io.load(input.uri, ANALYSIS_MAX_SIDE));
    const image = src.image;
    this.analysis.set(captureId, image);
    // The corner editor shows this copy; written while the page is analysed.
    const sourceSaved = this.io.save(image, `${captureId}-src`, 0.9);
    const a = trustLive(timed(trace, "detect", () => analyzePage(image, mode)), input.live, image.width, image.height);
    const template: SessionPage = {
      id: captureId,
      captureId,
      part: null,
      sourceUri: await sourceSaved,
      sourceWidth: image.width,
      sourceHeight: image.height,
      fullUri: input.uri,
      fullWidth: src.width,
      fullHeight: src.height,
      quad: a.quad,
      aspect: pageAspect(a.quad, image.width, image.height),
      detected: a.detected,
      cornersUncertain: a.uncertain,
      filter: input.filter ?? defaultFilterFor(mode),
      rotation: 0,
      // One-tap fix starts on (as on web): it fixes what the photo needs (shadows, lighting, colour
      // cast; show-through and moiré only where present) and the chips show it.
      autoFix: true,
      fixes: null,
      adjust: NO_ADJUST,
      strokes: [],
      customsKind: "auto",
      found: null,
      outputUri: null,
      outputWidth: 0,
      outputHeight: 0,
      thumbUri: null,
      blankUri: null,
      blankThumbUri: null,
      full: null,
      flaw: flawOf(a.quality, mode),
      status: "processing",
    };
    const parts = mode === "book" ? partsFor(template, options.bookSplit) : [template];
    const pages = await this.renderPreview(mode, options, parts, trace, !input.filter);
    // Whether it is a photograph shows once it lies flat, and only then does it matter what is soft on it.
    return pages.map((p) => (p.flaw && p.found?.photo ? { ...p, flaw: flawOf(a.quality, mode, true) } : p));
  }

  /** Corners as the detector finds them for `mode` (the corner editor's "auto"). */
  async detect(page: Pick<SessionPage, "captureId" | "sourceUri">, mode: CaptureMode) {
    return analyzePage(await this.analysisImageOf(page), mode);
  }

  /** Mode step on the preview page (cached per capture; exam touch-ups are applied after it). */
  private async modeResult(mode: CaptureMode, options: SessionOptions, page: SessionPage, trace?: Trace): Promise<{ key: string; result: ModeResult }> {
    const key = modeKey(page, mode, options);
    const cacheKey = `${page.captureId}|${key}`;
    const hit = this.modeResults.get(cacheKey);
    if (hit) return { key, result: hit };
    const src = await this.analysisImageOf(page);
    const size = previewSize(page, src, mode);
    const fine = takesOff(mode, options) ? await this.finePage(page, trace) : null;
    const result = await this.modeStep(mode, options, page, fine ?? warpTo(src, page.quad, size, trace), null, trace);
    const whole: ModeResult = fine ? { parts: result.parts.map((p) => partAt(p, size)), found: result.found } : result;
    if (fine) this.fineResults.set(cacheKey, result);
    this.modeResults.set(cacheKey, whole);
    return { key, result: whole };
  }

  /** Sheet and mode step on the page cut out of the photo, at any size, without touch-ups. `found`: what they found on another size of it. */
  private async modeStep(mode: CaptureMode, options: SessionOptions, page: SessionPage, sheet: RgbaImage, found: ModeFindings | null, trace?: Trace): Promise<ModeResult> {
    await this.io.pause();
    const flat = sheetStage(sheet, sheetWish(mode, page), found, trace, found ? null : { photo: await this.analysisImageOf(page), quad: page.quad });
    await this.io.pause();
    const writing = takesOff(mode, options) ? await this.writingOf(writingKey(page, mode, options), () => flat.image, trace) : null;
    const result = runModeStep(flat.image, mode, { ...modeOptionsOf(page, options), strokes: [], writing }, found ?? undefined, trace);
    return { parts: result.parts, found: { ...result.found, ...flat.found } };
  }

  /**
   * Pens are told from print by the finest strokes, which the small copy has lost: "=" looks like
   * pencil there. The exam step gets its page from the photo itself, and the preview is made from
   * what comes out. Null: the photo can't be read (any more).
   */
  private async finePage(page: SessionPage, trace?: Trace): Promise<RgbaImage | null> {
    const side = sideWithin(FINE_SIDE, longSideIn(page.quad, page.fullWidth ? page.fullWidth / page.sourceWidth : 1));
    const target = fitAspect(page.aspect, side);
    try {
      const { img, quad } = await this.fullRegion(page, target, trace);
      return warpTo(img, quad, target, trace);
    } catch {
      return null;
    }
  }

  /**
   * What shows through from the back of thin paper is told from print by its softness, and everything is
   * soft on the small copy: letters of the back would stay in the preview that the stored page loses. Such
   * a page is repaired at the finer size, then made small. Null: the photo has no more to give.
   */
  private async thinPreview(mode: CaptureMode, options: SessionOptions, page: SessionPage, variant: Variant, from: { modeKey: string; found: ModeFindings; fixes: AutoFixId[]; small: RgbaImage }, trace?: Trace): Promise<RgbaImage | null> {
    if (modeSpec(mode).guide === "portrait") return null;
    const cacheKey = `${page.captureId}|${from.modeKey}`;
    let fine = this.fineResults.get(cacheKey);
    if (!fine) {
      const sheet = await this.finePage(page, trace);
      if (!sheet) return null;
      fine = await this.modeStep(mode, options, page, sheet, from.found, trace);
      this.fineResults.set(cacheKey, fine);
    }
    const src = pickVariant(partOf(fine, page), page, variant, trace);
    if (src.width <= from.small.width) return null;
    await this.io.pause();
    return resizeTo(fixStage(src, true, from.fixes, trace, from.found.photo).image, from.small.width, from.small.height);
  }

  /** The preview of one page variant up to the fix (cached). */
  private async fixedPreview(mode: CaptureMode, options: SessionOptions, page: SessionPage, variant: Variant, trace?: Trace) {
    const { key: mk, result } = await this.modeResult(mode, options, page, trace);
    const src = pickVariant(partOf(result, page), page, variant, trace);
    const key = `${mk}|f${isFixed(page) ? 1 : 0}${variant === "blank" && page.strokes.length ? `|${JSON.stringify(page.strokes)}` : ""}`;
    const cacheKey = `${page.id}|${variant}${page.filter === "original" ? "|photo" : ""}`;
    const hit = this.fixed.get(cacheKey);
    if (hit && hit.key === key) return { ...hit, modeKey: mk };
    // The blank exam page replays the original's fixes, so both versions match.
    const replay = variant === "blank" ? this.fixed.get(`${page.id}|main`)?.fixes : undefined;
    const found = isFixed(page) || page.filter !== "original" ? { ...result.found, photo: photoIn(src, result.found, trace) } : result.found;
    const fx = fixStage(src, isFixed(page), replay, trace, found.photo);
    const thin = fx.fixes?.includes("show_through") ? await this.thinPreview(mode, options, page, variant, { modeKey: mk, found, fixes: fx.fixes, small: fx.image }, trace) : null;
    const entry = { key, image: thin ?? fx.image, fixes: fx.fixes, moire: fx.moire ?? null, found };
    this.fixed.set(cacheKey, entry);
    return { ...entry, modeKey: mk };
  }

  /** The preview up to the filter (cached): the base of the adjust sheet. */
  async lookPreview(mode: CaptureMode, options: SessionOptions, page: SessionPage, variant: Variant = "main", trace?: Trace): Promise<RgbaImage> {
    const fx = await this.fixedPreview(mode, options, page, variant, trace);
    const key = `${fx.key}|${page.filter}`;
    const cacheKey = `${page.id}|${variant}`;
    const hit = this.looks.get(cacheKey);
    if (hit && hit.key === key) return hit.image;
    const writing = await this.lookWriting(mode, options, page, fx.found, null, trace);
    const image = lookStage(fx.image, page.filter, fx.found, trace, fx.moire, writing);
    this.looks.set(cacheKey, { key, image });
    return image;
  }

  /** Render the previews of one capture's pages (all parts), status ready. `pick`: a new photo, nobody chose its look yet. */
  async renderPreview(mode: CaptureMode, options: SessionOptions, pages: SessionPage[], trace?: Trace, pick = false): Promise<SessionPage[]> {
    const out: SessionPage[] = [];
    for (const input of pages) {
      let page = input;
      try {
        const main = await this.fixedPreview(mode, options, page, "main", trace);
        // A photo of a screen starts in grayscale rather than black-and-white.
        if (pick) {
          const filter = startFilter(main.image, page.filter, main.found, main.moire, trace);
          if (filter !== page.filter) page = { ...page, filter };
        }
        await this.io.pause();
        const look = await this.lookPreview(mode, options, page, "main", trace);
        const shown = rotatePage(adjustStage(look, page.adjust, trace), page.rotation);
        const thumb = timed(trace, "thumb", () => makeThumbnail(shown));
        let blank: RgbaImage | null = null;
        const { result } = await this.modeResult(mode, options, page);
        if (partOf(result, page).blank) {
          await this.io.pause();
          const blankLook = await this.lookPreview(mode, options, page, "blank", trace);
          blank = rotatePage(adjustStage(blankLook, page.adjust), page.rotation);
        }
        const [outputUri, thumbUri, blankUri, blankThumbUri] = await timedAsync(trace, "encode", () =>
          Promise.all([
            this.io.save(shown, `${page.id}-p`, 0.86),
            this.io.save(thumb, `${page.id}-t`, 0.76),
            blank ? this.io.save(blank, `${page.id}-b`, 0.86) : null,
            blank ? this.io.save(makeThumbnail(blank), `${page.id}-bt`, 0.76) : null,
          ]),
        );
        out.push({
          ...page,
          found: main.found,
          fixes: main.fixes,
          outputUri,
          outputWidth: shown.width,
          outputHeight: shown.height,
          thumbUri,
          blankUri,
          blankThumbUri,
          status: "ready",
          error: undefined,
        });
      } catch (e) {
        out.push({ ...page, status: "error", error: e instanceof Error ? e.message : String(e) });
      }
      await this.io.pause();
    }
    return out;
  }

  /** Exam brush editor: the blank page with `page.strokes` (as shown: filter, adjust, rotation). */
  async blankPreview(mode: CaptureMode, options: SessionOptions, page: SessionPage): Promise<SavedImage> {
    const look = await this.lookPreview(mode, options, page, "blank");
    const img = rotatePage(adjustStage(look, page.adjust), page.rotation);
    return { uri: await this.io.save(img, `${page.id}-brush`, 0.85), width: img.width, height: img.height };
  }

  /** Filter-strip thumbnail of a page in `filter` (fix and mode step applied, no adjust), cached. */
  async filterMini(mode: CaptureMode, options: SessionOptions, page: SessionPage, filter: SessionPage["filter"], variant: Variant = "main"): Promise<string> {
    const fx = await this.fixedPreview(mode, options, { ...page, filter }, variant);
    const key = `${page.id}|${variant}|${fx.key}|${filter}|${page.rotation}`;
    const hit = this.minis.get(key);
    if (hit) return hit;
    // A look that takes something off the page must be able to see it: filtered large, then made small.
    const small = downscale(fx.image, Math.max(MINI_MAX_SIDE, FILTER_INFO[filter].minSide ?? 0));
    // (nobody asks the network for a thumbnail, but what it said already counts)
    const writing = this.writings.get(writingKey(page, mode, options))?.found;
    const img = rotatePage(downscale(lookStage(small, filter, fx.found, undefined, fx.moire, writing), MINI_MAX_SIDE), page.rotation);
    const uri = await this.io.save(img, `mini-${shortId()}`, 0.8);
    this.minis.set(key, uri);
    return uri;
  }

  /** Live adjust preview (≤ `side` px) of a page: the filtered preview with the sliders applied. */
  async adjustPreview(mode: CaptureMode, options: SessionOptions, page: SessionPage, adjust: SessionPage["adjust"], side = 720, variant: Variant = "main"): Promise<SavedImage> {
    const base = downscale(await this.lookPreview(mode, options, page, variant), side);
    const img = rotatePage(adjustStage(base, adjust), page.rotation);
    return { uri: await this.io.save(img, `adjust-${shortId()}`, 0.8), width: img.width, height: img.height };
  }

  /** The page's region of the full photo, cropped and scaled while decoding; quad in its pixels. */
  private async fullRegion(page: SessionPage, target: { width: number; height: number }, trace?: Trace): Promise<{ img: RgbaImage; quad: SessionPage["quad"] }> {
    if (!page.fullUri || !page.fullWidth) return { img: await this.analysisImageOf(page), quad: page.quad };
    const q = scaleQuad(page.quad, page.fullWidth / page.sourceWidth);
    const b = quadBounds(q);
    const pad = Math.round(Math.max(b.width, b.height) * 0.01) + 2;
    const x = Math.max(0, Math.floor(b.x - pad));
    const y = Math.max(0, Math.floor(b.y - pad));
    const width = Math.max(1, Math.min(page.fullWidth, Math.ceil(b.x + b.width + pad)) - x);
    const height = Math.max(1, Math.min(page.fullHeight, Math.ceil(b.y + b.height + pad)) - y);
    // Keep ≈ 10 % more pixels than the page needs (bilinear warp), never upscale.
    const wv = Math.max(Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y), Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y));
    const hv = Math.max(Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y), Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y));
    const r = Math.min(1, Math.max(target.width / Math.max(1, wv), target.height / Math.max(1, hv)) * 1.1);
    const img = await timedAsync(trace, "decode", () => this.io.region(page.fullUri!, { x, y, width, height }, r < 0.98 ? r : 1));
    const kx = img.width / width;
    const ky = img.height / height;
    return { img, quad: q.map((p) => ({ x: (p.x - x) * kx, y: (p.y - y) * ky })) as SessionPage["quad"] };
  }

  /**
   * Full-resolution render of one capture's pages (all parts at once: a book spread is split once).
   * Pages whose `full` is current are returned as they are.
   */
  async renderFull(mode: CaptureMode, options: SessionOptions, pages: SessionPage[], opts: FullOptions = {}): Promise<SessionPage[]> {
    const stale = pages.filter((p) => !isFullCurrent(p, mode, options));
    if (stale.length === 0) return pages;
    const t0 = Date.now();
    const template = stale[0]!;
    const trace = opts.trace;
    const portrait = modeSpec(mode).guide === "portrait";
    const variants = takesOff(mode, options) ? 2 : 1;
    const inPhoto = longSideIn(template.quad, template.fullWidth ? template.fullWidth / template.sourceWidth : 1);
    const side = sideWithin(opts.side ?? outputSideFor(mode, this.speedMsPerMp, PAGE_BUDGET_MS, variants), inPhoto);
    const target = portrait ? null : fitAspect(template.aspect, side);
    const preview = fitAspect(template.aspect, PREVIEW_MAX_SIDE);
    const region = portrait ? { img: await this.analysisImageOf(template), quad: template.quad } : await this.fullRegion(template, target!, trace);
    await this.io.pause();
    const sheet = portrait ? region.img : warpTo(region.img, region.quad, target, trace);
    await this.io.pause();
    // (what the small copy shows beside the page; the region here was cut off right at its edges)
    const from = template.found ? null : { photo: await this.analysisImageOf(template), quad: template.quad };
    const flat = sheetStage(sheet, sheetWish(mode, template), template.found, trace, from).image;
    await this.io.pause();
    // Replay what the preview found (MRZ, gutter, carbon) so the stored page matches the preview.
    const writing = takesOff(mode, options) ? await this.writingOf(writingKey(template, mode, options), () => flat, trace) : null;
    const result = runModeStep(flat, mode, { ...modeOptionsOf(template, options), writing }, template.found ?? undefined, trace);
    await this.io.pause();
    const scale = target ? target.width / Math.max(1, preview.width) : 1;
    const out: SessionPage[] = [];
    let mp = 0;
    for (const page of pages) {
      if (!stale.includes(page)) {
        out.push(page);
        continue;
      }
      const part = partOf(result, page);
      const picture = pictureOf(part, page.filter);
      const look = await this.lookWriting(mode, options, page, result.found, picture, trace);
      const found = { ...result.found, photo: result.found.photo ?? page.found?.photo };
      const main = finishPage(picture, editOf(page), { found, fixes: page.fixes, rotate: false, writing: look }, trace);
      await this.io.pause();
      const mrz = result.found.mrz;
      // A data page warped from the library's quad is exactly 125 mm wide; else the MRZ pitch gives the scale.
      const pxPerMm = mrz ? (mrz.quad && mrz.format === "TD3" ? main.image.width / TD3_MM.width : mrz.pxPerMm * scale) : null;
      const dpi = pageDpi(mode, main.image.width, main.image.height, {
        bookPage: page.part !== null,
        paper: opts.paper,
        ...(pxPerMm ? { pxPerMm } : {}),
      });
      const shown = rotatePage(main.image, page.rotation);
      mp += (shown.width * shown.height) / 1e6;
      const uri = await timedAsync(trace, "encode", () => this.io.save(shown, `${page.id}-full`, 0.88));
      let blank: FullRender["blank"] = null;
      if (part.blank) {
        await this.io.pause();
        const b = finishPage(part.blank, editOf(page), { found, fixes: page.fixes, writing: look }, trace);
        blank = { uri: await this.io.save(b.image, `${page.id}-full-b`, 0.88), width: b.image.width, height: b.image.height };
        mp += (b.image.width * b.image.height) / 1e6;
      }
      out.push({ ...page, full: { uri, width: shown.width, height: shown.height, blank, dpi, key: fullKey(page, mode, options) } });
    }
    this.speedMsPerMp = updateSpeed(this.speedMsPerMp, Date.now() - t0, mp);
    return out;
  }
}
