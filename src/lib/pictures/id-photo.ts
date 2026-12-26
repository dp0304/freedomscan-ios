/**
 * ID photos: which part of a picture becomes the photo, so that the head has the size and the place
 * the authority asks for, and where its lines lie. The picture is moved by hand from there.
 */
import { listIdPhotoSpecs } from "@freedomscan/regions";
import type { Edition, IdPhotoSpec } from "@freedomscan/schema";
import type { HeadLines } from "./head.ts";

export type PhotoSpec = Pick<IdPhotoSpec, "widthMm" | "heightMm" | "pixels" | "dpi" | "headHeightMm" | "eyeLineFromBottomMm">;

/** The part of the picture that becomes the photo, in shares of its width and height; may reach over the edges. */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OfficialLines {
  /** Shares of the photo's height, from the top. Chin lines belong to the smallest and the largest head. */
  crown: number;
  chinMin: number;
  chinMax: number;
  eyes: { top: number; bottom: number } | null;
}

/** Rules that hold for most countries when an authority gives none: head 70–80 %, eyes in the upper half. */
const HEAD = { min: 0.66, max: 0.78 };

export function headRange(spec: PhotoSpec): { min: number; max: number } {
  const r = spec.headHeightMm;
  return r ? { min: r.min / spec.heightMm, max: r.max / spec.heightMm } : HEAD;
}

/** Where crown, chin and eyes should be. The head's place follows from the eye line, or leaves a usual gap above. */
export function officialLines(spec: PhotoSpec): OfficialLines {
  const head = headRange(spec);
  const middle = (head.min + head.max) / 2;
  const eye = spec.eyeLineFromBottomMm;
  const eyes = eye ? { top: 1 - eye.max / spec.heightMm, bottom: 1 - eye.min / spec.heightMm } : null;
  const crown = eyes ? Math.max(0.03, (eyes.top + eyes.bottom) / 2 - middle * 0.52) : Math.min(0.12, Math.max(0.04, (1 - middle) * 0.36));
  return { crown, chinMin: crown + head.min, chinMax: crown + head.max, eyes };
}

/** The frame that puts the head where it belongs. Without a head: the largest frame that fits, a little from the top. */
export function startFrame(picture: { width: number; height: number }, head: HeadLines | null, spec: PhotoSpec): Frame {
  const shape = spec.widthMm / spec.heightMm;
  const a = picture.width / picture.height;
  if (!head) {
    const h = Math.min(1, a / shape);
    const w = (h * shape) / a;
    return { x: (1 - w) / 2, y: (1 - h) * 0.2, w, h };
  }
  const lines = officialLines(spec);
  const range = headRange(spec);
  const h = (head.chin - head.crown) / ((range.min + range.max) / 2);
  const w = (h * shape) / a;
  return { x: head.x - w / 2, y: head.crown - lines.crown * h, w, h };
}

/** Size of the finished file in pixels: the given one, or the printed size at 300 dpi and more. */
export function photoPixels(spec: PhotoSpec): { width: number; height: number; dpi: number } {
  const dpi = spec.dpi ?? 300;
  if (spec.pixels) return { width: spec.pixels.width, height: spec.pixels.height, dpi: Math.round((spec.pixels.width / spec.widthMm) * 25.4) };
  return { width: Math.round((spec.widthMm / 25.4) * dpi), height: Math.round((spec.heightMm / 25.4) * dpi), dpi };
}

export type PhotoNoteId = "headSmall" | "headLarge" | "eyesLow" | "eyesHigh" | "offCentre" | "missing" | "coarse" | "noHead";

/** What an official would send back, from the frame alone. `head` moves with the picture. */
export function photoNotes(picture: { width: number; height: number }, head: HeadLines | null, frame: Frame, spec: PhotoSpec): PhotoNoteId[] {
  const out: PhotoNoteId[] = [];
  const px = photoPixels(spec);
  // Room beside or below the person that the picture does not have.
  if (frame.y + frame.h > 1.004 || frame.x < -0.004 || frame.x + frame.w > 1.004) out.push("missing");
  if (frame.h * picture.height < px.height * 0.72) out.push("coarse");
  if (!head) return ["noHead", ...out];
  const range = headRange(spec);
  const size = (head.chin - head.crown) / frame.h;
  if (size < range.min * 0.97) out.push("headSmall");
  if (size > range.max * 1.03) out.push("headLarge");
  const lines = officialLines(spec);
  if (lines.eyes) {
    const eyes = (head.eyes - frame.y) / frame.h;
    if (eyes < lines.eyes.top - 0.015) out.push("eyesHigh");
    if (eyes > lines.eyes.bottom + 0.015) out.push("eyesLow");
  }
  const x = (head.x - frame.x) / frame.w;
  if (Math.abs(x - 0.5) > 0.04) out.push("offCentre");
  return out;
}

