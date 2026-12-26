/** Photos for the picture tools: a part of one cut out and turned, stamped, and what its file says about itself. */
import { sha256Hex } from "@freedomscan/core";
import { detectDocument, inpaint, photoHd, type PhotoHdStep, type Quad, type RgbaImage, warpPerspective } from "@freedomscan/imaging";
import { cameraStamp, type StampOptions } from "@freedomscan/studio/compose";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import { readExif, type PhotoFacts } from "../../../src/lib/pictures/exif.ts";
import { bringBack, fillThin, findScratches, isFaded, measureFade, scaledMask, strokeMask } from "../../../src/lib/pictures/photo-repair.ts";
import type { NormStroke, Rotation } from "../../../src/lib/pipeline/plan.ts";
import { onWhite, saveWithThumb, shrunk } from "../pictures.ts";
import { canvasOf, checkpoint, ctx2d, decodeBitmap, loadPixels, makeCanvas, pixelsOf, readBytes, saveJpeg, type Task, type TaskContext } from "../runtime.ts";

export interface CutPhotoCall {
  uri: string;
  /** Corners in pixels of the upright picture; left out: all of it. */
  quad?: Quad;
  /** Clockwise, after cutting. */
  turn?: Rotation;
  maxSide?: number;
  quality?: number;
}

/** Straight edges are cut without a new grid: every pixel stays as it was taken. */
const straight = (q: Quad): boolean => Math.max(Math.abs(q[0].x - q[3].x), Math.abs(q[1].x - q[2].x), Math.abs(q[0].y - q[1].y), Math.abs(q[2].y - q[3].y)) < 1.5;

async function cut(p: CutPhotoCall, ctx: TaskContext): Promise<EnginePicture> {
  const bmp = await decodeBitmap(p.uri);
  await checkpoint(ctx);
  let c: OffscreenCanvas;
  if (!p.quad) c = onWhite(bmp);
  else if (straight(p.quad)) {
    const [x0, y0] = [Math.max(0, Math.round(p.quad[0].x)), Math.max(0, Math.round(p.quad[0].y))];
    const [w, h] = [Math.max(1, Math.min(bmp.width, Math.round(p.quad[2].x) + 1) - x0), Math.max(1, Math.min(bmp.height, Math.round(p.quad[2].y) + 1) - y0)];
    c = makeCanvas(w, h);
    const g = ctx2d(c);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, x0, y0, w, h, 0, 0, w, h);
  } else c = canvasOf(warpPerspective(pixelsOf(bmp, bmp.width, bmp.height), p.quad));
  bmp.close();
  await checkpoint(ctx);
  if (p.maxSide) c = shrunk(c, p.maxSide) ?? c;
  if (p.turn) {
    const aside = p.turn % 180 !== 0;
    const t = makeCanvas(aside ? c.height : c.width, aside ? c.width : c.height);
    const g = ctx2d(t);
    g.translate(t.width / 2, t.height / 2);
    g.rotate((p.turn * Math.PI) / 180);
    g.drawImage(c, -c.width / 2, -c.height / 2);
    c = t;
  }
  return saveWithThumb(c, "cut", p.quality ?? 0.93);
}

/** The edges of a print that was photographed, in pixels of the upright picture; null when the picture is no photo of a print. */
async function edges(p: { uri: string }): Promise<{ quad: Quad } | null> {
  const { image, width } = await loadPixels(p.uri, 1000);
  const found = detectDocument(image);
  if (!found || found.confidence < 0.6) return null;
  const q = found.quad;
  const area = Math.abs(q.reduce((a, c, i) => a + c.x * (q[(i + 1) % 4] as { y: number }).y - (q[(i + 1) % 4] as { x: number }).x * c.y, 0)) / 2 / (image.width * image.height);
  // Less is a picture on a wall, more has nothing around it worth cutting.
  if (area < 0.2 || area > 0.96) return null;
  const k = width / image.width;
  return { quad: q.map((c) => ({ x: c.x * k, y: c.y * k })) as unknown as Quad };
}

export interface FactsCall {
  uri: string;
  /** Also the SHA-256 of the file as it is, byte for byte. */
  hash?: boolean;
}
export interface FileFacts {
  bytes: number;
  sha256: string | null;
  exif: PhotoFacts | null;
}
async function facts(p: FactsCall): Promise<FileFacts> {
  const bytes = await readBytes(p.uri);
  return { bytes: bytes.length, sha256: p.hash ? sha256Hex(bytes) : null, exif: readExif(bytes.subarray(0, 262_144)) };
}

