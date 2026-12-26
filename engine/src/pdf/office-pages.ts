/** Pages of the library as pages of a document (`DocPage`): what was read on a scan, or the text a PDF has itself. */
import { layoutPage, type Bounds, type DocBlock, type DocPage, type RgbaImage, type TextLine } from "@freedomscan/ocr";
import { pdfToDocument, type RasterImage, type TextLayerWord } from "@freedomscan/pdf";
import { layerBounds, pageUnitsHigh, type Layer } from "@freedomscan/studio";
import type { ComposeText } from "../../../src/lib/library/doc-engine.ts";
import { visibleText } from "../../../src/lib/library/page-geometry.ts";
import type { PageOcr } from "../../../src/lib/library/pages.ts";
import type { OfficePage } from "../../../src/lib/office/types.ts";
import { checkpoint, decodeBitmap, hostIo, imageDataOf, pixelsOf, readBytes, readFile, type TaskContext } from "../runtime.ts";
import { drawPage } from "./draw.ts";
import { withPdf } from "./pdfjs.ts";

// ---------------------------------------------------------------------------------------------
// Files of a moment: pages are previewed one by one, the PDF behind them stays the same
// ---------------------------------------------------------------------------------------------

let kept: { key: string; bytes: Promise<Uint8Array>; timer?: ReturnType<typeof setTimeout> } | null = null;
async function pdfBytes(uri: string): Promise<Uint8Array> {
  const key = `${uri}\n${String(await hostIo().ask("file.stamp", { uri }).catch(() => Math.random()))}`;
  if (kept?.key !== key) {
    clearTimeout(kept?.timer);
    kept = { key, bytes: readBytes(uri) };
    kept.bytes.catch(() => (kept = null));
  }
  const mine = kept;
  clearTimeout(mine.timer);
  mine.timer = setTimeout(() => kept === mine && (kept = null), 20_000);
  return mine.bytes;
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

const place = { band: 0, column: 0, columns: 1 };

/** Nothing to read: the whole page is a picture. */
const pictureOf = (width: number, height: number): DocPage => ({
  page: 1,
  width,
  height,
  rotation: 0,
  vertical: false,
  blocks: [{ type: "figure", kind: "picture", id: "p1b1", box: [0, 0, width, height], confidence: 1, place, text: "", lines: [] }],
  lines: [],
  languages: [],
  confidence: 0,
});

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u30ff\uff00-\uffef]/;

/**
 * Lines put together from words: pages with something blacked out keep only the words left over, and
 * scans that came with a text layer have nothing else. Words far apart start a new line, as
 * recognition gives them, so columns and tables are still found.
 */
export function linesOf(words: readonly TextLayerWord[], width: number, height: number): TextLine[] {
  interface Draft {
    text: string;
    box: Bounds;
    /** Where each character starts and ends, px. */
    at: number[];
  }
  const out: Draft[] = [];
  for (const w of words) {
    const chars = Array.from(w.text);
    if (chars.length === 0) continue;
    const [x0, y0, x1, y1] = [w.box[0] * width, w.box[1] * height, w.box[2] * width, w.box[3] * height];
    const last = out.at(-1);
    const h = last ? Math.min(last.box[3] - last.box[1], y1 - y0) : 0;
    const same = last && Math.min(last.box[3], y1) - Math.max(last.box[1], y0) > 0.5 * h && x0 > last.box[2] - h && x0 - last.box[2] < 1.6 * h;
    const step = (x1 - x0) / chars.length;
    const at = chars.flatMap((_, i) => [x0 + i * step, x0 + (i + 1) * step]);
    if (!same) {
      out.push({ text: chars.join(""), box: [x0, y0, x1, y1], at });
      continue;
    }
    const apart = x0 - last.box[2] > 0.12 * h && !(CJK.test(last.text.slice(-1)) && CJK.test(chars[0]!));
    if (apart) {
      last.text += " ";
      last.at.push(last.box[2], x0);
    }
    last.text += chars.join("");
    last.at.push(...at);
    last.box = [Math.min(last.box[0], x0), Math.min(last.box[1], y0), Math.max(last.box[2], x1), Math.max(last.box[3], y1)];
  }
  return out.map(({ text, box, at }): TextLine => {
    const [x0, y0, x1, y1] = box;
    const w = Math.max(1, x1 - x0);
    return {
      text,
      quad: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
      bounds: box,
      confidence: 1,
      vertical: false,
      spans: at.map((x) => Math.min(1, Math.max(0, (x - x0) / w))),
      scores: Array.from(text, () => 1),
    };
  });
}

async function readText(text: ComposeText, width: number, height: number): Promise<PageOcr> {
  const ocr = JSON.parse(new TextDecoder().decode(await readFile(text.uri))) as PageOcr;
  return visibleText(ocr, text.turn, text.hidden ?? [], width, height);
}

/** Tables are found again from their printed lines, so the picture is looked at at this size. */
const LAYOUT_SIDE = 1600;

async function fromOcr(ocr: PageOcr, p: { image: string; width: number; height: number }): Promise<DocPage | null> {
  if (ocr.layout && ocr.layout.lines.length > 0) return ocr.layout;
  const lines = linesOf(ocr.words, p.width, p.height);
  if (lines.length === 0) return null;
  const pixels = (await pictureFor(p, LAYOUT_SIDE)) as RgbaImage;
  return layoutPage({ page: 1, width: p.width, height: p.height, lines, exact: true, pixels });
}

