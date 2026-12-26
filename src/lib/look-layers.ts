/**
 * What lies on a stored page (signature, black bars, stamp, page number) while its look is changed.
 * A preview is made from the photo and knows nothing of it: without it, a name that was covered
 * would seem to be back.
 */
import type { LayerPaint } from "./library/doc-engine.ts";
import { recutLayers } from "./library/page-geometry.ts";
import type { PageRender, PageState } from "./library/pages.ts";
import { normQuad } from "./pipeline/plan.ts";
import type { Rendered, SessionPage } from "./session.ts";

const WHOLE: PageRender["quad"] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/** What lies on a page, to be painted on another picture of the same cut; null: nothing. `uri`: of a library file. */
export function paintOf(stored: PageState, uri: (file: string) => string): LayerPaint | null {
  if (stored.layers.length === 0) return null;
  return {
    layers: stored.layers,
    assets: Object.fromEntries(Object.entries(stored.assets).map(([k, file]) => [k, uri(file)])),
    info: stored.stamped ?? { title: "", page: 1, pages: 1, date: "" },
  };
}

/** The same for a preview of `edited`, that may be cut or turned in another way: each thing stays on its spot of the paper. */
export function paintFor(stored: PageState, edited: SessionPage, uri: (file: string) => string): LayerPaint | null {
  const paint = paintOf(stored, uri);
  if (!paint) return null;
  const from = { quad: stored.render?.quad ?? WHOLE, rotation: stored.render?.rotation ?? 0, width: stored.width, height: stored.height };
  const to = { quad: normQuad(edited.quad, edited.sourceWidth, edited.sourceHeight), rotation: edited.rotation, width: edited.outputWidth, height: edited.outputHeight };
  return { ...paint, layers: recutLayers(stored.layers, from, to) };
}

/** The picture of a page: as it is stored until something about it was changed. */
export function pictureShown(stored: Pick<PageState, "image" | "width" | "height">, edit: { shown: Rendered | null; changed: boolean } | null, uri: (file: string) => string): Rendered | null {
  if (edit?.changed && edit.shown) return edit.shown;
  return stored.image ? { uri: uri(stored.image), width: stored.width, height: stored.height } : null;
}