/** How far the picture was moved on the card: shares of the card's width and height, and times larger. */
export interface Move {
  dx: number;
  dy: number;
  scale: number;
}
export const STILL: Move = { dx: 0, dy: 0, scale: 1 };

const turned = (x: number, y: number, degrees: number): [number, number] => {
  const a = (degrees * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

/** The frame after a move by hand. `tilt`: clockwise, around the middle; `shape`: width of the card by its height. */
export function movedFrame(from: Frame, m: Move, tilt: number, shape: number): Frame {
  const [x, y] = turned(m.dx * shape, m.dy, -tilt);
  const w = from.w / m.scale;
  const h = from.h / m.scale;
  return { x: from.x + from.w / 2 - (x / shape) * w - w / 2, y: from.y + from.h / 2 - y * h - h / 2, w, h };
}

/** The move that leads from one frame to the other. */
export function moveTo(from: Frame, to: Frame, tilt: number, shape: number): Move {
  const x = ((from.x + from.w / 2 - to.x - to.w / 2) / to.w) * shape;
  const y = (from.y + from.h / 2 - to.y - to.h / 2) / to.h;
  const [dx, dy] = turned(x, y, tilt);
  return { dx: dx / shape, dy, scale: from.w / to.w };
}

/** Sizes shops and forms call by name, without an authority behind them. */
const usual = (id: string, country: string, widthMm: number, heightMm: number, backgrounds: IdPhotoSpec["backgrounds"]): IdPhotoSpec => ({ id, country, purpose: "general", name: id, widthMm, heightMm, backgrounds, glassesAllowed: true, source: { url: null, checkedAt: null } });
const USUAL: readonly IdPhotoSpec[] = [
  usual("tw-1inch", "TW", 28, 35, ["white"]),
  usual("tw-2inch", "TW", 35, 45, ["white"]),
  usual("tw-2inch-half", "TW", 42, 47, ["white"]),
  usual("cn-1small", "CN", 22, 32, ["white", "blue", "red"]),
  usual("cn-1large", "CN", 33, 48, ["white", "blue", "red"]),
  usual("cn-2small", "CN", 35, 45, ["white", "blue", "red"]),
];

/** The device's country first, then the rest in the registry's order. */
export function idPhotoSpecs(o: { country?: string; edition?: Edition } = {}): IdPhotoSpec[] {
  const registry = listIdPhotoSpecs(o.edition ? { edition: o.edition } : undefined);
  // Named sizes stand with those of their country, the plain ones behind the official ones.
  const list = [...registry, ...USUAL.filter((u) => registry.some((s) => s.country === u.country) || u.country === "TW")];
  const country = o.country?.toUpperCase();
  const order = [...new Set([...(country ? [country] : []), ...list.map((s) => s.country)])];
  return order.flatMap((c) => list.filter((s) => s.country === c));
}

/** A size of one's own: for forms that give pixels, or for paper. */
export interface OwnSize {
  unit: "mm" | "px";
  width: number;
  height: number;
  /** Largest file in KB; 0: any. */
  maxKb: number;
}
export function ownSpec(o: OwnSize): IdPhotoSpec {
  const mm = o.unit === "mm";
  const dpi = 300;
  const toMm = (v: number) => Math.round((v / dpi) * 254) / 10;
  return {
    ...usual("own", "", mm ? o.width : toMm(o.width), mm ? o.height : toMm(o.height), ["white", "blue", "red"]),
    dpi,
    ...(mm ? {} : { pixels: { width: o.width, height: o.height } }),
    ...(o.maxKb > 0 ? { maxFileBytes: o.maxKb * 1024 } : {}),
  };
}
/** Reads what was remembered; null when it makes no sense. */
export function parseOwn(text: string): OwnSize | null {
  try {
    const v = JSON.parse(text) as OwnSize;
    const ok = (n: unknown, lo: number, hi: number) => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;
    const mm = v.unit === "mm";
    if (!mm && v.unit !== "px") return null;
    return ok(v.width, mm ? 10 : 50, mm ? 200 : 4000) && ok(v.height, mm ? 10 : 50, mm ? 200 : 4000) && ok(v.maxKb, 0, 20000) ? { unit: v.unit, width: v.width, height: v.height, maxKb: v.maxKb } : null;
  } catch {
    return null;
  }
}

/** Height of the head in the finished photo, in mm. */
export const headMm = (head: HeadLines, frame: Frame, spec: PhotoSpec): number => ((head.chin - head.crown) / frame.h) * spec.heightMm;

/** Words of a search in the names of the size and its country, in any order. */
export function matchesSearch(query: string, texts: readonly string[]): boolean {
  const all = texts.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/[\s,，、]+/)
    .filter(Boolean)
    .every((w) => all.includes(w));
}
