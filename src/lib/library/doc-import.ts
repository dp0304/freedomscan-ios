/** Files from outside → documents: PDF, pictures, plain text and Markdown. */
import { SYSTEM_SUBDIRS } from "@freedomscan/schema";
import { shortId } from "../ids.ts";
import type { DocService, PageSeed } from "./doc-service.ts";
import type { ImportFile, ImportOptions } from "./docs-api.ts";
import { DocsError } from "./pages.ts";
import type { DocumentRecord } from "./types.ts";

export type ImportKind = "pdf" | "image" | "text" | "markdown";

const ascii = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));

/** What a file is: by its first bytes, for text by name or type. Null: nothing we read. */
export function importKind(head: Uint8Array, name: string, mime?: string | null): ImportKind | null {
  // Some PDFs carry a few bytes of rubbish in front.
  if (ascii(head, 0, Math.min(1024, head.length)).includes("%PDF-")) return "pdf";
  const [a, b, c, d] = head;
  const picture =
    (a === 0xff && b === 0xd8) ||
    (a === 0x89 && b === 0x50) ||
    ascii(head, 0, 4) === "GIF8" ||
    (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP") ||
    (ascii(head, 0, 2) === "BM" && /\.bmp$/i.test(name)) ||
    (a === 0x49 && b === 0x49 && c === 0x2a && d === 0) ||
    (a === 0x4d && b === 0x4d && c === 0 && d === 0x2a) ||
    /^ftyp(heic|heix|heim|heis|hevc|mif1|msf1|avif)/.test(ascii(head, 4, 12));
  if (picture) return "image";
  const m = (mime ?? "").toLowerCase();
  if (/\.(md|markdown)$/i.test(name) || m.includes("markdown")) return "markdown";
  if (/\.(txt|text|log|csv)$/i.test(name) || m === "text/plain" || m === "text/csv") return "text";
  // Named or declared a picture, in a format we don't know by its bytes: the decoder decides.
  return m.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif)$/i.test(name) ? "image" : null;
}

export const titleOf = (name: string): string => name.replace(/\.[a-z0-9]{1,9}$/i, "").trim() || name;

function docsError(e: unknown, file: ImportFile): DocsError {
  if (e instanceof DocsError) return e.detail ? e : new DocsError(e.code, e.message, file.name);
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  return new DocsError(code === "bad_image" ? "unsupported" : "failed", message, file.name);
}

/** The PDF without a password; asks for it as long as the user keeps trying. `made`: files to throw away afterwards. */
async function openPdf(s: DocService, uri: string, file: ImportFile, opts: ImportOptions, made: Set<string>): Promise<{ uri: string; info: Awaited<ReturnType<DocService["deps"]["engine"]["pdfInfo"]>> }> {
  const { engine } = s.deps;
  try {
    return { uri, info: await engine.pdfInfo(uri) };
  } catch (e) {
    if (!(e instanceof DocsError) || e.code !== "encrypted" || !opts.password) throw e;
  }
  for (let retry = false; ; retry = true) {
    const password = await opts.password(file, retry);
    if (password === null) throw new DocsError("cancelled", "no password", file.name);
    try {
      const open = await engine.decrypt(uri, password);
      made.add(open.uri);
      return { uri: open.uri, info: await engine.pdfInfo(open.uri) };
    } catch (e) {
      if (!(e instanceof DocsError) || e.code !== "wrong_password") throw e;
    }
  }
}

/** `forms` gets the PDFs that have fields to be filled in. */
async function pagesOf(s: DocService, uri: string, kind: ImportKind, file: ImportFile, opts: ImportOptions, made: Set<string>, forms: Set<string>): Promise<PageSeed[]> {
  const { engine } = s.deps;
  switch (kind) {
    case "pdf": {
      const pdf = await openPdf(s, uri, file, opts, made);
      if (pdf.info.fillable) forms.add(pdf.uri);
      // Two units per point: page sizes in the state are pixels at 144 dpi until a page is drawn.
      return pdf.info.pages.map((p, i) => ({ uri: "", width: Math.max(1, Math.round(p.widthPt * 2)), height: Math.max(1, Math.round(p.heightPt * 2)), dpi: 144, pdfPage: i, pdfUri: pdf.uri }));
    }
    case "image": {
      const pic = await engine.readImage(uri, titleOf(file.name));
      for (const u of [pic.uri, pic.thumbUri, pic.photo]) if (u && u !== uri) made.add(u);
      return [{ uri: pic.uri, width: pic.width, height: pic.height, thumbUri: pic.thumbUri, photo: { uri: pic.photo ?? pic.uri, width: pic.width, height: pic.height } }];
    }
    case "text":
    case "markdown": {
      const pages = await engine.layoutText(uri, { title: titleOf(file.name), markdown: kind === "markdown" });
      for (const p of pages) made.add(p.uri).add(p.thumbUri);
      return pages.map((p) => ({ uri: p.uri, width: p.width, height: p.height, dpi: p.dpi, thumbUri: p.thumbUri, ocr: { from: "ocr", text: p.text, words: p.words, confidence: 1 } }));
    }
  }
}

export async function importFiles(s: DocService, files: ImportFile[], opts: ImportOptions): Promise<DocumentRecord[]> {
  const folder = opts.folder ?? (await s.deps.inbox());
  const temp: string[] = [];
  /** What the engine wrote on the way, above all PDFs without their password: the library has its own copies. */
  const made = new Set<string>();
  const out: DocumentRecord[] = [];
  const forms = new Set<string>();
  const together: PageSeed[] = [];
  let first: DocsError | null = null;

  const make = async (pages: PageSeed[], title: string, original: string): Promise<void> => {
    const meta = s.deps.newMeta({ title, type: "other", source: "import", sensitive: false, pages: pages.length, originalFileName: original });
    const res = await s.create({ meta, fileName: title, folder, pages, needsReview: false, mode: pages.some((p) => p.pdfUri && forms.has(p.pdfUri)) ? "form" : null });
    // The first page at once, so that lists have a picture; the others follow in the background.
    if (pages[0]!.uri === "") {
      const state = await s.state(res.record.id);
      await s.background.draw(res.record.id, [state.pages[0]!.key], true).catch(() => undefined);
    }
    out.push(res.record);
  };

  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      if (opts.signal?.aborted) throw new DocsError("cancelled", "cancelled");
      opts.onProgress?.({ file: i, files: files.length, name: file.name });
      try {
        // Pickers hand out content uris that only the file system module can read.
        const ext = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1]?.toLowerCase() ?? "bin";
        const path = `${SYSTEM_SUBDIRS.tmp}/${shortId()}.${ext}`;
        temp.push(path);
        await s.deps.files.adopt(file.uri, path);
        const kind = importKind(await s.deps.files.head(path, 1024), file.name, file.mime);
        if (!kind) throw new DocsError("unsupported", "this kind of file can't be imported", file.name);
        const pages = await pagesOf(s, s.uri(path), kind, file, opts, made, forms);
        if (pages.length === 0) throw new DocsError("damaged", "the file has no pages", file.name);
        if (opts.asOne) together.push(...pages);
        else await make(pages, titleOf(file.name), file.name);
      } catch (e) {
        const err = docsError(e, file);
        if (opts.onError) opts.onError(file, err);
        else first ??= err;
      }
    }
    if (together.length > 0) await make(together, opts.title ?? titleOf(files[0]!.name), files[0]!.name);
  } finally {
    for (const uri of made) s.deps.engine.discard?.(uri);
    for (const path of temp) await s.deps.files.remove(path).catch(() => undefined);
  }
  if (first) throw first;
  return out;
}
