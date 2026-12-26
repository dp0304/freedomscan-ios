/**
 * ID photos (證件照): the person without the background, the official crop, the finished file in the
 * wanted size, and what an official would complain about. The person's looks are never changed.
 */
import { checkIdPhoto, estimateForegroundMask, type FaceBox, type IdPhotoCheckId, type RgbaImage } from "@freedomscan/imaging";
import type { IdPhotoSpec } from "@freedomscan/schema";
import { headFromMask, type HeadLines } from "../../../src/lib/pictures/head.ts";
import type { Frame } from "../../../src/lib/pictures/id-photo.ts";
import { openPockets } from "../../../src/lib/pictures/pockets.ts";
import { canvasOf, checkpoint, ctx2d, encodeCanvas, loadPixels, makeCanvas, writeOut, type Task, type TaskContext } from "../runtime.ts";

type Rgb = [number, number, number];

export interface CutCall {
  uri: string;
  /** Long side of the result. */
  maxSide?: number;
  /** Outline from a better source (a model): a grey picture, person = white. */
  maskUri?: string;
}
export interface CutOut {
  /** The person on a clear ground. */
  uri: string;
  width: number;
  height: number;
  /** Size of the photo it comes from. */
  source: { width: number; height: number };
  head: HeadLines | null;
  /** 0–1: how even the old background is; below about 0.5 the edge needs a look. */
  even: number;
  /** Colour of the old background at the top. */
  wall: Rgb;
}

const faceOf = (head: HeadLines | null, w: number, h: number): FaceBox | undefined =>
  head
    ? { box: { x: (head.x - head.width / 2) * w, y: (head.crown + (head.chin - head.crown) * 0.2) * h, width: head.width * w, height: (head.chin - head.crown) * 0.8 * h }, crown: { x: head.x * w, y: head.crown * h }, chin: { x: head.x * w, y: head.chin * h }, confidence: head.sure }
    : undefined;

/** The outline of the person. A first look finds the head, a second one protects it: pale faces on white walls stay whole. */
async function outline(img: RgbaImage, maskUri?: string): Promise<{ mask: Uint8Array; head: HeadLines | null }> {
  if (maskUri) {
    const { image } = await loadPixels(maskUri, Math.max(img.width, img.height));
    const c = makeCanvas(img.width, img.height);
    const g = ctx2d(c);
    g.imageSmoothingQuality = "high";
    g.drawImage(canvasOf(image), 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const mask = new Uint8Array(img.width * img.height);
    for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4] as number;
    return { mask, head: headFromMask(mask, img.width, img.height) };
  }
  const first = estimateForegroundMask(img, undefined, { maxSide: 320 });
  const head = headFromMask(first, img.width, img.height);
  const face = faceOf(head, img.width, img.height);
  const mask = estimateForegroundMask(img, face, { maxSide: 512 });
  if (evenness(img, mask) > 0.6) openPockets(img.data as Uint8ClampedArray, img.width, img.height, mask, head);
  return { mask, head: headFromMask(mask, img.width, img.height) ?? head };
}

/** How much of the ground beside the head has one colour. */
function evenness(img: RgbaImage, mask: Uint8Array): number {
  const { width: w, height: h, data } = img;
  const values: number[] = [];
  const step = Math.max(1, Math.round(Math.max(w, h) / 160));
  for (let y = 0; y < h * 0.5; y += step) for (let x = 0; x < w; x += step) if ((mask[y * w + x] as number) < 8) {
    const p = (y * w + x) * 4;
    values.push(0.299 * (data[p] as number) + 0.587 * (data[p + 1] as number) + 0.114 * (data[p + 2] as number));
  }
  if (values.length < 40) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const dev = Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length);
  return Math.max(0, Math.min(1, 1 - dev / 45));
}

/**
 * Colours of the person without a trace of the old background: at soft edges (hair) a pixel is a
 * mixture of both, and the old wall would shine through as a pale seam on the new colour.
 */
