/**
 * The true-size copies page(s) of a capture (ID card front and back, passport data page). Drawn in
 * the engine: a quick preview while reviewing, 300 dpi when saving.
 */
import { DOCUMENT_SIZES_MM } from "@freedomscan/imaging/sizes";
import { copyPlan, copySheetKey } from "../lib/copies.ts";
import type { CaptureSession, CopySheet } from "../lib/session.ts";
import { engine } from "./engine/index.ts";

const COPY_DPI_PREVIEW = 120;
const COPY_DPI_FINAL = 300;
export const PAPER_MM = { a4: { w: 210, h: 297 }, a5: { w: 148, h: 210 }, letter: { w: 215.9, h: 279.4 } } as const;
/** Below this the copy looks soft next to the card. */
const SOFT_DPI = 150;

/**
 * The session's copies page, or null when the mode has none, copies are off or no page qualifies
 * (e.g. no MRZ found). `final` uses the full-resolution pages (call after `renderSessionFull`).
 */
export async function buildCopySheet(session: CaptureSession, final: boolean): Promise<CopySheet | null> {
  const o = session.options.copies;
  if (!o.enabled) return null;
  const items = copyPlan(session.mode, session.pages).flatMap((it) => {
    const page = session.pages.find((p) => p.id === it.pageId);
    const from = final && page?.full ? page.full : page?.outputUri ? { uri: page.outputUri, width: page.outputWidth, height: page.outputHeight } : null;
    if (!from) return [];
    const size = DOCUMENT_SIZES_MM[it.sizeId];
    // The size of the document, turned the way the picture is.
    const turned = from.height > from.width !== size.heightMm > size.widthMm;
    const [w, h] = turned ? [size.heightMm, size.widthMm] : [size.widthMm, size.heightMm];
    const card = Math.abs(size.widthMm - 85.6) < 0.5;
    return [{ side: { uri: from.uri, w, h, ...(card ? { radius: 3.18 } : {}) }, off: Math.abs(from.width / from.height / (w / h) - 1), sure: size.verified }];
  });
  if (items.length === 0) return null;
  const mark = o.watermark.trim();
  const made = await engine.call(
    "copies.pages",
    { sides: items.map((i) => i.side), paper: PAPER_MM[o.paper === "Letter" ? "letter" : "a4"], sort: session.mode === "id_card", dpi: final ? COPY_DPI_FINAL : COPY_DPI_PREVIEW, ...(mark ? { mark: { text: mark } } : {}) },
    final ? { lane: "bg" } : {},
  );
  const warnings = items.flatMap((it, item) => [
    ...(it.off > 0.08 ? [{ item, code: "aspect" }] : []),
    ...((made.density[item] ?? 999) < SOFT_DPI ? [{ item, code: "upscaled" }] : []),
    ...(made.scale < 0.99 ? [{ item, code: "too_large" }] : []),
    ...(it.sure ? [] : [{ item, code: "unverified_size" }]),
  ]);
  return { pages: made.pages.map((p) => ({ uri: p.uri, width: p.width, height: p.height, thumbUri: p.thumbUri ?? null })), dpi: made.dpi, key: copySheetKey(session, final), warnings, final };
}
