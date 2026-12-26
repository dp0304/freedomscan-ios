/**
 * True-size copies (證件複印件, §8.7): which pages become 1:1 copies on A4 / Letter, at which
 * physical size, and the watermark presets. Pure; the layout itself is
 * @freedomscan/imaging `layoutCopies` (src/native/copies.ts).
 */
import type { CopyWarningCode, DocumentSizeId } from "@freedomscan/imaging";
import type { CaptureMode } from "@freedomscan/schema";
import { copySizeForMrz } from "./pipeline/plan.ts";
import type { CaptureSession, SessionPage } from "./session.ts";

export interface CopyPlanItem {
  pageId: string;
  sizeId: DocumentSizeId;
}

/** Modes that offer a copies page. */
export function offersCopies(mode: CaptureMode): boolean {
  return mode === "id_card" || mode === "customs" || mode === "passport";
}

/**
 * ID card: the two sides (front above back), as ID-1 cards. Customs / passport: every page whose
 * MRZ was found, at its MRZ document size (TD3 data page 125 × 88, TD1 card, TD2).
 */
export function copyPlan(mode: CaptureMode, pages: SessionPage[]): CopyPlanItem[] {
  const ready = pages.filter((p) => p.status === "ready");
  if (mode === "id_card") return ready.slice(0, 2).map((p) => ({ pageId: p.id, sizeId: "id1" }));
  if (mode === "customs" || mode === "passport") {
    return ready.filter((p) => p.found?.mrz).map((p) => ({ pageId: p.id, sizeId: copySizeForMrz(p.found!.mrz!.format) }));
  }
  return [];
}

/** Copies page first (ID cards: the copy is what people print), or after the pages (customs). */
export function copiesFirst(mode: CaptureMode): boolean {
  return mode === "id_card";
}

/** What a sheet shows: it is drawn again when this changes. */
export function copySheetKey(session: Pick<CaptureSession, "mode" | "options" | "pages">, final: boolean): string {
  const plan = copyPlan(session.mode, session.pages);
  const pages = plan.map((it) => {
    const p = session.pages.find((x) => x.id === it.pageId);
    return `${it.pageId}:${it.sizeId}:${final ? (p?.full?.uri ?? "") : (p?.outputUri ?? "")}`;
  });
  const o = session.options.copies;
  return `${final ? "F" : "P"}|${o.enabled ? 1 : 0}|${o.paper}|${o.watermark.trim()}|${pages.join(",")}`;
}

/** Catalog key for a copies warning. */
export function copyWarningKey(code: CopyWarningCode | string): string {
  switch (code) {
    case "upscaled":
      return "m.copies.warn.upscaled";
    case "aspect":
      return "m.copies.warn.aspect";
    case "too_large":
      return "m.copies.warn.tooLarge";
    case "unverified_size":
      return "m.copies.warn.unverified";
    default:
      return "m.copies.warn.other";
  }
}

/** Watermark presets (catalog keys), most common first. */
export const WATERMARK_PRESETS = ["m.copies.wm.visa", "m.copies.wm.bank", "m.copies.wm.rental", "m.copies.wm.job", "m.copies.wm.school"] as const;