export interface StampPhotoCall {
  uri: string;
  options: StampOptions;
  /** Said in small print at the upper right: that the time was filled in by hand. */
  remark?: string;
  maxSide?: number;
  quality?: number;
}
async function stamp(p: StampPhotoCall, ctx: TaskContext): Promise<EnginePicture> {
  let photo: ImageBitmap | OffscreenCanvas = await decodeBitmap(p.uri);
  if (p.maxSide) photo = shrunk(photo, p.maxSide) ?? photo;
  await checkpoint(ctx);
  const c = cameraStamp(photo, p.options) as OffscreenCanvas;
  if (p.remark) {
    const g = ctx2d(c);
    const size = Math.max(11, Math.round(Math.min(c.width, c.height) * 0.022));
    g.font = `500 ${size}px "Noto Sans TC", "Noto Sans SC", system-ui, sans-serif`;
    g.textAlign = "right";
    g.textBaseline = "middle";
    // On its own ground: it has to be readable on a white wall too.
    const wide = g.measureText(p.remark).width + size * 1.4;
    g.fillStyle = "rgba(15,23,42,0.62)";
    g.beginPath();
    g.roundRect(c.width - size * 0.8 - wide, size * 0.8, wide, size * 1.9, size * 0.95);
    g.fill();
    g.fillStyle = "rgba(255,255,255,0.96)";
    g.fillText(p.remark, c.width - size * 1.5, size * 1.78);
  }
  if ("close" in photo) photo.close();
  await checkpoint(ctx);
  return saveWithThumb(c, "stamp", p.quality ?? 0.93);
}

export interface HdCall {
  uri: string;
  /** Twice as wide and high; left out: when the photo is small. */
  double?: boolean;
  /** 0…2, 1 = what was measured. 0 leaves grain, blocks and edges alone. */
  strength: number;
  /** Colours of a faded print; "auto": when they are faded. */
  colors: boolean | "auto";
  /** "auto": looked for on faded prints only. */
  scratches: boolean | "auto";
  /** Spots painted over by hand; they are filled from what is around them. */
  strokes?: NormStroke[];
  /** Work on a copy of this size: previews. */
  maxSide?: number;
  quality?: number;
}
export interface HdPhoto extends EnginePicture {
  /** The photo as it was, in the same shape, for comparing. */
  before: string;
  /** What was done to it. */
  steps: (PhotoHdStep | "colors" | "scratches")[];
  faded: boolean;
  /** Scratches and specks found, when they were looked for. */
  damage: number;
  doubled: boolean;
}

/** Photos beyond this are sharp enough in size, and doubled they would not fit into memory. */
const DOUBLES_TO = 3_600_000;
const LOOKS_AT = 1200;

async function hd(p: HdCall, ctx: TaskContext): Promise<HdPhoto> {
  const loaded = await loadPixels(p.uri, p.maxSide ?? 4096);
  await checkpoint(ctx);
  let image: RgbaImage = loaded.image;
  const before = await saveJpeg(image, "hd-before", 0.88);
  const steps: HdPhoto["steps"] = [];
  let fade = measureFade(image as never);
  const faded = isFaded(fade);
  let damage = 0;
  // Damage first: sharpening would make it stand out, and stretched colours too.
  if (p.scratches === true || (p.scratches === "auto" && faded)) {
    const small = Math.max(image.width, image.height) > LOOKS_AT ? (await loadPixels(before.uri, LOOKS_AT)).image : image;
    const found = findScratches(small as never);
    damage = found.lines + found.dots;
    if (damage > 0) {
      image = fillThin(image as never, scaledMask(found.mask, small.width, small.height, image.width, image.height)) as RgbaImage;
      steps.push("scratches");
    }
    await checkpoint(ctx);
  }
  if (p.strokes?.length) {
    // One after the other: a hole in each corner would otherwise be one huge region to search.
    for (const s of p.strokes) {
      image = inpaint(image, strokeMask([s], image.width, image.height), { mode: "photo" });
      await checkpoint(ctx);
    }
    if (!steps.includes("scratches")) steps.push("scratches");
  }
  if (steps.length > 0) fade = measureFade(image as never);
  if (p.colors === true || (p.colors === "auto" && faded)) {
    image = bringBack(image as never, fade, faded ? 1 : 0.7) as RgbaImage;
    steps.push("colors");
    await checkpoint(ctx);
  }
  const mayDouble = image.width * image.height <= DOUBLES_TO;
  const doubled = mayDouble && (p.double ?? image.width * image.height <= 2_500_000);
  if (p.strength > 0 || doubled) {
    const r = photoHd(image, { scale: doubled ? 2 : 1, denoise: p.strength, sharpen: p.strength });
    image = r.image;
    steps.push(...r.steps);
    await checkpoint(ctx);
  }
  const saved = await saveWithThumb(canvasOf(image), "hd", p.quality ?? 0.93);
  return { ...saved, before: before.uri, steps, faded, damage, doubled };
}

export const photoTasks = {
  "photo.hd": hd,
  "photo.cut": cut,
  "photo.edges": edges,
  "photo.facts": facts,
  "photo.stamp": stamp,
} satisfies Record<string, Task<never, unknown>>;
