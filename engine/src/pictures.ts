/** Finished pictures with their small version. */
import type { EnginePicture } from "../../src/lib/library/doc-engine.ts";
import { ctx2d, makeCanvas, saveJpeg } from "./runtime.ts";

/** Long side of a thumbnail (`PageState.thumb`). */
export const THUMB_SIDE = 480;

type Source = (ImageBitmap | OffscreenCanvas) & { width: number; height: number };

/**
 * A smaller copy, or null when it fits already. Halved step by step: one big step skips pixels in
 * some browsers and thin strokes break.
 */
export function shrunk(src: Source, maxSide: number): OffscreenCanvas | null {
  const k = maxSide / Math.max(src.width, src.height);
  if (k >= 1) return null;
  const [tw, th] = [Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k))];
  let from: Source = src;
  for (;;) {
    const w = Math.max(tw, Math.ceil(from.width / 2));
    const h = Math.max(th, Math.ceil(from.height / 2));
    const c = makeCanvas(w, h);
    const g = ctx2d(c);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(from, 0, 0, w, h);
    if (from !== src) (from as OffscreenCanvas).width = 0;
    if (w === tw && h === th) return c;
    from = c;
  }
}

/** On white: a JPEG has no transparency. */
export function onWhite(src: Source): OffscreenCanvas {
  const c = makeCanvas(src.width, src.height);
  const g = ctx2d(c);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0);
  return c;
}

export async function saveThumb(src: Source, stem: string): Promise<string> {
  return (await saveJpeg(shrunk(src, THUMB_SIDE) ?? onWhite(src), `${stem}-thumb`, 0.82)).uri;
}

/** Saves the picture and its thumbnail, then gives its pixels back. */
export async function saveWithThumb(canvas: OffscreenCanvas, stem: string, quality = 0.9): Promise<EnginePicture> {
  const saved = await saveJpeg(canvas, stem, quality);
  const thumbUri = await saveThumb(canvas, stem);
  canvas.width = canvas.height = 0;
  return { ...saved, thumbUri };
}
