/** Pages as Word, Excel, PowerPoint and text files, and what they will look like. */
import { mergeDocuments, type DocPage } from "@freedomscan/ocr";
import type { RasterImage } from "@freedomscan/pdf";
import { createCanvasCodec } from "@freedomscan/pdf/canvas-codec";
import { documentToCsv, documentToDocx, documentToHtml, documentToMarkdown, documentToPptx, documentToText, documentToXlsx } from "@freedomscan/pdf/office";
import { unzipSync } from "fflate";
import { readWorkbook } from "../../../src/lib/office/read-xlsx.ts";
import type { OfficeFile, OfficeJob, OfficePage, OfficePreview, SheetPreview } from "../../../src/lib/office/types.ts";
import { checkpoint, readBytes, saveJpeg, writeOut, type TaskContext } from "../runtime.ts";
import { pictureFor, readPages } from "./office-pages.ts";
import { paintPage } from "./office-paint.ts";

/** Pictures in a Word file are looked at closely; a slide's background is made smaller anyway. */
const PICTURE_SIDE = 3000;
const SLIDE_SIDE = 1800;
/** The web page on a phone: a table may be wider than the screen, but no column so narrow that every letter gets its own line. */
const NARROW = "@media(max-width:40rem){.page{padding:1.5rem 1rem}table{display:block;overflow-x:auto}td,th{min-width:4.5em}.row{flex-wrap:wrap;gap:0 1.5em}.row>span:first-child{flex:1 1 auto}}";

async function write(job: OfficeJob, ctx: TaskContext): Promise<OfficeFile> {
  const { format, title } = job;
  // Reading is most of it for text; pictures are cut while the file is written.
  const pages = await readPages(job.pages, ctx, format === "pptx" ? 0.3 : 0.7);
  const doc = mergeDocuments(pages);
  let shown = 0;
  const pictures = {
    codec: createCanvasCodec(),
    images: async (n: number): Promise<RasterImage | null> => {
      await checkpoint(ctx);
      if (format === "pptx") ctx.progress(0.3 + (0.65 * ++shown) / pages.length);
      const page = job.pages[n - 1];
      return page ? pictureFor(page, format === "pptx" ? SLIDE_SIDE : PICTURE_SIDE) : null;
    },
  };
  const made = async (): Promise<Uint8Array | string> => {
    switch (format) {
      case "docx":
        return documentToDocx(doc, { ...pictures, title, mode: job.word ?? "flow" });
      case "xlsx":
        return documentToXlsx(doc, { title, sheets: job.sheets ?? "tables", ...(job.language ? { language: job.language } : {}) });
      case "pptx":
        return documentToPptx(doc, { ...pictures, title, background: job.ground ?? "auto" });
      case "html":
        return (await documentToHtml(doc, { ...pictures, title })).replace("</style>", `${NARROW}</style>`);
      case "md":
        return documentToMarkdown(doc);
      case "csv":
        return documentToCsv(doc);
      case "txt":
        return documentToText(doc);
    }
  };
  const out = await made();
  await checkpoint(ctx);
  const bytes = typeof out === "string" ? new TextEncoder().encode(out) : out;
  return { uri: await writeOut("office", format, bytes), bytes: bytes.length, ...found(pages) };
}

const found = (pages: readonly DocPage[]): { lines: number; tables: number } => ({
  lines: pages.reduce((n, p) => n + p.lines.length, 0),
  tables: pages.reduce((n, p) => n + p.blocks.filter((b) => b.type === "table").length, 0),
});

const PREVIEW_WIDTH = 1400;

/** One page as Word shows it, or as a slide. */
async function page(p: { page: OfficePage; slide?: boolean; ground?: "auto" | "none" }, ctx: TaskContext): Promise<OfficePreview> {
  const [doc] = await readPages([p.page], ctx, 0.5);
  const canvas = await paintPage(doc!, { width: PREVIEW_WIDTH, slide: p.slide === true && p.ground !== "none", picture: () => pictureFor(p.page, SLIDE_SIDE) });
  const out = await saveJpeg(canvas, "office", 0.88);
  canvas.width = canvas.height = 0;
  return { ...out, ...found([doc!]) };
}

/** What a spreadsheet shows of the file: its sheets with their first rows. */
async function sheets(p: { uri: string }): Promise<SheetPreview[]> {
  const files = unzipSync(await readBytes(p.uri), { filter: (f) => /^xl\/(workbook|styles|worksheets\/sheet\d+)\.xml$/.test(f.name) });
  return readWorkbook(files, { rows: 200, columns: 40 });
}

export const officeTasks = { "office.write": write, "office.page": page, "office.sheets": sheets };
