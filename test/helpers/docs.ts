/**
 * A library in memory with a pretend engine. Pictures are short texts that say how they were made
 * ("turn(a,90)"), a PDF is "%PDF-" and a list of its pages, so tests can say what a file must show.
 */
import type { DocumentMeta } from "@freedomscan/schema";
import { basicMeta } from "../../src/lib/basic-meta.ts";
import type { ComposeJob, DocEngine, EnginePicture } from "../../src/lib/library/doc-engine.ts";
import { DocService } from "../../src/lib/library/doc-service.ts";
import { MemoryFileStore } from "../../src/lib/library/files.ts";
import { ensureFolder, type FolderNamer } from "../../src/lib/library/folders.ts";
import { MemoryLibraryRepository } from "../../src/lib/library/memory.ts";
import { visibleText } from "../../src/lib/library/page-geometry.ts";
import { DocsError, type NewPage, type OcrApi, type PageOcr } from "../../src/lib/library/pages.ts";
import type { LibraryRepository } from "../../src/lib/library/types.ts";

export const namer: FolderNamer = { folder: (k) => ({ finance: "Finance", finance_receipts: "Receipts", inbox: "Inbox", ids: "IDs" })[k as string] ?? k };

const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const bytes = (s: string) => new TextEncoder().encode(s);

export interface FakePdf {
  pages: string[];
  /** The file's own text, page by page. */
  text?: string[];
  title?: string;
  password?: string;
  meta?: DocumentMeta;
  words?: string[];
  /** What the file carries beside its pages: attachments, data behind a form. */
  attached?: string[];
  /** Fields of a form by name, and the page each of them is on. */
  fields?: Record<string, { page: number; value: string | boolean }>;
}
export const pdfBytes = (p: FakePdf): Uint8Array => bytes(`%PDF-${JSON.stringify(p)}`);
export const parsePdf = (b: Uint8Array): FakePdf => JSON.parse(utf8(b).slice(5)) as FakePdf;

/** One word per page is enough: it fills the upper half. */
export const ocrOf = (text: string, from: "ocr" | "pdf" = "ocr"): PageOcr => ({ from, text, words: text ? [{ text, box: [0.1, 0.1, 0.9, 0.4] }] : [] });

/** What the engine needs of a library: its files, and a place for what it makes. */
export interface EngineFiles {
  readonly rootUri: string;
  readonly outside: { get(uri: string): Uint8Array | undefined; set(uri: string, data: Uint8Array): unknown; delete(uri: string): unknown };
  read(rel: string): Promise<Uint8Array>;
  /** Start of the addresses of what the engine makes. */
  readonly cache?: string;
}

export class FakeEngine implements DocEngine {
  readonly calls: string[] = [];
  /** Set to hold every build until it resolves. */
  gate: Promise<void> | null = null;
  fail: Error | null = null;
  private n = 0;

  constructor(private readonly files: EngineFiles) {}

  count(call: string): number {
    return this.calls.filter((c) => c === call).length;
  }

  private async get(uri: string): Promise<Uint8Array> {
    const out = this.files.outside.get(uri);
    if (out) return out;
    if (!uri.startsWith(`${this.files.rootUri}/`)) throw new Error(`ENOENT ${uri}`);
    return this.files.read(uri.slice(this.files.rootUri.length + 1));
  }
  private async show(uri: string): Promise<string> {
    return utf8(await this.get(uri));
  }
  put(content: string | Uint8Array, ext = "jpg"): string {
    const uri = `${this.files.cache ?? "cache:///"}e${++this.n}.${ext}`;
    this.files.outside.set(uri, typeof content === "string" ? bytes(content) : content);
    return uri;
  }
  private picture(content: string, width: number, height: number): EnginePicture {
    return { uri: this.put(content), width, height, thumbUri: this.put(`small(${content})`) };
  }
  private async pdf(uri: string): Promise<FakePdf> {
    const b = await this.get(uri);
    if (utf8(b.subarray(0, 5)) !== "%PDF-") throw new DocsError("damaged", "not a PDF");
    const p = parsePdf(b);
    if (p.password) throw new DocsError("encrypted", "locked");
    return p;
  }