function clearPerson(img: RgbaImage, mask: Uint8Array): RgbaImage {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data.length);
  // The old background near each place, from a coarse grid of what is surely background.
  const G = 24;
  const gw = Math.ceil(w / G);
  const gh = Math.ceil(h / G);
  const sum = new Float32Array(gw * gh * 4);
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) {
      const i = y * w + x;
      if ((mask[i] as number) > 6) continue;
      const k = (Math.floor(y / G) * gw + Math.floor(x / G)) * 4;
      for (let c = 0; c < 3; c++) sum[k + c] = (sum[k + c] as number) + (data[i * 4 + c] as number);
      sum[k + 3] = (sum[k + 3] as number) + 1;
    }
  // Cells without any background take the mean of their neighbours, ring by ring.
  for (let pass = 0; pass < Math.max(gw, gh); pass++) {
    let open = 0;
    const add: [number, number, number, number, number][] = [];
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++) {
        const k = (y * gw + x) * 4;
        if ((sum[k + 3] as number) > 0) continue;
        open++;
        const m = [0, 0, 0, 0];
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const q = (ny * gw + nx) * 4;
          const n = sum[q + 3] as number;
          if (n <= 0) continue;
          for (let c = 0; c < 3; c++) m[c] = (m[c] as number) + (sum[q + c] as number) / n;
          m[3] = (m[3] as number) + 1;
        }
        if ((m[3] as number) > 0) add.push([k, m[0] as number, m[1] as number, m[2] as number, m[3] as number]);
      }
    for (const [k, r, g, b, n] of add) {
      sum[k] = r;
      sum[k + 1] = g;
      sum[k + 2] = b;
      sum[k + 3] = n;
    }
    if (open === 0 || add.length === 0) break;
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      const m = mask[i] as number;
      if (m === 0) continue;
      out[p + 3] = m;
      if (m >= 250) {
        out[p] = data[p] as number;
        out[p + 1] = data[p + 1] as number;
        out[p + 2] = data[p + 2] as number;
        out[p + 3] = 255;
        continue;
      }
      const a = m / 255;
      const k = (Math.min(gh - 1, Math.floor(y / G)) * gw + Math.min(gw - 1, Math.floor(x / G))) * 4;
      const n = sum[k + 3] as number;
      for (let c = 0; c < 3; c++) out[p + c] = n > 0 ? ((data[p + c] as number) - (1 - a) * ((sum[k + c] as number) / n)) / a : (data[p + c] as number);
    }
  return { width: w, height: h, data: out };
}

async function cut(p: CutCall, ctx: TaskContext): Promise<CutOut> {
  const { image, width, height } = await loadPixels(p.uri, p.maxSide ?? 1500);
  await checkpoint(ctx);
  const { mask, head } = await outline(image, p.maskUri);
  await checkpoint(ctx);
  const person = canvasOf(clearPerson(image, mask));
  const blob = await encodeCanvas(person, "image/webp", 0.92);
  return {
    uri: await writeOut("person", blob.type === "image/webp" ? "webp" : "png", blob),
    width: person.width,
    height: person.height,
    source: { width, height },
    head,
    even: evenness(image, mask),
    wall: edgeColour(image),
  };
}

export interface IdPhotoCall {
  uri: string;
  maskUri?: string;
  /** Null keeps the photo's own background. */
  background: Rgb | null;
  /** Part of the photo that becomes the picture, in shares; may reach over the edges. */
  frame: Frame;
  /** Clockwise, around the middle of the frame. */
  tilt?: number;
  width: number;
  height: number;
  /** Written into the file: the size it prints at. */
  dpi: number;
  minBytes?: number;
  maxBytes?: number;
  /** For the checks. */
  spec?: IdPhotoSpec;
  head?: HeadLines | null;
}
export interface IdPhotoFile {
  uri: string;
  width: number;
  height: number;
  bytes: number;
  /** The file could not be made as small as the office wants. */
  tooLarge: boolean;
  notes: { id: IdPhotoCheckId; status: "pass" | "warn" | "unknown" }[];
}

type Bytes = Uint8Array<ArrayBuffer>;

/** Resolution in the JPEG's header, so that print shops and office programs know its size. */
export function withDpi(jpeg: Bytes, dpi: number): Bytes {
  // SOI, then APP0 "JFIF".
  if (jpeg[2] !== 0xff || jpeg[3] !== 0xe0 || jpeg[6] !== 0x4a || jpeg[7] !== 0x46) return jpeg;
  const out = jpeg.slice();
  out[13] = 1;
  out[14] = dpi >> 8;
  out[15] = dpi & 255;
  out[16] = dpi >> 8;
  out[17] = dpi & 255;
  return out;
}

async function sized(canvas: OffscreenCanvas, min: number, max: number): Promise<{ bytes: Bytes; tooLarge: boolean }> {
  const at = async (q: number) => new Uint8Array(await (await encodeCanvas(canvas, "image/jpeg", q)).arrayBuffer());
  let best = await at(0.95);
  if (best.length > max) {
    let [lo, hi] = [0.3, 0.95];
    best = await at(lo);
    if (best.length > max) return { bytes: best, tooLarge: true };
    for (let i = 0; i < 6; i++) {
      const q = (lo + hi) / 2;
      const b = await at(q);
      if (b.length <= max) {
        best = b;
        lo = q;
      } else hi = q;
    }
  }
  if (best.length < min) best = pad(await at(1), min);
  return { bytes: best, tooLarge: false };
}

