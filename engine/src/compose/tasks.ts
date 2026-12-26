/** New pages made of pictures and text (`@freedomscan/studio/compose`). Loaded when one of them is first asked for. */
import { paintLayers, type Layer } from "@freedomscan/studio";
import { longImageParts, type LongImageOptions, type Picture } from "@freedomscan/studio/compose";
import type { EngineImage } from "../../../src/lib/library/doc-engine.ts";
import { onWhite } from "../pictures.ts";
import { checkpoint, ctx2d, decodeBitmap, encodeCanvas, writeOut, type OutImage, type Task, type TaskContext } from "../runtime.ts";
import { templateTasks } from "./templates.ts";

export interface LongImageCall {
  pages: EngineImage[];
  options: LongImageOptions;
  /** Painted on every page (watermark). */
  layers?: Layer[];
  quality?: number;
}

/** All pages in one tall picture; in several when it would be too tall for a canvas. */
async function long(p: LongImageCall, ctx: TaskContext): Promise<OutImage[]> {
  let drawn = 0;
  const sources = p.pages.map((page, i) => ({
    width: page.width,
    height: page.height,
    async load() {
      await checkpoint(ctx);
      const bmp = await decodeBitmap(page.uri);
      ctx.progress(Math.min(0.95, ++drawn / (p.pages.length + 1)));
      if (!p.layers?.length) return bmp;
      const c = onWhite(bmp);
      bmp.close();
      paintLayers(ctx2d(c), p.layers, { width: c.width, height: c.height, assets: {}, page: { page: i + 1, pages: p.pages.length, title: "", date: "" } });
      return c;
    },
    free(picture: Picture) {
      if ("close" in picture) (picture as ImageBitmap).close();
      else (picture as OffscreenCanvas).width = 0;
    },
  }));
  const out: OutImage[] = [];
  for await (const part of longImageParts(sources, p.options)) {
    out.push({ uri: await writeOut("long", "jpg", await encodeCanvas(part.canvas, "image/jpeg", p.quality ?? 0.9)), width: part.canvas.width, height: part.canvas.height });
    part.canvas.width = part.canvas.height = 0;
  }
  return out;
}

export const composeTasks = {
  "image.long": long,
  ...templateTasks,
} satisfies Record<string, Task<never, unknown>>;

export type ComposeTasks = typeof composeTasks;