  async compose(job: ComposeJob) {
    this.calls.push("compose");
    await this.gate;
    if (this.fail) throw this.fail;
    const pages: string[] = [];
    const words: string[] = [];
    const texts: string[] = [];
    for (const p of job.pages) {
      if ("copy" in p) {
        const from = (await this.pdf(job.sources[p.source ?? 0]!)).pages[p.copy]!;
        pages.push(`${from}${p.rotate ? ` turned ${p.rotate}` : ""}${p.paint ? ` with ${p.paint.layers.map((l) => l.id).join("+")}` : ""}`);
      } else pages.push(await this.show(p.image));
      const read = p.text ? visibleText(JSON.parse(await this.show(p.text.uri)) as PageOcr, p.text.turn, p.text.hidden ?? [], 1000, 1414) : null;
      texts.push(read?.text ?? "");
      words.push(read && (read.from === "ocr" || !("copy" in p)) ? read.words.map((w) => w.text).join(" ") : "");
    }
    // As the real one: the first PDF is written on, with everything in it; of the others only pages are taken.
    const first = job.sources[0] ? await this.pdf(job.sources[0]) : undefined;
    const attached = job.pagesOnly ? undefined : first?.attached;
    const file = pdfBytes({ pages, title: job.title, meta: job.meta, words, ...(attached ? { attached } : {}), ...(first?.fields ? { fields: first.fields } : {}) });
    return { uri: this.put(file, "pdf"), bytes: file.length, text: texts.filter(Boolean).join("\n\n") };
  }
  async pdfInfo(uri: string) {
    const p = await this.pdf(uri);
    return { pages: p.pages.map(() => ({ widthPt: 595, heightPt: 842 })), ...(p.title ? { title: p.title } : {}), ...(p.fields ? { fillable: true } : {}) };
  }
  async decrypt(uri: string, password: string) {
    const { password: right, ...open } = parsePdf(await this.get(uri));
    if (password !== right) throw new DocsError("wrong_password", "wrong");
    const file = pdfBytes(open);
    return { uri: this.put(file, "pdf"), bytes: file.length };
  }
  async encrypt(uri: string, password: string) {
    const file = pdfBytes({ ...(await this.pdf(uri)), password });
    return { uri: this.put(file, "pdf"), bytes: file.length };
  }
  async drawPdf(uri: string, pages: { page: number; rotate?: number }[]) {
    this.calls.push(...pages.map(() => "draw"));
    const p = await this.pdf(uri);
    return pages.map((x) => (x.rotate === 90 || x.rotate === 270 ? this.picture(`drawn(${p.pages[x.page]},${x.rotate})`, 2400, 1697) : this.picture(`drawn(${p.pages[x.page]})`, 1697, 2400)));
  }
  async wholePage(uri: string, page: number) {
    this.calls.push("whole");
    if ((await this.pdf(uri)).pages[page]!.includes("unreadable")) throw new DocsError("undrawn", "a picture can't be read");
  }
  async fillForm(uri: string, values: Record<string, string | boolean>, { flat }: { flat: boolean }) {
    this.calls.push("fill");
    const p = await this.pdf(uri);
    const fields = { ...p.fields };
    for (const [name, value] of Object.entries(values)) {
      if (!fields[name]) throw new DocsError("failed", `no field ${name}`);
      fields[name] = { ...fields[name], value };
    }
    const on = (page: number) => Object.values(fields).filter((f) => f.page === page && f.value).map((f) => String(f.value));
    const { fields: _old, ...rest } = p;
    const pages = p.pages.map((x, i) => [x.split("|")[0]!, ...on(i)].join("|"));
    const text = p.text?.map((x, i) => (x ? [x.split("\n")[0]!, ...on(i)].join("\n") : x));
    const file = pdfBytes({ ...rest, pages, ...(text ? { text } : {}), ...(flat ? {} : { fields }) });
    return { uri: this.put(file, "pdf"), bytes: file.length };
  }
  async pdfText(uri: string, pages: number[]) {
    const p = await this.pdf(uri);
    return pages.map((n) => ocrOf(p.text?.[n] ?? "", "pdf"));
  }
  async layoutText(uri: string) {
    const text = await this.show(uri);
    return text.split("\f").map((t) => ({ ...this.picture(`text(${t})`, 1654, 2339), dpi: 200, words: ocrOf(t).words, text: t }));
  }
  async readImage(uri: string) {
    const what = await this.show(uri);
    if (what.includes("broken")) throw new DocsError("damaged", "no picture");
    return { uri, width: 1000, height: 1414, thumbUri: this.put(`small(${what})`) };
  }
  async thumbs(uris: string[]) {
    return Promise.all(uris.map(async (u) => ({ uri: this.put(`small(${await this.show(u)})`), width: 339, height: 480 })));
  }
  async burn(base: { uri: string; width: number; height: number }, paint: { layers: { id: string }[]; info: { page: number; pages: number } }) {
    return this.picture(`${await this.show(base.uri)}+${paint.layers.map((l) => l.id).join("+")}`, base.width, base.height);
  }
  async turn(uri: string, degrees: number) {
    return { uri: this.put(`turn(${await this.show(uri)},${degrees})`), width: 1, height: 1 };
  }
  async renderPage(input: Parameters<DocEngine["renderPage"]>[0]) {
    const pic = this.picture(`page of ${await this.show(input.page.fullUri ?? "")}, ${[input.page.forReading ? "to read" : input.page.filter, ...(input.page.fixes ?? [])].join(" + ")}`, 1500, 2000);
    return { ...input.page, full: { ...pic, dpi: 180, blank: null, key: "" } };
  }
  discard(uri: string) {
    this.files.outside.delete(uri);
  }
}

