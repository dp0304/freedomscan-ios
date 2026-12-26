/**
 * Where the page is in a photo, and whether the photo is good enough (§8.3 "image"). Runs on a
 * reduced copy; the page itself is made in chain.ts.
 */
import {
  assessQuality,
  detectDocument,
  resize,
  type DocumentKind,
  type QualityReport,
  type Quad,
  type QuadDetection,
  type RgbaImage,
} from "@freedomscan/imaging";
import type { CaptureMode } from "@freedomscan/schema";
import { modeSpec } from "../camera.ts";
import { clampQuad, fitWithin, fullFrameQuad, isConvexQuad } from "../image-ops.ts";
import { withFallback } from "../safe.ts";

/** Long side of list thumbnails (§12.6 list rows 40×52, grid cards). */
export const THUMB_MAX_SIDE = 320;

export interface PageAnalysis {
  /** Corners in source pixel coordinates (full frame when nothing was detected). */
  quad: Quad;
  detected: boolean;
  /** 0..1 detection confidence (0 when not detected). */
  confidence: number;
  /** Nothing found, or an outline the library doesn't trust: the corner editor opens. */
  uncertain: boolean;
  quality: QualityReport | null;
}

/** What the detector should look for in each mode (an aspect prior for cards and passports). */
export function expectFor(mode: CaptureMode): DocumentKind {
  switch (mode) {
    case "id_card":
    case "business_card":
    case "insurance_card":
      return "card";
    case "passport":
    case "customs":
      return "passport";
    case "book":
      return "spread";
    default:
      return "page";
  }
}

/** Whether the corners need the user's eye: nothing found, or an outline the library isn't sure of (in every mode: it knows receipts that run out of the picture). */
export function cornersUncertain(det: Pick<QuadDetection, "reliable"> | null): boolean {
  return !det || det.reliable === false;
}

export function analyzePage(img: RgbaImage, mode: CaptureMode): PageAnalysis {
  const spec = modeSpec(mode);
  if (spec.guide === "portrait") {
    // ID photos are portraits, not paper: no corner detection.
    const quality = withFallback("imaging.assessQuality", () => assessQuality(img, null), () => null);
    return { quad: fullFrameQuad(img.width, img.height), detected: false, confidence: 0, uncertain: false, quality };
  }
  const detection = withFallback("imaging.detectDocument", () => detectDocument(img, { expect: expectFor(mode), whole: true }), () => null);
  const valid = detection && isConvexQuad(detection.quad) ? detection : null;
  const quad = valid ? clampQuad(valid.quad, img.width, img.height) : fullFrameQuad(img.width, img.height);
  const quality = withFallback("imaging.assessQuality", () => assessQuality(img, valid?.quad ?? null), () => null);
  return { quad, detected: Boolean(valid), confidence: valid?.confidence ?? 0, uncertain: cornersUncertain(valid), quality };
}

export function downscale(img: RgbaImage, maxSide: number): RgbaImage {
  if (Math.max(img.width, img.height) <= maxSide) return img;
  const size = fitWithin(img.width, img.height, maxSide);
  return resize(img, size.width, size.height);
}

export function makeThumbnail(img: RgbaImage): RgbaImage {
  return downscale(img, THUMB_MAX_SIDE);
}
