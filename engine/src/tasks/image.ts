/** Pictures: taking them in, small versions, turning, converting, burning layers in. */
import type { EngineImage, EnginePicture, LayerPaint } from "../../../src/lib/library/doc-engine.ts";
import { jpegInfo } from "../../../src/lib/library/jpeg-turn.ts";
import type { Rotation } from "../../../src/lib/pipeline/plan.ts";
import { burnLayers } from "../paint.ts";
import { onWhite, saveThumb, saveWithThumb, shrunk } from "../pictures.ts";
import { bitmapOf, checkpoint, ctx2d, decodeBitmap, encodeCanvas, makeCanvas, readBytes, writeOut, type OutImage, type Task, type TaskContext } from "../runtime.ts";

/** Longest side of a page picture in the library. */
const PAGE_SIDE = 4096;

/**
 * An imported picture as a page. A JPEG that already fits keeps its bytes: `uri` is then the given one.
 * Other pictures that fit become a JPEG and stay the page's photo as they are (`photo`: the given uri).
 */
async function read(p: { uri: string; name?: string; maxSide?: number }): Promise<EnginePicture & { photo?: string }> {
  const bytes = await readBytes(p.uri);
  const bmp = await bitmapOf(bytes, p.uri);
  try {
    const name = p.name ?? "page";
    const smaller = shrunk(bmp, p.maxSide ?? PAGE_SIDE);
    if (!smaller && jpegInfo(bytes)) return { uri: p.uri, width: bmp.width, height: bmp.height, thumbUri: await saveThumb(bmp, name) };
    return { ...(await saveWithThumb(onWhite(smaller ?? bmp), name, 0.92)), ...(smaller || jpegInfo(bytes) ? {} : { photo: p.uri }) };
  } finally {
    bmp.close();
  }
}

async function thumbs(p: { uris: string[] }, ctx: TaskContext): Promise<EngineImage[]> {
  const out: EngineImage[] = [];
  for (const [i, uri] of p.uris.entries()) {
    await checkpoint(ctx);
    const bmp = await decodeBitmap(uri);
    out.push({ uri: await saveThumb(bmp, "page"), width: bmp.width, height: bmp.height });
    bmp.close();
    ctx.progress((i + 1) / p.uris.length);
  }
  return out;
}

async function turn(p: { uri: string; degrees: Rotation }): Promise<OutImage> {
  const bytes = await readBytes(p.uri);
  const bmp = await bitmapOf(bytes, p.uri);
  const aside = p.degrees % 180 !== 0;
  const c = makeCanvas(aside ? bmp.height : bmp.width, aside ? bmp.width : bmp.height);
  const g = ctx2d(c);
  g.translate(c.width / 2, c.height / 2);
  g.rotate((p.degrees * Math.PI) / 180);
  g.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  bmp.close();
  const png = !jpegInfo(bytes);
  return { uri: await writeOut("turned", png ? "png" : "jpg", await encodeCanvas(c, png ? "image/png" : "image/jpeg", 0.92)), width: c.width, height: c.height };
}

export interface ConvertOptions {
  format: "jpg" | "png";
  /** Longest side; larger pictures are scaled down. */
  maxSide?: number;
  /** JPEG, 0..1; default 0.92. */
  quality?: number;
}

/** Pictures as upright JPEG or PNG files. One that is that already is not encoded again: its own uri comes back. */
async function convert(p: { uris: string[]; name?: string } & ConvertOptions, ctx: TaskContext): Promise<OutImage[]> {
  const out: OutImage[] = [];
  for (const [i, uri] of p.uris.entries()) {
    await checkpoint(ctx);
    const bytes = await readBytes(uri);
    const bmp = await bitmapOf(bytes, uri);
    const smaller = p.maxSide ? shrunk(bmp, p.maxSide) : null;
    const same = p.format === "jpg" ? jpegInfo(bytes)?.orientation === 1 : bytes[0] === 0x89 && bytes[1] === 0x50;
    if (same && !smaller && p.quality === undefined) out.push({ uri, width: bmp.width, height: bmp.height });
    else {
      const c = p.format === "jpg" ? onWhite(smaller ?? bmp) : (smaller ?? onWhite(bmp));
      const blob = await encodeCanvas(c, p.format === "jpg" ? "image/jpeg" : "image/png", p.quality ?? 0.92);
      out.push({ uri: await writeOut(p.name ?? "page", p.format, blob), width: c.width, height: c.height });
      c.width = c.height = 0;
    }
    bmp.close();
    ctx.progress((i + 1) / p.uris.length);
  }
  return out;
}

export const imageTasks = {
  "image.read": read,
  "image.thumbs": thumbs,
  "image.turn": turn,
  "image.convert": convert,
  "layers.burn": async (p: { base: EngineImage; paint: LayerPaint; quality?: number }): Promise<EnginePicture> => saveWithThumb(await burnLayers(p.base, p.paint), "page", p.quality ?? 0.92),
} satisfies Record<string, Task<never, unknown>>;
