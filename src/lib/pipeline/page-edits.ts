/**
 * What both the screens and the engine know about the pages of a scan, without touching a pixel: the edits a page
 * can have, what its stored pictures depend on, and which pages belong to one photo. Nothing here may import the
 * imaging library as a whole: the app's own script would carry all of it.
 */
import { estimateQuadSize } from "@freedomscan/imaging/warp";
import type { CaptureMode } from "@freedomscan/schema";
import { modeSpec } from "../camera.ts";
import { isFullFrame, quadBounds } from "../image-ops.ts";
import type { SessionOptions, SessionPage } from "../session.ts";
import type { ModeOptions, PageEdit, SheetWish } from "./chain.ts";
import { canBend, flattenWish, type Rotation } from "./plan.ts";

export interface AdjustValues {
  brightness: number;
  contrast: number;
  sharpness: number;
}

export const NO_ADJUST: AdjustValues = { brightness: 0, contrast: 0, sharpness: 0 };

export function isNeutralAdjust(a: AdjustValues | null | undefined): boolean {
  return !a || (Math.abs(a.brightness) < 0.005 && Math.abs(a.contrast) < 0.005 && a.sharpness < 0.005);
}

export function nextRotation(r: Rotation): Rotation {
  return ((r + 90) % 360) as Rotation;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function modeOptionsOf(page: SessionPage, options: SessionOptions): ModeOptions {
  return { bookSplit: options.bookSplit, handwriting: options.handwriting, strokes: page.strokes, customsKind: page.customsKind, more: options.examMore };
}

/** What is to be put right on the paper itself, before the mode's step. */
export const sheetWish = (mode: CaptureMode, page: SessionPage): SheetWish => ({ clean: page.autoFix && canBend(mode), flatten: flattenWish(mode, page), corners: page.autoFix && modeSpec(mode).guide === "card" });

/** The one-tap fix changes light and colours: the original look goes without it. */
export const isFixed = (page: Pick<SessionPage, "filter" | "autoFix" | "forReading">): boolean => page.autoFix && (page.filter !== "original" || page.forReading === true);

export function editOf(page: SessionPage): PageEdit {
  return { filter: page.filter, rotation: page.rotation, autoFix: isFixed(page), adjust: page.adjust };
}

/** Width / height of the flat page from its corners (estimated once, on the analysis image). */
export function pageAspect(quad: SessionPage["quad"], width: number, height: number): number {
  if (isFullFrame(quad, width, height)) return width / height;
  try {
    const est = estimateQuadSize(quad, width, height);
    if (est.aspect > 0 && Number.isFinite(est.aspect)) return est.aspect;
  } catch {
    // fall back to the bounding box
  }
  const b = quadBounds(quad);
  return b.width / Math.max(1, b.height);
}

export const quadKey = (page: SessionPage): string => page.quad.map((p) => `${r1(p.x)},${r1(p.y)}`).join(";");

export const sheetKey = (page: SessionPage, mode: CaptureMode): string => {
  const sheet = sheetWish(mode, page);
  return `${sheet.clean || sheet.corners ? 1 : 0}${sheet.flatten}`;
};

export function modeKey(page: SessionPage, mode: CaptureMode, options: SessionOptions): string {
  const q = quadKey(page);
  const o = modeOptionsOf(page, options);
  const extra =
    mode === "book"
      ? `s${o.bookSplit ? 1 : 0}`
      : mode === "exam_paper"
        ? `h${o.handwriting}${o.more ? "+more" : ""}`
        : mode === "customs" || mode === "passport"
          ? `k${o.customsKind}`
          : "";
  return `${mode}|${q}|${page.aspect.toFixed(4)}|${extra}|${sheetKey(page, mode)}`;
}

/** Whether the exam step will take writing off. */
export const takesOff = (mode: CaptureMode, options: SessionOptions): boolean => mode === "exam_paper" && options.handwriting !== "keep";

/** What the network's opinion about a page belongs to: the paper as it lies flat, whatever is then done with it. */
export function writingKey(page: SessionPage, mode: CaptureMode, options: SessionOptions): string {
  if (mode !== "exam_paper") return `${page.captureId}|${modeKey(page, mode, options)}|${page.part ?? ""}`;
  return `${page.captureId}|${quadKey(page)}|${page.aspect.toFixed(4)}|${sheetKey(page, mode)}`;
}

/** Everything the full render depends on: a different key means `full` is stale. */
export function fullKey(page: SessionPage, mode: CaptureMode, options: SessionOptions): string {
  return `${modeKey(page, mode, options)}|${page.part ?? ""}|${JSON.stringify(editOf(page))}|${JSON.stringify(page.fixes)}|${JSON.stringify(page.strokes)}`;
}

export function isFullCurrent(page: SessionPage, mode: CaptureMode, options: SessionOptions): boolean {
  return page.full !== null && page.full.key === fullKey(page, mode, options);
}

/** Group pages by capture, in order of first appearance. */
export function byCapture(pages: SessionPage[]): SessionPage[][] {
  const groups = new Map<string, SessionPage[]>();
  for (const p of pages) {
    const g = groups.get(p.captureId);
    if (g) g.push(p);
    else groups.set(p.captureId, [p]);
  }
  return [...groups.values()];
}
