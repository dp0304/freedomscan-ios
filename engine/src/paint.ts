/** Edit layers on a page: burned into its picture, or as see-through pictures on top of a PDF page. */
import type { PageStamp } from "@freedomscan/pdf/compose";
import { layerBounds, pageUnitsHigh, paintLayers, type Layer, type LayerAssets, type PageInfo } from "@freedomscan/studio";
import type { EngineImage, LayerPaint } from "../../src/lib/library/doc-engine.ts";
import { ctx2d, decodeBitmap, makeCanvas, type Ctx2d } from "./runtime.ts";

/** Run `fn` with the decoded pictures of the layers. A picture that can't be read is left out. */
export async function withAssets<T>(paint: Pick<LayerPaint, "layers" | "assets">, fn: (assets: LayerAssets) => T | Promise<T>): Promise<T> {
  const wanted = new Set(paint.layers.flatMap((l) => (l.kind === "image" && !l.hidden ? [l.asset] : [])));
  const open: ImageBitmap[] = [];
  const assets: LayerAssets = {};
  try {
    for (const key of wanted) {
      const uri = paint.assets[key];
      const bmp = uri ? await decodeBitmap(uri).catch(() => null) : null;
      if (!bmp) continue;
      open.push(bmp);
      assets[key] = bmp;
    }
    return await fn(assets);
  } finally {
    for (const b of open) b.close();
  }
}

/** The page with its layers, at the page's own resolution. */
export async function burnLayers(base: EngineImage, paint: LayerPaint): Promise<OffscreenCanvas> {
  const page = await decodeBitmap(base.uri);
  try {
    return await withAssets(paint, (assets) => {
      const canvas = makeCanvas(page.width, page.height);
      const g = ctx2d(canvas);
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(page, 0, 0);
      paintLayers(g, paint.layers, { width: canvas.width, height: canvas.height, assets, page: paint.info, under: page });
      return canvas;
    });
  } finally {
    page.close();
  }
}

// ---------------------------------------------------------------------------------------------
// On a PDF page
// ---------------------------------------------------------------------------------------------

/** Sharp in print; a layer that covers the whole page gets less (`MAX_PIXELS`). */
const STAMP_DPI = 300;
const MAX_PIXELS = 4_000_000;

/** Layers that are blended the same way, in painting order. */
interface Run {
  multiply: boolean;
  layers: Layer[];
}

/**
 * A PDF viewer blends whole pictures, so what multiplies with the page (marker, stamp, highlight)
 * goes into pictures of its own. An ink layer with both gives two: the marker lies below the pen.
 */
function runsOf(layers: readonly Layer[]): Run[] {
  const runs: Run[] = [];
  const add = (layer: Layer, multiply: boolean) => {
    const last = runs[runs.length - 1];
    if (last && last.multiply === multiply) last.layers.push(layer);
    else runs.push({ multiply, layers: [layer] });
  };
  for (const l of layers) {
    if (l.hidden) continue;
    if (l.kind === "ink") {
      const has = (tool: string) => l.strokes.some((s) => s.tool === tool);
      if (has("marker")) add({ ...l, strokes: l.strokes.filter((s) => s.tool !== "pen") }, true);
      if (has("pen")) add({ ...l, strokes: l.strokes.filter((s) => s.tool !== "marker") }, false);
    } else add(l, (l.kind === "image" && l.blend === "multiply") || (l.kind === "shape" && l.shape === "highlight"));
  }
  return runs;
}

/** The part of a canvas that is not clear, or null. */
function painted(g: Ctx2d, w: number, h: number): { data: ImageData; x: number; y: number } | null {
  const all = new Uint32Array(g.getImageData(0, 0, w, h).data.buffer);
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (all[i] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { data: g.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1), x: x0, y: y0 };
}

const usesPage = (l: Layer): boolean => l.kind === "margin" && /\{page\}/.test(l.text);

/**
 * Layers as pictures to lay on a PDF page. `page`: its size as shown, in any unit; `dpi`: how many
 * of those units an inch has.
 */
export async function stampsOf(paint: LayerPaint, page: { width: number; height: number; dpi: number }): Promise<PageStamp[]> {
  const high = pageUnitsHigh(page);
  return withAssets(paint, (assets) => {
    const out: PageStamp[] = [];
    for (const run of runsOf(paint.layers)) {
      // The smallest part of the page that holds them, in page units.
      let x0 = 1000, y0 = high, x1 = 0, y1 = 0;
      for (const l of run.layers) {
        const b = layerBounds(l, { high, page: paint.info });
        if (!b) continue;
        x0 = Math.min(x0, b.x);
        y0 = Math.min(y0, b.y);
        x1 = Math.max(x1, b.x + b.w);
        y1 = Math.max(y1, b.y + b.h);
      }
      x0 = Math.max(0, x0);
      y0 = Math.max(0, y0);
      x1 = Math.min(1000, x1);
      y1 = Math.min(high, y1);
      if (x1 <= x0 || y1 <= y0) continue;
      const inches = page.width / page.dpi;
      const full = Math.min((inches * STAMP_DPI) / 1000, Math.sqrt(MAX_PIXELS / ((x1 - x0) * (y1 - y0))));
      const W = 1000 * full;
      const ox = Math.floor(x0 * full);
      const oy = Math.floor(y0 * full);
      const canvas = makeCanvas(Math.ceil(x1 * full) - ox, Math.ceil(y1 * full) - oy);
      const g = ctx2d(canvas);
      g.translate(-ox, -oy);
      paintLayers(g, run.layers, { width: W, height: high * full, assets, page: paint.info });
      g.setTransform(1, 0, 0, 1, 0, 0);
      const cut = painted(g, canvas.width, canvas.height);
      if (!cut) continue;
      const { width, height, data } = cut.data;
      const [px, py] = [(ox + cut.x) / W, (oy + cut.y) / (high * full)];
      // The same watermark on every page is one picture in the file.
      const same: PageInfo = run.layers.some(usesPage) ? paint.info : { ...paint.info, page: 0 };
      const key = `${run.multiply}|${page.width}x${page.height}@${page.dpi}|${JSON.stringify([run.layers, paint.assets, same])}`;
      out.push({ key, width, height, data, box: [px, py, px + width / W, py + height / (high * full)], ...(run.multiply ? { multiply: true } : {}) });
    }
    return out;
  });
}
