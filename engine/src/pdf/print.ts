/** Pages of a PDF on sheets of paper, as `planSheets` laid them out. */
import { degrees, PDFDocument, rgb, type PDFEmbeddedPage, type PDFPage } from "@cantoo/pdf-lib";
import { applyFilter } from "@freedomscan/imaging";
import type { Rotation } from "../../../src/lib/pipeline/plan.ts";
import type { Placed, SheetPlan } from "../../../src/lib/print.ts";
import { onWhite, shrunk } from "../pictures.ts";
import { canvasOf, checkpoint, decodeBitmap, encodeCanvas, imageDataOf, readBytes, saveJpeg, writeOut, type OutImage, type TaskContext } from "../runtime.ts";
import { drawPage } from "./draw.ts";
import { withPdf } from "./pdfjs.ts";

export type PrintTone = "color" | "gray" | "eco";

export interface PrintJob {
  uri: string;
  /** 0-based pages of the file, in the order `plan` counts them. */
  pages: number[];
  plan: SheetPlan;
  /** Sheets in the order they are printed; null is an empty one. Default: all of them. */
  sides?: (number | null)[];
  tone: PrintTone;
  /** A thin line around every page. */
  border?: boolean;
}

/** Pages whose pixels change are drawn at this many dots per inch of paper. */
const DPI = 240;

/** Empties `canvas`. */
function inTone(canvas: OffscreenCanvas, tone: Exclude<PrintTone, "color">): OffscreenCanvas {
  const image = applyFilter(imageDataOf(canvas), tone === "eco" ? "eco" : "grayscale");
  canvas.width = canvas.height = 0;
  return canvasOf(image);
}

/** The picture of a page in the tone it is printed in, for the screen. `long`: its longer side on the sheet, in points. */
export async function tonedPicture(p: { uri: string; tone: Exclude<PrintTone, "color">; long: number; side: number }): Promise<OutImage> {
  const bmp = await decodeBitmap(p.uri);
  // As many pixels as the printer gets: what counts as a thick stroke depends on them.
  const canvas = inTone(shrunk(bmp, (p.long / 72) * DPI) ?? onWhite(bmp), p.tone);
  bmp.close();
  return saveJpeg(shrunk(canvas, p.side) ?? canvas, "toned", 0.86);
}

/** What has to be drawn: form fields and notes don't come along when a page is taken over as it is. */
const hasNotes = (page: PDFPage): boolean => (page.node.Annots()?.size() ?? 0) > 0;

/** The page turned clockwise by `turn` to fill the box; `y` counts from the bottom. */
function lay(sheet: PDFPage, page: PDFEmbeddedPage, turn: Rotation, x: number, y: number, w: number, h: number): void {
  const at = {
    0: { x, y, width: w, height: h },
    90: { x, y: y + h, width: h, height: w },
    180: { x: x + w, y: y + h, width: w, height: h },
    270: { x: x + w, y, width: h, height: w },
  }[turn];
  sheet.drawPage(page, { ...at, rotate: degrees(-turn) });
}

export async function printSheets(job: PrintJob, ctx: TaskContext): Promise<{ uri: string; bytes: number; pages: number }> {
  const { plan, tone } = job;
  const sides = job.sides ?? plan.sheets.map((_, i) => i);
  const bytes = await readBytes(job.uri);
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const out = await PDFDocument.create();
  const wanted = sides.flatMap((s) => (s === null ? [] : plan.sheets[s]!));

  // Taken over as they are, all at once: pages that share a picture or a font share it here too.
  const drawn = (p: Placed) => tone !== "color" || hasNotes(source.getPage(job.pages[p.index]!));
  const whole = [...new Set(wanted.filter((p) => !drawn(p)).map((p) => job.pages[p.index]!))];
  const boxes = whole.map((n) => {
    const { x, y, width, height } = source.getPage(n).getCropBox();
    return { left: x, bottom: y, right: x + width, top: y + height };
  });
  const embedded = new Map((await out.embedPages(whole.map((n) => source.getPage(n)), boxes)).map((e, i) => [whole[i]!, e]));

  let done = 0;
  for (const side of sides) {
    const sheet = out.addPage([plan.width, plan.height]);
    for (const p of side === null ? [] : plan.sheets[side]!) {
      await checkpoint(ctx);
      const n = job.pages[p.index]!;
      const y = plan.height - p.y - p.h;
      const e = embedded.get(n);
      if (e) lay(sheet, e, ((source.getPage(n).getRotation().angle + p.turn + 720) % 360) as Rotation, p.x, y, p.w, p.h);
      else {
        const jpeg = await withPdf({ uri: job.uri }, async (doc) => {
          const page = await doc.getPage(n + 1);
          let canvas = await drawPage(page, p.turn, (Math.max(p.w, p.h) / 72) * DPI);
          page.cleanup();
          if (tone !== "color") canvas = inTone(canvas, tone);
          const blob = await encodeCanvas(canvas, "image/jpeg", 0.86);
          canvas.width = canvas.height = 0;
          return new Uint8Array(await blob.arrayBuffer());
        });
        sheet.drawImage(await out.embedJpg(jpeg), { x: p.x, y, width: p.w, height: p.h });
      }
      if (job.border) sheet.drawRectangle({ x: p.x, y, width: p.w, height: p.h, borderWidth: 0.5, borderColor: rgb(0.55, 0.57, 0.62) });
      ctx.progress((++done / wanted.length) * 0.95);
    }
  }
  const pdf = await out.save();
  return { uri: await writeOut("print", "pdf", pdf), bytes: pdf.length, pages: sides.length };
}
