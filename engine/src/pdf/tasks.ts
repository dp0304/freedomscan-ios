/** PDF work: building, reading, drawing, shrinking, locking. Used by the app through `src/native/doc-engine.ts` and `doc-tasks.ts`. */
import { compressPdf, decryptPdf, encryptPdf, readDocumentMeta, type CompressResult, type CompressTarget } from "@freedomscan/pdf";
import { createCanvasCodec } from "@freedomscan/pdf/canvas-codec";
import { composePdf, type ComposeInput, type PageImageSource } from "@freedomscan/pdf/compose";
import { createPdfjsRasterizer } from "@freedomscan/pdf/pdfjs";
import { samePages } from "@freedomscan/pdf/same";
import { isStampedPage } from "@freedomscan/pdf/stamped";
import { leftOut } from "@freedomscan/pdf/left-out";
import { extractPage, notYetThere, TOO_UNREADABLE } from "@freedomscan/pdf/text";
import type { DocumentMeta } from "@freedomscan/schema";
import type { ComposeJob, ComposeResult, ComposeText, EnginePicture, PdfFileInfo } from "../../../src/lib/library/doc-engine.ts";
import { turnWords, visibleText } from "../../../src/lib/library/page-geometry.ts";
import type { PageOcr } from "../../../src/lib/library/pages.ts";
import type { Rotation } from "../../../src/lib/pipeline/plan.ts";
import { GrowingFile } from "../files.ts";
import { stampsOf } from "../paint.ts";
import { saveWithThumb } from "../pictures.ts";
import { checkpoint, EngineFailure, readBytes, readFile, writeOut, type Task, type TaskContext } from "../runtime.ts";
import { drawPage } from "./draw.ts";
import { withPdf } from "./pdfjs.ts";
import { textPages } from "./text-pages.ts";

interface PdfFile {
  uri: string;
  password?: string;
}

// ---------------------------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------------------------

/** zlib by the browser: many times faster than one in JavaScript. */
async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const packed = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

/** A JPEG is copied from file to file by the app; here only its start and its end are looked for. */
async function pageImage(uri: string): Promise<PageImageSource> {
  const bytes = await readBytes(uri);
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? { file: uri, size: bytes.length, head: bytes } : { bytes };
}

async function readText(text: ComposeText, width: number, height: number): Promise<PageOcr> {
  const ocr = JSON.parse(new TextDecoder().decode(await readFile(text.uri))) as PageOcr;
  return visibleText(ocr, text.turn, text.hidden ?? [], width, height);
}

/** The page as shown when nothing says how large it is: only its shape matters, and only for redactions. */
const ANY_PAGE = { width: 1000, height: 1414 };

async function compose(job: ComposeJob, ctx: TaskContext): Promise<ComposeResult> {
  const out = new GrowingFile(job.name, "pdf");
  const texts: string[] = job.pages.map(() => "");
  const wordsOf = (i: number, text: ComposeText, size: { width: number; height: number }, copied?: { uri: string; page: number; turn: Rotation }) => async () => {
    const page = await readText(text, size.width, size.height);
    texts[i] = page.text.trim();
    if (!copied) return page.words;
    // A page that is copied brings its own text along: all of it, or the line a fax machine printed on a picture that was read.
    if (page.from === "pdf") return [];
    const own = await withPdf({ uri: copied.uri }, async (doc) => extractPage(await doc.getPage(copied.page + 1), { fields: false })).catch(() => null);
    return own && own.unreadable < TOO_UNREADABLE ? notYetThere(page.words, turnWords(own.words, copied.turn)) : page.words;
  };
  const input: ComposeInput = {
    title: job.title,
    ...(job.language ? { language: job.language } : {}),
    meta: job.meta,
    ...(job.pagesOnly ? { pagesOnly: true } : {}),
    sources: job.sources.map((uri) => () => readBytes(uri)),
    pages: job.pages.map((p, i) => {
      if ("copy" in p) {
        const { paint } = p;
        return {
          copy: p.copy,
          source: p.source ?? 0,
          ...(p.rotate ? { rotate: p.rotate } : {}),
          ...(paint ? { stamps: () => stampsOf(paint, { width: paint.width, height: paint.height, dpi: PDF_PAGE_DPI }) } : {}),
          ...(p.text ? { words: wordsOf(i, p.text, paint ?? ANY_PAGE, { uri: job.sources[p.source ?? 0]!, page: p.copy, turn: p.rotate ?? 0 }) } : {}),
        };
      }
      return {
        image: () => pageImage(p.image),
        imageKey: p.image,
        width: p.width,
        height: p.height,
        dpi: p.dpi,
        ...(p.text ? { words: wordsOf(i, p.text, p) } : {}),
      };
    }),
  };
  const { bytes } = await composePdf(input, out, {
    onProgress: (f) => ctx.progress(f),
    checkpoint: () => checkpoint(ctx),
    ...(typeof CompressionStream === "undefined" ? {} : { deflate }),
  });
  return { uri: out.uri, bytes, text: texts.filter(Boolean).join("\n\n") };
}

/** Pages of a PDF are measured in px at this density until they are drawn (`PageState.width`). */
const PDF_PAGE_DPI = 144;

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

