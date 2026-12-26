/** Exercises: where the questions of a page are, and cutting them out, with or without the handwriting. */
import { cleanExamPaper, detectDocument, toLuma, type Quad, type RgbaImage } from "@freedomscan/imaging";
import type { Box } from "@freedomscan/schema";
import { inkBlocks, inkOf, marksOf } from "../../../src/lib/study/ink-blocks.ts";
import { checkpoint, decodeBitmap, ctx2d, makeCanvas, pixelsOf, saveJpeg, type OutImage, type Task, type TaskContext } from "../runtime.ts";
import { findWriting } from "../writing.ts";

const LOOK_SIDE = 1000;
/** Long side of a page that is cleaned: enough for print at the size of an exercise book. */
const CLEAN_SIDE = 2400;
const CUT_SIDE = 2200;

const inside = (q: Quad, x: number, y: number): boolean => {
  for (let i = 0; i < 4; i++) {
    const a = q[i]!, b = q[(i + 1) % 4]!;
    if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
  }
  return true;
};

/** `width` × `height` as the picture is shown (EXIF applied); blocks as fractions of it, from top to bottom. */
async function blocks(p: { uri: string }): Promise<{ width: number; height: number; blocks: Box[] }> {
  const bmp = await decodeBitmap(p.uri);
  const { width, height } = bmp;
  const k = Math.min(1, LOOK_SIDE / Math.max(width, height));
  const img = pixelsOf(bmp, Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
  bmp.close();
  let marks = marksOf(inkOf(toLuma(img) as unknown as Uint8Array, img.width, img.height), img.width, img.height);
  // A sheet on a table: the grain of the wood is not writing.
  const page = detectDocument(img);
  if (page && page.confidence > 0.5) {
    const q = page.quad;
    const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
    const smaller = q.map((c) => ({ x: cx + (c.x - cx) * 0.985, y: cy + (c.y - cy) * 0.985 })) as unknown as Quad;
    marks = marks.filter((m) => inside(smaller, m.x + m.w / 2, m.y + m.h / 2));
  }
  return { width, height, blocks: inkBlocks(marks, img.width, img.height) };
}

/** `dpi`: as if the page was a sheet of A4, so that questions print at the size they had. */
export type CutImage = OutImage & { dpi: number };
export interface Cutting {
  id: string;
  original: CutImage;
  /** Without handwriting. */
  clean?: CutImage;
}
const A4 = { short: 8.27, long: 11.69 };

async function part(src: ImageBitmap | OffscreenCanvas, box: Box, name: string, quality: number, sheet: { width: number; height: number } = src): Promise<CutImage> {
  const x = box[0] * src.width, y = box[1] * src.height;
  const w = Math.max(1, (box[2] - box[0]) * src.width), h = Math.max(1, (box[3] - box[1]) * src.height);
  const k = Math.min(1, CUT_SIDE / Math.max(w, h));
  const c = makeCanvas(w * k, h * k);
  const g = ctx2d(c);
  g.imageSmoothingQuality = "high";
  g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return { ...(await saveJpeg(c, name, quality)), dpi: Math.round((sheet.width * k) / (sheet.width > sheet.height ? A4.long : A4.short)) };
}

function canvasOf(img: RgbaImage): OffscreenCanvas {
  const c = makeCanvas(img.width, img.height);
  ctx2d(c).putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  return c;
}

/** The strip of the page that is cleaned: all questions, with enough around them to tell print from pen. */
function strip(cuts: readonly { box: Box }[]): [number, number] {
  const top = Math.min(...cuts.map((c) => c.box[1])), bottom = Math.max(...cuts.map((c) => c.box[3]));
  const more = Math.max(0.04, (0.3 - (bottom - top)) / 2);
  return [Math.max(0, top - more), Math.min(1, bottom + more)];
}

/** Questions as pictures of their own. The page is cleaned once, whatever the number of cuttings. */
async function cut(p: { uri: string; cuts: { id: string; box: Box }[]; clean?: boolean; keepRed?: boolean }, ctx: TaskContext): Promise<Cutting[]> {
  const bmp = await decodeBitmap(p.uri);
  try {
    const out: Cutting[] = [];
    for (const c of p.cuts) out.push({ id: c.id, original: await part(bmp, c.box, "question", 0.9) });
    if (!p.clean) return out;
    ctx.progress(0.2);
    await checkpoint(ctx);
    const k = Math.min(1, CLEAN_SIDE / Math.max(bmp.width, bmp.height));
    const [y0, y1] = strip(p.cuts);
    const band = makeCanvas(bmp.width * k, bmp.height * (y1 - y0) * k);
    const g = ctx2d(band);
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, 0, bmp.height * y0, bmp.width, bmp.height * (y1 - y0), 0, 0, band.width, band.height);
    const pixels = g.getImageData(0, 0, band.width, band.height);
    band.width = 0;
    const segmentation = (await findWriting(pixels, { sheet: Math.max(bmp.width, bmp.height) * k })) ?? undefined;
    const cleaned = canvasOf(cleanExamPaper({ data: pixels.data, width: pixels.width, height: pixels.height }, { segmentation, keepRed: p.keepRed ?? false, base: false }).image);
    ctx.progress(0.85);
    await checkpoint(ctx);
    const inBand = (b: Box): Box => [b[0], (b[1] - y0) / (y1 - y0), b[2], (b[3] - y0) / (y1 - y0)];
    // The size of the print follows from the whole sheet, not from the strip.
    const sheet = { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) };
    for (const [i, c] of p.cuts.entries()) out[i]!.clean = await part(cleaned, inBand(c.box), "question-clean", 0.92, sheet);
    cleaned.width = 0;
    return out;
  } finally {
    bmp.close();
  }
}

export const studyTasks = {
  "study.blocks": blocks,
  "study.cut": cut,
} satisfies Record<string, Task<never, unknown>>;