export interface TestLibrary {
  repo: LibraryRepository;
  files: MemoryFileStore;
  engine: FakeEngine;
  docs: DocService;
  /** A page whose picture is called `name`. */
  page(name: string, more?: Partial<NewPage>): NewPage;
  /** What a library file or a picture of a page shows. */
  show(path: string): Promise<string>;
  /** The document's PDF as it lies in its folder. */
  pdf(docId: string): Promise<FakePdf>;
  /** The app was closed and starts again on the same files. */
  restart(): TestLibrary;
  /** Everything in the background is done. */
  quiet(): Promise<void>;
}

export function testLibrary(opts: { repo?: LibraryRepository; files?: MemoryFileStore; ocr?: OcrApi; quietMs?: number; now?: () => Date } = {}): TestLibrary {
  const repo = opts.repo ?? new MemoryLibraryRepository();
  const files = opts.files ?? new MemoryFileStore();
  const engine = new FakeEngine(files);
  const docs = new DocService({
    repo,
    files,
    engine,
    author: { kind: "device", device: "test" },
    newMeta: (d) => basicMeta({ ...d, region: "intl-us", device: "test" }),
    inbox: () => ensureFolder(repo, files, "inbox", namer, { year: 2026 }),
    quietMs: opts.quietMs ?? 5,
    ...(opts.now ? { now: opts.now } : {}),
  });
  if (opts.ocr) docs.setOcr(opts.ocr);
  const show = async (path: string) => utf8(await files.read(path));
  return {
    repo,
    files,
    engine,
    docs,
    page: (name, more = {}) => ({ uri: engine.put(name), width: 1000, height: 1414, ...more }),
    show,
    pdf: async (id) => {
      const d = (await repo.getDocument(id))!;
      return parsePdf(await files.read(`${d.folderPath}/${d.fileName}`));
    },
    restart: () => {
      docs.close();
      return testLibrary({ ...opts, repo, files });
    },
    quiet: () => docs.background.queue.drained(),
  };
}
