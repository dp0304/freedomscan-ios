/** A part of a page, large: to see whether small print survives when a file is made smaller. */
import { ctx2d, saveJpeg, type OutImage, type TaskContext } from "../runtime.ts";
import { drawPage, type PageBox } from "./draw.ts";
import { withPdf } from "./pdfjs.ts";

export interface CloseUpCall {
  uri: string;
  /** 0-based. */
  page: number;
  /** Missing: where the finest print is. */
  box?: PageBox;
  /** Of the picture, px. */
  width: number;
  /** Height / width of the part, when it is looked for. Default 0.6. */
  shape?: number;
}

/** Share of the page's width that is shown. */
const PART = 0.34;
const LOOK = 900;
const CELL = 12;

/** The part with the most changes from dark to light and back: small letters close together. */
export function finest(pixels: Uint8ClampedArray, w: number, h: number, part: { w: number; h: number }): { x: number; y: number } {
  const cols = Math.floor(w / CELL);
  const rows = Math.floor(h / CELL);
  // Sums from the top left corner: any part is four look-ups.
  const sum = new Float64Array((cols + 1) * (rows + 1));
  for (let r = 0; r < rows; r++) {
    let line = 0;
    for (let q = 0; q < cols; q++) {
      let n = 0;
      for (let y = r * CELL; y < (r + 1) * CELL; y += 2) {
        let was = pixels[(y * w + q * CELL) * 4 + 1]!;
        for (let x = q * CELL + 1; x < (q + 1) * CELL && x < w; x++) {
          const v = pixels[(y * w + x) * 4 + 1]!;
          if (Math.abs(v - was) > 40) n++;
          was = v;
        }
      }
      line += n;
      sum[(r + 1) * (cols + 1) + q + 1] = sum[r * (cols + 1) + q + 1]! + line;
    }
  }
  const pw = Math.min(cols, Math.max(1, Math.round(part.w / CELL)));
  const ph = Math.min(rows, Math.max(1, Math.round(part.h / CELL)));
  let best = { x: (w - part.w) / 2, y: (h - part.h) / 3, n: 0 };
  for (let r = 0; r + ph <= rows; r++)
    for (let q = 0; q + pw <= cols; q++) {
      const at = (y: number, x: number) => sum[y * (cols + 1) + x]!;
      const n = at(r + ph, q + pw) - at(r, q + pw) - at(r + ph, q) + at(r, q);
      // The first of equally busy parts: a page is looked at from the top.
      if (n > best.n * 1.03) best = { x: q * CELL, y: r * CELL, n };
    }
  return best;
}

export async function closeUp(p: CloseUpCall, _ctx: TaskContext): Promise<OutImage & { box: PageBox }> {
  return withPdf({ uri: p.uri }, async (doc) => {
    const page = await doc.getPage(Math.min(doc.numPages, p.page + 1));
    try {
      let { box } = p;
      if (!box) {
        const small = await drawPage(page, 0, LOOK);
        const { width: w, height: h } = small;
        const part = { w: w * PART, h: Math.min(h, w * PART * (p.shape ?? 0.6)) };
        const at = finest(ctx2d(small).getImageData(0, 0, w, h).data, w, h, part);
        small.width = small.height = 0;
        box = [at.x / w, at.y / h, Math.min(1, (at.x + part.w) / w), Math.min(1, (at.y + part.h) / h)];
      }
      const v = page.getViewport({ scale: 1 });
      const high = ((box[3] - box[1]) * v.height) / Math.max(1e-6, (box[2] - box[0]) * v.width);
      const canvas = await drawPage(page, 0, p.width * Math.max(1, high), box);
      const out = await saveJpeg(canvas, "closeup", 0.95);
      canvas.width = canvas.height = 0;
      return { ...out, box };
    } finally {
      page.cleanup();
    }
  });
}
