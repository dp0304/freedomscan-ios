/** Formulas: the ink frames snap to, and a formula that has been set as a picture of its own. */
import { toLuma } from "@freedomscan/imaging";
import type { Box } from "@freedomscan/schema";
import { formulaSquares, type Grey } from "../../../freedomscan/packages/ocr/src/formula/picture.ts";
import type { Rotation } from "../../../src/lib/pipeline/plan.ts";
import { inkOf, marksOf } from "../../../src/lib/study/ink-blocks.ts";
import { ctx2d, decodeBitmap, makeCanvas, pixelsOf, saveJpeg, savePng, type OutImage, type Task } from "../runtime.ts";

/** A dot of a small "i" is still two pixels here. */
const LOOK_SIDE = 1800;
/** More than that is a photo, not writing. */
const MOST = 9000;

const round = (v: number): number => Math.round(v * 1e4) / 1e4;

/** The connected pieces of ink of a page, as fractions of it. Frames and pictures (large) are left out. */
async function ink(p: { uri: string }): Promise<Box[]> {
  const bmp = await decodeBitmap(p.uri);
  const k = Math.min(1, LOOK_SIDE / Math.max(bmp.width, bmp.height));
  const img = pixelsOf(bmp, Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
  bmp.close();
  const { width: w, height: h } = img;
  const marks = marksOf(inkOf(toLuma(img) as unknown as Uint8Array, w, h), w, h).filter((m) => m.n >= 3 && m.h < h * 0.2 && m.w < w * 0.9);
  return marks.length > MOST ? [] : marks.map((m) => [round(m.x / w), round(m.y / h), round((m.x + m.w) / w), round((m.y + m.h) / h)]);
}

/** Formulas as readers like them: upright, a little paper around, and small print enlarged. */
const TALL = 220;
const LONGEST = 2000;
async function cut(p: { uri: string; boxes: Box[]; turn: Rotation }): Promise<OutImage[]> {
  const bmp = await decodeBitmap(p.uri);
  try {
    const out: OutImage[] = [];
    const aside = p.turn % 180 !== 0;
    for (const [x0, y0, x1, y1] of p.boxes) {
      const w = Math.max(1, (x1 - x0) * bmp.width), h = Math.max(1, (y1 - y0) * bmp.height);
      const [long, tall] = aside ? [h, w] : [w, h];
      const k = Math.min(LONGEST / Math.max(long, tall), Math.max(1, Math.min(3, TALL / tall)));
      const m = Math.round(Math.min(40, 0.18 * tall * k));
      const c = makeCanvas(long * k + 2 * m, tall * k + 2 * m);
      const g = ctx2d(c);
      g.imageSmoothingQuality = "high";
      g.translate(c.width / 2, c.height / 2);
      g.rotate((p.turn * Math.PI) / 180);
      g.drawImage(bmp, x0 * bmp.width, y0 * bmp.height, w, h, (-w * k) / 2, (-h * k) / 2, w * k, h * k);
      // The paper goes on behind the frame: around a photo of grey paper, white would look like a box.
      g.globalCompositeOperation = "destination-over";
      g.fillStyle = paperOf(g, m, c.width, c.height);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillRect(0, 0, c.width, c.height);
      out.push(await saveJpeg(c, "formula", 0.9));
      c.width = c.height = 0;
    }
    return out;
  } finally {
    bmp.close();
  }
}

/** The usual colour along the edge of what lies `m` px inside of the canvas. */
function paperOf(g: ReturnType<typeof ctx2d>, m: number, w: number, h: number): string {
  const [x0, y0, x1, y1] = [m + 1, m + 1, w - m - 2, h - m - 2];
  if (x1 - x0 < 4 || y1 - y0 < 4) return "#fff";
  const edge = [g.getImageData(x0, y0, x1 - x0, 1), g.getImageData(x0, y1, x1 - x0, 1), g.getImageData(x0, y0, 1, y1 - y0), g.getImageData(x1, y0, 1, y1 - y0)];
  const middle = [0, 1, 2].map((ch) => {
    const all = edge.flatMap(({ data }) => Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + ch]!)).sort((a, b) => a - b);
    return all[all.length >> 1]!;
  });
  return `rgb(${middle.join(",")})`;
}

/** One formula as the network on the phone looks at it, twice. Null: there is nothing on the paper. */
async function squares(p: { uri: string }): Promise<[string, string] | null> {
  const bmp = await decodeBitmap(p.uri);
  const img = pixelsOf(bmp, bmp.width, bmp.height);
  bmp.close();
  const made = formulaSquares(img);
  if (!made) return null;
  return [(await savePng(painted(made[0]), "formula")).uri, (await savePng(painted(made[1]), "formula")).uri];
}
function painted({ width, height, data }: Grey): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const out = new Uint8ClampedArray(data.length * 4).fill(255);
  for (let i = 0; i < data.length; i++) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = data[i]!;
  return { width, height, data: out };
}

/** A picture cut to what is on it, with a margin. `cut`: it goes on beyond the right edge; then it has to be set smaller. */
async function trim(p: { uri: string; margin: number }): Promise<(OutImage & { cut: boolean }) | null> {
  const bmp = await decodeBitmap(p.uri);
  const img = pixelsOf(bmp, bmp.width, bmp.height);
  bmp.close();
  const { data, width: w, height: h } = img;
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const v = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
      // What is left of the JPEG around the letters becomes paper.
      if (v > 238) data[i] = data[i + 1] = data[i + 2] = 255;
      if (v > 160) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0) return null;
  const m = Math.round(p.margin);
  const cw = x1 - x0 + 1 + 2 * m, ch = y1 - y0 + 1 + 2 * m;
  const out = new Uint8ClampedArray(cw * ch * 4).fill(255);
  for (let y = y0; y <= y1; y++) out.set(data.subarray((y * w + x0) * 4, (y * w + x1 + 1) * 4), ((y - y0 + m) * cw + m) * 4);
  return { ...(await savePng({ data: out, width: cw, height: ch }, "formula")), cut: x1 >= w - 2 };
}

export const formulaTasks = {
  "formula.ink": ink,
  "formula.cut": cut,
  "formula.squares": squares,
  "formula.trim": trim,
} satisfies Record<string, Task<never, unknown>>;
