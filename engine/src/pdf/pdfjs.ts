/**
 * pdf.js inside the engine's own workers. Its parser runs on the same thread (we are off the page
 * already), draws on OffscreenCanvas, and reads character maps, standard fonts and decoders from one
 * data file (`assets/engine/pdfdata.bin`, see `engine/build.mjs`) when a PDF needs them.
 */
import "./as-page.ts";
// @ts-ignore TS7016: no typings for this entry; it only leaves `globalThis.pdfjsWorker`.
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import "./as-worker.ts";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { openWithPdfjs, setPdfjs, type PdfjsModule } from "@freedomscan/pdf/pdfjs";
import { hostIo, makeCanvas, readBytes } from "../runtime.ts";

// ---------------------------------------------------------------------------------------------
// What pdf.js asks its host for
// ---------------------------------------------------------------------------------------------

interface DataFile {
  index: Record<string, [offset: number, length: number]>;
  bytes: Uint8Array;
}
let dataFile: Promise<DataFile> | null = null;

/** Four bytes: length of the index (JSON), then the index, then the files one after another. */
function openData(): Promise<DataFile> {
  dataFile ??= (async () => {
    const all = await readBytes((await hostIo().ask("asset", { name: "pdfdata" })) as string);
    const n = new DataView(all.buffer, all.byteOffset, 4).getUint32(0, true);
    return { index: JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + n))) as DataFile["index"], bytes: all.subarray(4 + n) };
  })();
  dataFile.catch(() => (dataFile = null));
  return dataFile;
}

class DataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const { index, bytes } = await openData();
    const at = index[filename];
    if (!at) throw new Error(`pdf.js asks for ${filename}, which is not in the data file`);
    return bytes.slice(at[0], at[0] + at[1]);
  }
}

interface CanvasPair {
  canvas: OffscreenCanvas | null;
  context: OffscreenCanvasRenderingContext2D | null;
}

class CanvasFactory {
  create(width: number, height: number): CanvasPair {
    const canvas = makeCanvas(Math.max(1, width), Math.max(1, height));
    return { canvas, context: canvas.getContext("2d", { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null };
  }
  reset(pair: CanvasPair, width: number, height: number): void {
    if (!pair.canvas) return;
    pair.canvas.width = Math.max(1, width);
    pair.canvas.height = Math.max(1, height);
  }
  /** Gives the pixels back at once. */
  destroy(pair: CanvasPair): void {
    if (pair.canvas) pair.canvas.width = pair.canvas.height = 0;
    pair.canvas = null;
    pair.context = null;
  }
  getNoAlphaContext(canvas: OffscreenCanvas): unknown {
    return canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  }
}

/** SVG filters need a page; pdf.js has the same effects in plain code for places without them. */
class FilterFactory {
  addFilter(): string {
    return "none";
  }
  addHCMFilter(): string {
    return "none";
  }
  addAlphaFilter(): string {
    return "none";
  }
  addLuminosityFilter(): string {
    return "none";
  }
  addKnockoutFilter(): string {
    return "none";
  }
  addHighlightHCMFilter(): string {
    return "none";
  }
  addSelectionHCMFilter(): string {
    return "none";
  }
  addSelectionFilter(): string {
    return "none";
  }
  createSelectionStyle(): null {
    return null;
  }
  destroy(): void {}
}

const fonts = (globalThis as { fonts?: unknown }).fonts ?? (globalThis as { document?: { fonts?: unknown } }).document?.fonts;

setPdfjs({
  loader: () => Promise.resolve(pdfjs as unknown as PdfjsModule),
  // Only prefixes: `DataFactory` looks at the file name.
  cMapUrl: "fs:/cmaps/",
  standardFontDataUrl: "fs:/fonts/",
  wasmUrl: "fs:/wasm/",
  params: {
    CanvasFactory,
    FilterFactory,
    BinaryDataFactory: DataFactory,
    // Loads the fonts of a file into this thread; without the font API glyphs are drawn as paths.
    ownerDocument: { fonts },
    disableFontFace: !fonts,
    // Text in a font the file does not carry: our own standard fonts, and the phone's for Chinese.
    useSystemFonts: false,
    useWorkerFetch: false,
    disableWorkerRendering: true,
  },
});

// ---------------------------------------------------------------------------------------------
// Open documents
// ---------------------------------------------------------------------------------------------

/** Pages are asked for one by one: the last file stays open for a moment. */
const KEEP_MS = 20_000;
let open: { key: string; doc: Promise<PDFDocumentProxy>; users: number; timer?: ReturnType<typeof setTimeout> } | null = null;

const shut = (doc: Promise<PDFDocumentProxy>): void => void doc.then((d) => d.loadingTask.destroy()).catch(() => undefined);

/** A library PDF keeps its name when it is built again, so the name alone doesn't say which file is open. */
const stampOf = (uri: string): Promise<string> => hostIo().ask("file.stamp", { uri }).then(String, () => String(Math.random()));

export async function withPdf<T>(file: { uri: string; password?: string }, use: (doc: PDFDocumentProxy) => Promise<T>): Promise<T> {
  const key = [file.uri, await stampOf(file.uri), file.password ?? ""].join("\n");
  let mine = open?.key === key ? open : null;
  if (!mine) {
    const doc = readBytes(file.uri).then((b) => openWithPdfjs(b, { own: true, ...(file.password !== undefined ? { password: file.password } : {}) }));
    mine = { key, doc, users: 0 };
    if (open) {
      clearTimeout(open.timer);
      // Someone still draws from it: closed when that is done.
      if (open.users === 0) shut(open.doc);
    }
    open = mine;
  }
  clearTimeout(mine.timer);
  mine.users++;
  let failed = false;
  try {
    return await use(await mine.doc);
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    mine.users--;
    if (mine.users === 0) {
      const done = mine;
      const close = () => {
        if (open === done) open = null;
        shut(done.doc);
      };
      if (open !== done || failed) close();
      else done.timer = setTimeout(() => done.users === 0 && close(), KEEP_MS);
    }
  }
}