async function info(file: PdfFile): Promise<PdfFileInfo> {
  return withPdf(file, async (doc) => {
    const pages: PdfFileInfo["pages"] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      // One broken page doesn't make the file useless.
      const page = await doc.getPage(n).catch(() => null);
      const v = page?.getViewport({ scale: 1 });
      pages.push(v && v.width > 0 && v.height > 0 ? { widthPt: v.width, heightPt: v.height } : { widthPt: 595, heightPt: 842 });
      page?.cleanup();
    }
    const title = ((await doc.getMetadata().catch(() => null))?.info as { Title?: unknown } | undefined)?.Title;
    const fields = [...((await doc.getFieldObjects().catch(() => null))?.values() ?? [])].flat() as { type?: string; editable?: boolean }[];
    const fillable = fields.some((f) => f.editable !== false && f.type !== undefined && f.type !== "button" && f.type !== "signature");
    return { pages, ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}), ...(fillable ? { fillable } : {}) };
  });
}

/** What the app once wrote into this PDF. Null for files of others, and for damaged or locked ones. */
async function meta({ uri }: { uri: string }): Promise<DocumentMeta | null> {
  const bytes = await readBytes(uri);
  return readDocumentMeta(bytes).catch(() => null);
}

async function text(p: PdfFile & { pages?: number[] }, ctx: TaskContext): Promise<PageOcr[]> {
  return withPdf(p, async (doc) => {
    const wanted = p.pages ?? Array.from({ length: doc.numPages }, (_, i) => i);
    const out: PageOcr[] = [];
    for (const [i, index] of wanted.entries()) {
      await checkpoint(ctx);
      const page = await doc.getPage(index + 1);
      const found = await extractPage(page);
      // Without a usable text the page is read from its picture. Nor is it one when all it says is what a fax machine printed on a scan.
      const says = found.unreadable < TOO_UNREADABLE && !(await isStampedPage(doc, page, found.words));
      page.cleanup();
      out.push(says ? { from: "pdf", text: found.text, words: found.words } : { from: "pdf", text: "", words: [] });
      ctx.progress((i + 1) / wanted.length);
    }
    return out;
  });
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

interface RenderCall extends PdfFile {
  /** 0-based. */
  pages: { page: number; rotate?: Rotation }[];
  maxSide: number;
  /** JPEG quality; default 0.9. */
  quality?: number;
}

async function render(p: RenderCall, ctx: TaskContext): Promise<EnginePicture[]> {
  return withPdf(p, async (doc) => {
    const out: EnginePicture[] = [];
    for (const [i, want] of p.pages.entries()) {
      await checkpoint(ctx);
      const page = await doc.getPage(want.page + 1);
      try {
        out.push(await saveWithThumb(await drawPage(page, want.rotate ?? 0, p.maxSide), "pdfpage", p.quality ?? 0.9));
      } finally {
        page.cleanup();
      }
      ctx.progress((i + 1) / p.pages.length);
    }
    return out;
  });
}

/** Asked before a picture takes the place of a page: fails when something on it can't be drawn, which would be gone then. Small: every picture and font is read all the same. */
async function whole(p: PdfFile & { page: number }): Promise<null> {
  return withPdf(p, async (doc) => {
    const page = await doc.getPage(p.page + 1);
    try {
      await drawPage(page, 0, 400);
      if (await leftOut(page)) throw new EngineFailure("unsupported_image", `page ${p.page + 1} has a picture or a font that can't be read`);
      return null;
    } finally {
      page.cleanup();
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Whole files
// ---------------------------------------------------------------------------------------------

interface SavedPdf {
  uri: string;
  bytes: number;
}
const save = async (name: string, bytes: Uint8Array): Promise<SavedPdf> => ({ uri: await writeOut(name, "pdf", bytes), bytes: bytes.length });

export type CompressedPdf = SavedPdf & Pick<CompressResult, "achieved" | "reasonCode" | "suggestionCodes" | "dpi" | "quality">;

async function compress(p: { uri: string; target: CompressTarget; name?: string }, ctx: TaskContext): Promise<CompressedPdf> {
  const rasterizer = createPdfjsRasterizer({ maxPixels: 16_000_000 });
  try {
    const { pdf, bytes: _size, reason: _reason, suggestions: _words, ...rest } = await compressPdf(await readBytes(p.uri), p.target, {
      codec: createCanvasCodec(),
      rasterizer,
      onProgress: (f) => ctx.progress(f),
      checkpoint: () => checkpoint(ctx),
    });
    return { ...(await save(p.name ?? "compressed", pdf)), ...rest };
  } finally {
    await rasterizer.dispose();
  }
}

export const pdfTasks = {
  "pdf.compose": compose,
  "pdf.info": info,
  "pdf.meta": meta,
  "pdf.same": async (p: { uri: string; as: string }) => samePages(await readBytes(p.uri), await readBytes(p.as)),
  "pdf.text": text,
  "pdf.render": render,
  "pdf.whole": whole,
  "pdf.compress": compress,
  "pdf.encrypt": async (p: { uri: string; password: string; name?: string }) => save(p.name ?? "locked", await encryptPdf(await readBytes(p.uri), { userPassword: p.password })),
  "pdf.decrypt": async (p: { uri: string; password: string; name?: string }) => save(p.name ?? "unlocked", await decryptPdf(await readBytes(p.uri), p.password)),
  "text.pages": textPages,
} satisfies Record<string, Task<never, unknown>>;

export type PdfTasks = typeof pdfTasks;