/** Some forms refuse small files: a comment in the JPEG makes up for what is missing. */
export function pad(jpeg: Bytes, min: number): Bytes {
  let missing = min - jpeg.length + 1;
  if (missing <= 0) return jpeg;
  const parts: Uint8Array[] = [];
  while (missing > 0) {
    const n = Math.min(65533, Math.max(3, missing - 2));
    const seg = new Uint8Array(n + 2);
    seg.set([0xff, 0xfe, n >> 8, n & 255]);
    seg.fill(0x20, 4);
    parts.push(seg);
    missing -= n + 2;
  }
  // Behind the JFIF header, which has to come first.
  const head = jpeg[2] === 0xff && jpeg[3] === 0xe0 ? 4 + (((jpeg[4] as number) << 8) | (jpeg[5] as number)) : 2;
  const total = parts.reduce((a, s) => a + s.length, jpeg.length);
  const out = new Uint8Array(total);
  out.set(jpeg.subarray(0, head));
  let o = head;
  for (const s of parts) {
    out.set(s, o);
    o += s.length;
  }
  out.set(jpeg.subarray(head), o);
  return out;
}

async function make(p: IdPhotoCall, ctx: TaskContext): Promise<IdPhotoFile> {
  // Twice the size of the result is enough; more only takes time.
  const full = await loadPixels(p.uri, Math.max(1200, Math.min(4096, (Math.max(p.width / p.frame.w, p.height / p.frame.h) * 1.6) | 0)));
  await checkpoint(ctx);
  const img = full.image;
  const cutOut = p.background ? await outline(img, p.maskUri) : null;
  await checkpoint(ctx);
  const src = canvasOf(cutOut ? clearPerson(img, cutOut.mask) : img);
  const out = makeCanvas(p.width, p.height);
  const g = ctx2d(out);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  const [r, gr, b] = p.background ?? edgeColour(img);
  g.fillStyle = `rgb(${r},${gr},${b})`;
  g.fillRect(0, 0, out.width, out.height);
  const k = out.width / (p.frame.w * src.width);
  const draw = (to: typeof g, source: CanvasImageSource) => {
    to.save();
    to.translate(out.width / 2, out.height / 2);
    to.rotate(((p.tilt ?? 0) * Math.PI) / 180);
    to.scale(k, k);
    to.translate(-(p.frame.x + p.frame.w / 2) * src.width, -(p.frame.y + p.frame.h / 2) * src.height);
    to.drawImage(source, 0, 0);
    to.restore();
  };
  draw(g, src);
  let notes: IdPhotoFile["notes"] = [];
  if (p.spec && p.head) {
    const at = (v: number, o: number, s: number, size: number) => ((v - o) / s) * size;
    const h = p.head;
    const face = faceOf(
      { crown: at(h.crown, p.frame.y, p.frame.h, 1), chin: at(h.chin, p.frame.y, p.frame.h, 1), eyes: at(h.eyes, p.frame.y, p.frame.h, 1), x: at(h.x, p.frame.x, p.frame.w, 1), width: h.width / p.frame.w, sure: h.sure },
      out.width,
      out.height,
    ) as FaceBox;
    const d = g.getImageData(0, 0, out.width, out.height);
    notes = checkIdPhoto({ width: d.width, height: d.height, data: d.data } as RgbaImage, face, null, p.spec, { sourceScale: k * (src.width / full.width), dpi: p.dpi }).map(({ id, status }) => ({ id, status }));
  }
  await checkpoint(ctx);
  const { bytes, tooLarge } = await sized(out, p.minBytes ?? 0, p.maxBytes ?? Infinity);
  const file = withDpi(bytes, Math.round(p.dpi));
  return { uri: await writeOut("idphoto", "jpg", file), width: out.width, height: out.height, bytes: file.length, tooLarge, notes };
}

/** What stands at the photo's upper corners: fills what the frame shows beyond its edges. */
function edgeColour(img: RgbaImage): Rgb {
  const { width: w, height: h, data } = img;
  const v: Rgb = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < h * 0.1; y += 3) for (let x = 0; x < w; x += 3) if (x < w * 0.12 || x > w * 0.88) {
    const p = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) v[c] = (v[c] as number) + (data[p + c] as number);
    n++;
  }
  return v.map((x) => Math.round(x / Math.max(1, n))) as Rgb;
}

export const idPhotoTasks = { "idphoto.cut": cut, "idphoto.make": make } satisfies Record<string, Task<never, unknown>>;
