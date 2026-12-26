/**
 * Documents people copy, with the size of one side. Card sizes follow ISO/IEC 7810 (ID-1, ID-3);
 * for papers without a published size (`sure: false`) the number is a start that the user can
 * measure and correct, and the shape of the picture decides the height.
 */
import type { CaptureMode } from "@freedomscan/schema";
import type { SizeMm } from "./copy-layout.ts";

export type CardKindId = "id_card" | "health" | "driver" | "vehicle" | "passport" | "residence" | "student" | "bank" | "household" | "marriage" | "property" | "business" | "sheet";

export interface CardKind extends SizeMm {
  id: CardKindId;
  /** Rounded corners, mm. */
  radius: number;
  /** Usually copied front and back. */
  sides: 1 | 2;
  sure: boolean;
  /** Opens: a picture of the other orientation shows two pages. */
  booklet?: boolean;
}

const ID1 = { w: 85.6, h: 53.98, radius: 3.18 };

/** Sizes as one side is read upright. */
const KINDS: readonly CardKind[] = [
  { id: "id_card", ...ID1, sides: 2, sure: true },
  { id: "health", ...ID1, sides: 1, sure: true },
  { id: "driver", ...ID1, sides: 2, sure: true },
  { id: "vehicle", ...ID1, sides: 2, sure: true },
  { id: "passport", w: 125, h: 88, radius: 0, sides: 1, sure: true, booklet: true },
  { id: "residence", ...ID1, sides: 2, sure: true },
  { id: "household", w: 210, h: 297, radius: 0, sides: 1, sure: false },
  { id: "marriage", w: 210, h: 297, radius: 0, sides: 1, sure: false },
  { id: "student", ...ID1, sides: 2, sure: true },
  { id: "property", w: 210, h: 297, radius: 0, sides: 1, sure: false },
  { id: "bank", ...ID1, sides: 1, sure: true },
  { id: "business", w: 90, h: 54, radius: 0, sides: 1, sure: false },
  { id: "sheet", w: 210, h: 297, radius: 0, sides: 1, sure: true },
];

/** The same documents in mainland China, where they are other formats. */
const MAINLAND: Partial<Record<CardKindId, Partial<CardKind>>> = {
  driver: { w: 88, h: 60, radius: 0, sure: false },
  vehicle: { w: 88, h: 60, radius: 0, sure: false },
  household: { w: 105, h: 143, sides: 2, sure: false, booklet: true },
  marriage: { w: 88, h: 125, sides: 1, sure: false, booklet: true },
  property: { w: 184, h: 260, sides: 1, sure: false, booklet: true },
  student: { w: 88, h: 125, radius: 0, sides: 1, sure: false, booklet: true },
};

export const cardKinds = (mainland: boolean): CardKind[] => KINDS.map((k) => (mainland ? { ...k, ...MAINLAND[k.id] } : k));

/** Papers about a person: their copies say what they are for, are private and go to the folder for IDs. */
export const isPersonal = (kind: CardKindId): boolean => kind !== "sheet" && kind !== "business";

/** Cards have two sides and a fixed shape, a passport its page, everything else is a sheet. */
export const modeOfKind = (kind: CardKindId, mainland: boolean): CaptureMode => (kind === "passport" ? "passport" : kind === "business" ? "business_card" : cardKind(kind, mainland).radius > 0 ? "id_card" : "document");

export function cardKind(id: string | null | undefined, mainland: boolean): CardKind {
  const all = cardKinds(mainland);
  return all.find((k) => k.id === id) ?? (all[0] as CardKind);
}

/**
 * Size of one side on paper, turned the way the picture is. Cards keep their format; other papers
 * take their proportions from the picture, inside the given size, so that nothing is squeezed.
 */
export function sideSize(kind: Pick<CardKind, "w" | "h" | "radius" | "booklet">, picture: { width: number; height: number }): SizeMm {
  const upright = kind.h > kind.w;
  let { w, h } = kind;
  if (picture.height > picture.width !== upright) {
    if (kind.booklet) [w, h] = upright ? [w * 2, h] : [w, h * 2];
    else [w, h] = [h, w];
  }
  if (kind.radius > 2) return { w, h };
  const a = picture.width / Math.max(1, picture.height);
  if (Math.abs(a / (w / h) - 1) < 0.03) return { w, h };
  return a >= w / h ? { w, h: w / a } : { w: h * a, h };
}

/**
 * Drawn by a tool, like the copies made here. It says "camera" as a scan does, but only a scan names
 * its mode, in the index and in its own file. Offered as a card it would be copied again, tiny.
 */
export const isDrawn = (d: { mode: string | null; meta: { source: { kind: string; mode?: string | undefined } } }): boolean => d.mode === null && d.meta.source.kind === "camera" && !d.meta.source.mode;

/** The kind a stored document most likely is; where its type says nothing, the shape of the first page does. */
export function kindOfType(type: string | null | undefined, picture?: { width: number; height: number }): CardKindId {
  switch (type) {
    case "id_card":
      return "id_card";
    case "passport":
      return "passport";
    case "drivers_license":
      return "driver";
    case "insurance_card":
      return "health";
    case "business_card":
      return "business";
    case null:
    case undefined:
    case "other": {
      if (!picture) return "id_card";
      // Cards are 1.586 long, A4 is 1.414.
      const long = Math.max(picture.width, picture.height) / Math.max(1, Math.min(picture.width, picture.height));
      return long > 1.5 && long < 1.7 ? "id_card" : "sheet";
    }
    default:
      return "sheet";
  }
}
