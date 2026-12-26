/**
 * What engine tasks see: files, images, progress. The same object works in the page and in its
 * workers; requests a worker cannot serve itself are relayed to the page (`relay`).
 */
import type { Rect, RgbaImage } from "@freedomscan/imaging";
import type { EngineError } from "../../src/native/engine/protocol.ts";

export type AskFn = (what: string, params: unknown, body?: ArrayBuffer) => Promise<unknown>;

export interface HostIo {
  readFile(uri: string): Promise<ArrayBuffer>;
  /** Write a file to the app's cache, or add to one (`append`); returns its uri. */
  writeFile(name: string, bytes: Blob | ArrayBuffer | Uint8Array, append?: boolean): Promise<string>;
  ask: AskFn;
}

export class EngineFailure extends Error {
  readonly code: string;
  constructor(code: string, message = code) {
    super(message);
    this.name = "EngineFailure";
    this.code = code;
  }
}

export function toEngineError(e: unknown): EngineError {
  if (e instanceof EngineFailure) return { message: e.message, code: e.code };
  const err = e as { message?: unknown; code?: unknown } | null;
  const message = typeof err?.message === "string" ? err.message : String(e);
  return typeof err?.code === "string" ? { message, code: err.code } : { message };
}

let host: HostIo | null = null;
export function setHost(io: HostIo): void {
  host = io;
}
export function hostIo(): HostIo {
  if (!host) throw new EngineFailure("no_host", "engine host is not connected");
  return host;
}

export interface TaskContext {
  readonly signal: AbortSignal;
  progress(fraction: number, note?: string): void;
}

export type Task<P = unknown, R = unknown> = (params: P, ctx: TaskContext) => Promise<R> | R;

/** Throw when the call was cancelled, and let messages in (cancellation, other calls). */
export async function checkpoint(ctx: TaskContext): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
  if (ctx.signal.aborted) throw new EngineFailure("cancelled");
}

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

export const readFile = (uri: string): Promise<ArrayBuffer> => hostIo().readFile(uri);
export const readBytes = async (uri: string): Promise<Uint8Array> => new Uint8Array(await readFile(uri));

let serial = 0;
/** Unique, readable name in the engine's cache folder. */
export function outName(stem: string, ext: string): string {
  return `${stem.replace(/[^\w-]+/g, "_").slice(0, 40)}-${Date.now().toString(36)}${(serial++).toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
}

export function writeOut(stem: string, ext: string, bytes: Blob | ArrayBuffer | Uint8Array): Promise<string> {
  return hostIo().writeFile(outName(stem, ext), bytes);
}

// ---------------------------------------------------------------------------------------------
// Images (canvas codecs)
// ---------------------------------------------------------------------------------------------

export type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
export type Ctx2d = OffscreenCanvasRenderingContext2D;

export function makeCanvas(width: number, height: number): OffscreenCanvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c as unknown as OffscreenCanvas;
}

/** Software-backed context: pixels are read back all the time. */
export function ctx2d(canvas: OffscreenCanvas): Ctx2d {
  const c = canvas.getContext("2d", { willReadFrequently: true }) as Ctx2d | null;
  if (!c) throw new EngineFailure("no_canvas", "2D canvas is not available");
  return c;
}

const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", heic: "image/heic", heif: "image/heif", avif: "image/avif" };

export function sniffMime(bytes: Uint8Array, uri = ""): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44) return "application/pdf";
  const ext = /\.([a-z0-9]+)(?:\?|$)/i.exec(uri)?.[1]?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

/** Decode an image file, upright (EXIF applied). Remember to `close()` it. */
export async function decodeBitmap(uri: string): Promise<ImageBitmap> {
  const buf = await readFile(uri);
  return bitmapOf(buf, uri);
}

export async function bitmapOf(buf: ArrayBuffer | Uint8Array, uri = ""): Promise<ImageBitmap> {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const blob = new Blob([bytes as BlobPart], { type: sniffMime(bytes, uri) });
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    try {
      return await createImageBitmap(blob);
    } catch {
      throw new EngineFailure("bad_image", "the picture could not be read");
    }
  }
}

export function imageDataOf(canvas: OffscreenCanvas): RgbaImage {
  const d = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
  return { width: d.width, height: d.height, data: d.data as Uint8ClampedArray<ArrayBuffer> } as RgbaImage;
}

/** Draw part of a bitmap scaled to `width` × `height` and read it back. */
export function pixelsOf(bmp: ImageBitmap | OffscreenCanvas, width: number, height: number, src?: Rect): RgbaImage {
  const c = makeCanvas(width, height);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  const s = src ?? { x: 0, y: 0, width: bmp.width, height: bmp.height };
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, s.x, s.y, s.width, s.height, 0, 0, c.width, c.height);
  return imageDataOf(c);
}

export async function loadPixels(uri: string, maxSide = Infinity): Promise<{ image: RgbaImage; width: number; height: number }> {
  const bmp = await decodeBitmap(uri);
  try {
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const image = pixelsOf(bmp, Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
    return { image, width: bmp.width, height: bmp.height };
  } finally {
    bmp.close();
  }
}

export function canvasOf(img: RgbaImage): OffscreenCanvas {
  const c = makeCanvas(img.width, img.height);
  const data = img.data as Uint8ClampedArray<ArrayBuffer>;
  ctx2d(c).putImageData(new ImageData(data, img.width, img.height), 0, 0);
  return c;
}

export async function encodeCanvas(canvas: OffscreenCanvas, type: "image/jpeg" | "image/png" | "image/webp" = "image/jpeg", quality = 0.88): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise<Blob>((resolve, reject) =>
    (canvas as unknown as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new EngineFailure("encode_failed"))), type, quality),
  );
}

export interface OutImage {
  uri: string;
  width: number;
  height: number;
}

export async function saveJpeg(img: RgbaImage | OffscreenCanvas, stem: string, quality = 0.88): Promise<OutImage> {
  const c = "data" in img ? canvasOf(img) : img;
  return { uri: await writeOut(stem, "jpg", await encodeCanvas(c, "image/jpeg", quality)), width: c.width, height: c.height };
}

export async function savePng(img: RgbaImage | OffscreenCanvas, stem: string): Promise<OutImage> {
  const c = "data" in img ? canvasOf(img) : img;
  return { uri: await writeOut(stem, "png", await encodeCanvas(c, "image/png")), width: c.width, height: c.height };
}

export async function jpegBytes(img: RgbaImage | OffscreenCanvas, quality = 0.88): Promise<Uint8Array> {
  const c = "data" in img ? canvasOf(img) : img;
  return new Uint8Array(await (await encodeCanvas(c, "image/jpeg", quality)).arrayBuffer());
}