/** All pages, in order, each as page 1 of its own; `mergeDocuments` numbers them. */
export async function readPages(pages: readonly OfficePage[], ctx: TaskContext, upTo = 1): Promise<DocPage[]> {
  const out: (DocPage | undefined)[] = pages.map(() => undefined);
  let done = 0;
  const step = async () => {
    ctx.progress((++done / pages.length) * upTo);
    await checkpoint(ctx);
  };
  // One pass over each PDF: opening it again for every page is most of the work.
  const files = new Map<string, number[]>();
  for (const [i, p] of pages.entries()) if ("pdf" in p) files.set(p.pdf, [...(files.get(p.pdf) ?? []), i]);
  for (const [uri, at] of files) {
    const doc = await pdfToDocument(await pdfBytes(uri), {
      pages: at.map((i) => (pages[i] as { page: number }).page + 1),
      signal: ctx.signal,
      onProgress: (f) => ctx.progress(((done + f * at.length) / pages.length) * upTo),
    });
    at.forEach((i, n) => (out[i] = doc.pages[n]));
    done += at.length;
    await checkpoint(ctx);
  }
  for (const [i, p] of pages.entries()) {
    if ("pdf" in p) {
      const found = out[i]!;
      const page = p.turn ? { ...found, rotation: ((found.rotation - p.turn + 360) % 360) as DocPage["rotation"] } : found;
      out[i] = page.lines.length > 0 ? withAdded(page, p.added ?? []) : pictureOf(page.width, page.height);
      continue;
    }
    const read = p.text ? await fromOcr(await readText(p.text, p.width, p.height), p) : null;
    out[i] = read ? withAdded(read, p.added ?? []) : pictureOf(p.width, p.height);
    await step();
  }
  return out as DocPage[];
}

// ---------------------------------------------------------------------------------------------
// What was put on the page: text stays text, signatures and drawings come as pictures
// ---------------------------------------------------------------------------------------------

/** A box of the page as shown, in page units (1000 wide), on the upright page of the text. */
function onPage(page: DocPage, r: { x: number; y: number; w: number; h: number }): Bounds {
  const aside = page.rotation % 180 !== 0;
  // Size of the page as shown.
  const [w, h] = aside ? [page.height, page.width] : [page.width, page.height];
  const k = w / 1000;
  const [x0, y0, x1, y1] = [r.x * k, r.y * k, (r.x + r.w) * k, (r.y + r.h) * k];
  if (page.rotation === 90) return [h - y1, x0, h - y0, x1];
  if (page.rotation === 180) return [w - x1, h - y1, w - x0, h - y0];
  if (page.rotation === 270) return [y0, w - x1, y1, w - x0];
  return [x0, y0, x1, y1];
}

function withAdded(page: DocPage, added: readonly Layer[]): DocPage {
  if (added.length === 0) return page;
  const aside = page.rotation % 180 !== 0;
  const high = pageUnitsHigh(aside ? { width: page.height, height: page.width } : page);
  const blocks = [...page.blocks];
  const lines = [...page.lines];
  added.forEach((l, n) => {
    const b = layerBounds(l, { high });
    if (!b) return;
    const box = onPage(page, b);
    // Lines drawn all over the page are notes on it, not a picture.
    if ((box[2] - box[0]) * (box[3] - box[1]) > 0.3 * page.width * page.height) return;
    // After the last thing that starts above it.
    const before = blocks.reduce((at, x, i) => (x.box[1] <= box[1] ? i : at), -1);
    const base = { id: `added${n}`, box, confidence: 1, place: blocks[Math.max(0, before)]?.place ?? place };
    let block: DocBlock;
    if (l.kind === "text") {
      const text = l.text.trim();
      if (!text) return;
      const size = (l.size * (aside ? page.height : page.width)) / 1000;
      const rows = text.split("\n");
      const step = (box[3] - box[1]) / rows.length;
      const ids = rows.map((row, i) => {
        const [y0, y1] = [box[1] + i * step, box[1] + (i + 1) * step];
        const chars = Array.from(row);
        lines.push({ text: row, quad: [{ x: box[0], y: y0 }, { x: box[2], y: y0 }, { x: box[2], y: y1 }, { x: box[0], y: y1 }], bounds: [box[0], y0, box[2], y1], confidence: 1, vertical: false, spans: chars.flatMap((_, k) => [k / chars.length, (k + 1) / chars.length]), scores: chars.map(() => 1) });
        return lines.length - 1;
      });
      const rgb = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(l.color);
      block = {
        ...base,
        type: "text",
        role: "paragraph",
        text,
        lines: ids,
        align: l.align,
        style: { size, bold: l.weight >= 600, family: l.font === "serif" || l.font === "kai" ? "serif" : l.font === "mono" ? "mono" : "sans", ...(rgb ? { color: [parseInt(rgb[1]!, 16), parseInt(rgb[2]!, 16), parseInt(rgb[3]!, 16)] } : {}) },
        indent: { left: 0, right: 0, first: 0 },
        lineHeight: rows.length > 1 ? step : 0,
      };
    } else block = { ...base, type: "figure", kind: "picture", text: "", lines: [] };
    blocks.splice(before + 1, 0, block);
  });
  return { ...page, blocks, lines };
}

// ---------------------------------------------------------------------------------------------
// Pictures of the pages
// ---------------------------------------------------------------------------------------------

/** The page's picture, turned the way its text was read from. */
export async function pictureFor(p: OfficePage, maxSide: number): Promise<RasterImage> {
  if (!p.image && "pdf" in p)
    return withPdf({ uri: p.pdf }, async (doc) => {
      const page = await doc.getPage(p.page + 1);
      const canvas = await drawPage(page, 0, maxSide);
      page.cleanup();
      const image = imageDataOf(canvas);
      canvas.width = canvas.height = 0;
      return image as RasterImage;
    });
  const bmp = await decodeBitmap(p.image!);
  try {
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    return pixelsOf(bmp, bmp.width * k, bmp.height * k) as RasterImage;
  } finally {
    bmp.close();
  }
}
