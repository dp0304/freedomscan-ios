/**
 * Documents as editable pages: `DocsApi` over the library, the engine and the background work.
 * Platform-free; `src/native/docs.ts` binds it to the device. See `docs-api.ts` for what the calls
 * promise, `pages.ts` for what is stored, `doc-core.ts` for how an edit is made and
 * `doc-background.ts` for what follows it.
 */
import { DocumentMeta as DocumentMetaSchema, type DocumentMeta, type VersionInfo } from "@freedomscan/schema";
import { newId } from "../ids.ts";
import { safeFileName } from "../pipeline/document.ts";
import type { Rotation } from "../pipeline/plan.ts";
import { remindersFor } from "../reminders.ts";
import type { Rendered } from "../session.ts";
import { dayOf, isoDateTimeLocal } from "../time.ts";
import { DocBackground, DRAW_SIDE } from "./doc-background.ts";
import { DocCore, extOf, together, withSource, type DocServiceDeps, type NextPages, type Pins } from "./doc-core.ts";
import type { CreateInput, DocFile, DocsApi, FillForm, ImportFile, ImportOptions, PageTarget, ReplaceImage, SetLayers, StoredSessionPage } from "./docs-api.ts";
import { moveToTrash, pdfPathOf, planReminders, takenNames, uniqueName, type DocHooks, type SaveResult } from "./documents.ts";
import { joinPath } from "./files.ts";
import { renderOf, sessionOf } from "./from-photo.ts";
import { importFiles } from "./doc-import.ts";
import { turnJpeg } from "./jpeg-turn.ts";
import { addRotation, hides, recutLayers, turnLayers, visibleText, withHidden } from "./page-geometry.ts";
import {
  DocsError,
  pagesDir,
  pdfMode,
  type DocChange,
  type DocState,
  type DocStatus,
  type DocVersion,
  type NewPage,
  type OcrApi,
  type OcrRequest,
  type PageOcr,
  type PageRender,
  type PageState,
  type VersionNote,
} from "./pages.ts";
import type { PageStore } from "./page-store.ts";
import { finishWork, making } from "./place.ts";
import type { DocumentRecord, FolderRecord } from "./types.ts";
import { NAMES } from "./work-queue.ts";

/** A page to add, with the PDF it comes from when that is not the call's `source`. */
export type PageSeed = NewPage & { pdfUri?: string };

/** Resolution at which a picture without one fills an A4 sheet. */
const fitA4 = (width: number, height: number): number => Math.max(30, Math.round((Math.max(width, height) / 11.69) * 100) / 100);

/** What can be read on new pages, for the index until their PDF is built. */
const textOf = (pages: readonly NewPage[]): string =>
  pages.map((p) => (p.ocr ? visibleText(p.ocr, undefined, p.layers ?? [], p.width, p.height).text : "")).filter(Boolean).join("\n\n");

/** Nobody has edited them. A picture that was drawn meanwhile, or a text that was read, is no edit. */
const samePages = (was: readonly PageState[], now: readonly PageState[]): boolean =>
  was.length === now.length &&
  was.every((p, i) => {
    const q = now[i]!;
    return p.key === q.key && (p.image === "" || p.image === q.image) && (p.pdfRotate ?? 0) === (q.pdfRotate ?? 0) && JSON.stringify(p.layers) === JSON.stringify(q.layers);
  });

export class DocService implements DocsApi, DocHooks {
  readonly core: DocCore;
  readonly background: DocBackground;

  constructor(readonly deps: DocServiceDeps) {
    this.core = new DocCore(deps);
    this.background = new DocBackground(this.core);
  }

  /** At start, once: finish what the last run left. */
  resume(): Promise<number> {
    return this.background.resume();
  }

  close(): void {
    this.background.queue.close();
  }

  // Hooks for the functions in documents.ts --------------------------------------------------

  outdated = (docId: string): void => this.background.scheduleBuild(docId);
  forget = (docId: string): void => {
    this.background.forget(docId);
    this.core.holds.delete(docId);
    this.core.emit(docId, "pages", null);
    this.deps.gone?.(docId);
  };

  /** Sync put another file in the document's place: its pages are now those of that file. */
  replacedByPdf(docId: string): Promise<void> {
    return this.core.lock.run(docId, () => this.newPdf(docId));
  }

  /**
   * The same for whoever has the document's lock. `sameAs`: the version that had the very same pages; if they are
   * still here as they were then, they can be edited as before.
   */
  async newPdf(docId: string, sameAs: number | null = null): Promise<void> {
    const { store } = this.core;
    const doc = await this.deps.repo.getDocument(docId);
    const old = await store.stored(docId);
    const same = old !== null && old.version === sameAs;
    // (Pages that are not behind the index have followed already.)
    if (doc && old && old.version < doc.versionNumber) {
      if (same) {
        await store.goOn(doc, old);
        await this.core.rememberVersion(doc);
      } else await store.startOver(doc, old);
    }
    this.core.emit(docId, "pages", doc && (await store.load(doc)).state);
    this.deps.changed?.();
    if (!same) await this.background.received(docId);
  }

  // Read ---------------------------------------------------------------------------------------

  uri(path: string): string {
    return this.deps.files.uri(path);
  }

  async state(docId: string): Promise<DocState> {
    return (await this.core.store.load(await this.core.look(docId))).state;
  }

  private async page(docId: string, key: string): Promise<{ state: DocState; page: PageState }> {
    const state = await this.state(docId);
    const page = state.pages.find((p) => p.key === key);
    if (!page) throw new DocsError("not_found", `page not found: ${key}`);
    return { state, page };
  }

  async ensurePageImage(docId: string, key: string): Promise<Rendered> {
    let { page } = await this.page(docId, key);
    if (page.image === "") {
      await this.background.draw(docId, [key], true);
      ({ page } = await this.page(docId, key));
      if (page.image === "") throw new DocsError("damaged", "the page could not be drawn");
    }
    return { uri: this.uri(page.image), width: page.width, height: page.height };
  }

  async ensurePdf(docId: string): Promise<DocFile> {
    const { repo, files } = this.deps;
    let doc = await this.core.must(docId);
    if (doc.fileStatus === "ready" && !(await files.exists(pdfPathOf(doc)))) {
      // On its way to another place; or somebody removed the file, and the pages are still here.
      doc = await this.core.lock.run(docId, async () => {
        await finishWork(repo, files, docId);
        const now = await this.core.must(docId);
        if (now.fileStatus !== "ready" || now.trashedAt || (await files.exists(pdfPathOf(now)))) return now;
        const again: DocumentRecord = { ...now, fileStatus: "pending_pdf" };
        await repo.upsertDocument(again);
        return again;
      });
    }
    if (doc.fileStatus !== "ready") {
      await this.background.build(docId, true);
      doc = await this.core.must(docId);
    }
    const path = pdfPathOf(doc);
    return { uri: this.uri(path), name: doc.fileName, bytes: await this.deps.files.size(path) };
  }

  async settle(): Promise<void> {
    for (const doc of await this.deps.repo.listDocuments({ fileStatus: "pending_pdf" })) {
      if (!this.core.holds.has(doc.id)) await this.background.build(doc.id, true).catch(() => undefined);
    }
  }

  async pageText(docId: string, key: string, { urgent = true }: { urgent?: boolean } = {}): Promise<PageOcr> {
    const { page } = await this.page(docId, key);
    let ocr = page.ocr ? await this.core.store.readOcr(page.ocr) : null;
    let turn = page.ocr ? page.ocrTurn : undefined;
    if (!ocr) {
      ocr = await this.background.readPage(docId, page, urgent, true);
      turn = undefined;
      // The PDF gets the words once the others are read too, or on its own.
      await this.background.follow(docId, await this.state(docId));
    }
    return visibleText(ocr, turn, page.layers, page.width, page.height);
  }

  onChange(docId: string, fn: (e: DocChange) => void): () => void {
    return this.core.listen(docId, fn);
  }

  status(docId: string): DocStatus {
    return this.background.status(docId);
  }

  setOcr(api: OcrApi | null): void {
    this.background.setOcr(api);
  }

  readFor(script: string, docId?: string): Promise<void> {
    return this.background.readFor(script, docId);
  }

  unknownScripts(): Promise<Record<string, number>> {
    return this.background.unknownScripts();
  }

  // New documents ------------------------------------------------------------------------------

  /** Copy the files of new pages into the document's folder and burn their layers. */
  async seed(seeds: readonly PageSeed[], pins: Pins, info: { title: string; date: string; before: number; total: number }, source?: string): Promise<PageState[]> {
    const taken = new Map<string, Promise<string>>();
    // The halves of a book spread share their photo; pages of one PDF share the file.
    const take = (uri: string, ext?: string): Promise<string> => {
      const known = taken.get(uri);
      if (known) return known;
      const p = pins.take(uri, ext ? { ext } : {});
      taken.set(uri, p);
      return p;
    };
    const needThumb = seeds.filter((s) => s.uri && !s.thumbUri && !(s.layers && s.layers.length > 0));
    const made = needThumb.length > 0 ? await this.deps.engine.thumbs(needThumb.map((s) => s.uri)) : [];
    const thumbs = new Map(needThumb.map((s, i) => [s, made[i]?.uri]));
    return together(
      seeds.map(async (s, i): Promise<PageState> => {
        const assets: Record<string, string> = {};
        for (const [k, uri] of Object.entries(s.assets ?? {})) assets[k] = await take(uri, extOf(uri));
        const image = s.uri ? await take(s.uri) : "";
        const thumbUri = s.thumbUri ?? thumbs.get(s);
        const madeHere = thumbs.has(s);
        const pdf = s.pdfPage !== undefined ? (s.pdfUri ?? source) : undefined;
        const page: PageState = {
          key: newId(this.core.now()),
          image,
          thumb: thumbUri ? await pins.take(thumbUri, { move: madeHere }) : image,
          width: s.width,
          height: s.height,
          dpi: s.dpi ?? fitA4(s.width, s.height),
          photo: s.photo ? { file: await take(s.photo.uri), width: s.photo.width, height: s.photo.height } : null,
          render: s.render ?? null,
          base: null,
          layers: s.layers ?? [],
          assets,
          ocr: s.ocr ? await this.writeOcr(s.ocr, pins) : null,
          ...(pdf ? { pdfPage: s.pdfPage!, pdfSource: await take(pdf, "pdf") } : {}),
        };
        if (page.layers.length === 0) return page;
        const stamp = page.pdfPage !== undefined && !page.layers.some(hides);
        return this.core.burn({ ...page, ...(stamp ? { overlayOnly: true } : {}) }, { title: info.title, page: info.before + i + 1, pages: info.total, date: info.date }, pins);
      }),
    );
  }

  private async writeOcr(ocr: PageOcr, pins: Pins): Promise<string> {
    const path = pins.file("json");
    await this.deps.files.write(path, JSON.stringify(ocr));
    return path;
  }

  /** Makes a new document: when it doesn't get into the index, none of its files stays. */
  private making<T>(id: string, make: (pins: Pins) => Promise<T>): Promise<T> {
    return making(this.deps.repo, this.deps.files, id, async () => {
      const pins = this.core.pins(id);
      try {
        return await make(pins);
      } finally {
        pins.release();
      }
    });
  }

  async create(input: CreateInput): Promise<SaveResult> {
    if (input.pages.length === 0) throw new DocsError("last_page", "a document needs at least one page");
    return this.making(input.meta.id, async (pins) => {
      const date = dayOf(input.meta.documentDate ?? input.meta.capturedAt);
      const info = { title: input.meta.title, date: this.deps.formatDate?.(date) ?? date, before: 0, total: input.pages.length };
      const pages = await this.seed(input.pages, pins, info, input.source);
      return this.createFrom({ ...input, text: input.text ?? textOf(input.pages) }, { pages });
    });
  }

  /** A new document from pages whose files already lie in its folder. Inside `making`. */
  private async createFrom(input: Omit<CreateInput, "pages" | "source"> & { text: string }, next: NextPages): Promise<SaveResult> {
    const { repo, files } = this.deps;
    const now = this.core.now();
    const stamp = isoDateTimeLocal(now);
    const settled = withSource(next.pages, next.source);
    const version: VersionInfo = { ...input.meta.version, createdAt: stamp };
    const state: DocState = {
      v: 1,
      rev: 1,
      version: version.number,
      updatedAt: stamp,
      backing: settled.backing,
      pages: settled.pages,
      ...(settled.source ? { source: settled.source } : {}),
    };
    const draft: DocumentMeta = {
      ...input.meta,
      folder: input.folder.path,
      tags: input.tags ?? input.meta.tags,
      sensitivity: input.folder.sensitive ? "sensitive" : input.meta.sensitivity,
      version,
    };
    draft.reminders = remindersFor(draft, now);
    const base: DocumentRecord = {
      id: draft.id,
      title: draft.title,
      fileName: "",
      folderId: input.folder.id,
      folderPath: input.folder.path,
      type: draft.type,
      mode: input.mode,
      documentDate: draft.documentDate ?? null,
      capturedAt: draft.capturedAt,
      updatedAt: stamp,
      pages: state.pages.length,
      sensitivity: draft.sensitivity,
      tags: draft.tags,
      needsReview: input.needsReview,
      versionNumber: version.number,
      sizeBytes: await this.weigh(state),
      fileStatus: "pending_pdf",
      syncState: "local",
      trashedAt: null,
      meta: draft,
      text: input.text,
    };
    let record = this.core.recordOf(base, state.pages, state, version);
    record = { ...record, meta: DocumentMetaSchema.parse({ ...record.meta, reminders: draft.reminders }) };

    // The pages first: an index entry never points to nothing. The first version is frozen at once.
    await this.core.store.save(state, record.id);
    await this.core.store.seal(state, record.id);
    await this.core.listThumb(record.id, state);
    // One at a time: two documents saved together must not get the same file name.
    const enter = (id: string): Promise<boolean> =>
      this.core.lock.run(NAMES, async () => {
        // As it is now: the folder may have been renamed or deleted since it was chosen.
        const folder = await repo.getFolder(id);
        if (!folder) return false;
        const fileName = uniqueName(`${safeFileName(input.fileName)}.pdf`, await takenNames(this.deps, folder.path));
        const sensitivity = folder.sensitive ? "sensitive" : record.sensitivity;
        record = { ...record, fileName, folderId: folder.id, folderPath: folder.path, sensitivity, meta: { ...record.meta, folder: folder.path, sensitivity } };
        await files.mkdirp(folder.path);
        await repo.upsertDocument(record);
        return true;
      });
    if (!(await enter(input.folder.id)) && !(await enter((await this.deps.inbox()).id))) throw new DocsError("failed", "no folder for the document");
    // It is saved. What can't be written from here on is made up for at the next start (`resume`).
    await this.core.store.writeHistory(record.id, [record.meta.version]).catch(() => undefined);
    const reminders = await planReminders(this.deps, record, now).catch(() => []);
    this.core.emit(record.id, "pages", state);
    this.deps.changed?.();
    await this.background.follow(record.id, state, Math.min(300, this.deps.quietMs ?? 300));
    return { record, pdfPath: joinPath(record.folderPath, record.fileName), reminders };
  }

  /** About the size of the PDF to come, until it is built. */
  private async weigh(state: DocState): Promise<number> {
    if (state.source) return this.deps.files.size(state.source);
    const sizes = await Promise.all(state.pages.map((p) => (p.image ? this.deps.files.size(p.image) : 0)));
    return sizes.reduce((a, b) => a + b, 0);
  }

  importFiles(files: ImportFile[], opts: ImportOptions = {}): Promise<DocumentRecord[]> {
    return importFiles(this, files, opts);
  }

  // Pages --------------------------------------------------------------------------------------

  /** Make the edit and start what follows it. */
  private async change(docId: string, fn: Parameters<DocCore["edit"]>[1], opts?: Parameters<DocCore["edit"]>[2]): Promise<DocState> {
    const state = await this.core.edit(docId, fn, opts);
    await this.background.follow(docId, state);
    return state;
  }

  insertPages(docId: string, at: number, pages: NewPage[], opts: { source?: string } = {}): Promise<DocState> {
    const addText = textOf(pages);
    return this.change(
      docId,
      async ({ doc, state, pins }) => {
        const i = Math.max(0, Math.min(state.pages.length, Math.round(at)));
        const info = this.core.infoFor(doc, i, state.pages.length + pages.length);
        const added = await this.seed(pages, pins, { title: info.title, date: info.date, before: i, total: info.pages }, opts.source);
        return { pages: [...state.pages.slice(0, i), ...added, ...state.pages.slice(i)], source: state.source };
      },
      { addText },
    );
  }

  removePages(docId: string, keys: string[]): Promise<DocState> {
    const gone = new Set(keys);
    return this.change(docId, async ({ state }) => ({ pages: state.pages.filter((p) => !gone.has(p.key)), source: state.source }));
  }

  orderPages(docId: string, keys: string[]): Promise<DocState> {
    return this.change(docId, async ({ state }) => {
      const byKey = new Map(state.pages.map((p) => [p.key, p]));
      const first = [...new Set(keys)].map((k) => byKey.get(k)).filter((p): p is PageState => p !== undefined);
      const named = new Set(first.map((p) => p.key));
      return { pages: [...first, ...state.pages.filter((p) => !named.has(p.key))], source: state.source };
    });
  }

  rotatePages(docId: string, keys: string[], degrees: 90 | 180 | 270): Promise<DocState> {
    const turned = new Set(keys);
    return this.change(docId, async ({ state, pins }) => {
      // One after the other: each picture is read into memory, and a document can have hundreds.
      const pages: PageState[] = [];
      for (const p of state.pages) pages.push(turned.has(p.key) ? await this.turnPage(p, degrees, pins) : p);
      return { pages, source: state.source };
    });
  }

  private async turnFile(path: string, degrees: Rotation, pins: Pins): Promise<string> {
    const { files, engine } = this.deps;
    const jpeg = /\.jpg$/i.test(path) ? turnJpeg(await files.read(path), degrees) : null;
    if (jpeg) {
      const out = pins.file("jpg");
      await files.write(out, jpeg);
      return out;
    }
    return pins.take((await engine.turn(files.uri(path), degrees)).uri, { move: true });
  }

  private async turnPage(p: PageState, degrees: 90 | 180 | 270, pins: Pins): Promise<PageState> {
    const quarter = degrees !== 180;
    const { stamped: _again, ...rest } = p;
    const image = p.image ? await this.turnFile(p.image, degrees, pins) : "";
    return {
      ...rest,
      image,
      thumb: p.thumb === p.image ? image : await this.turnFile(p.thumb, degrees, pins),
      base: p.base ? await this.turnFile(p.base, degrees, pins) : null,
      width: quarter ? p.height : p.width,
      height: quarter ? p.width : p.height,
      layers: turnLayers(p.layers, degrees, p.width, p.height),
      render: p.render ? { ...p.render, rotation: addRotation(p.render.rotation, degrees) } : null,
      ...(p.ocr ? { ocrTurn: addRotation(p.ocrTurn, degrees) } : {}),
      ...(p.pdfPage !== undefined ? { pdfRotate: addRotation(p.pdfRotate, degrees) } : {}),
    };
  }

  /** The page as a picture: it is no longer a page of the imported PDF. */
  private static asPicture(p: PageState): PageState {
    const { pdfPage: _a, pdfSource: _b, pdfRotate: _c, overlayOnly: _d, stamped: _e, ocrTurn: _f, excerpt: _g, ...rest } = p;
    return rest;
  }

  /** Before a page of a PDF becomes a picture for good. What can't be drawn on it would be gone then, white, and nobody would be told. */
  private async mustBeWhole(doc: DocumentRecord, state: DocState, at: number): Promise<void> {
    const p = state.pages[at]!;
    if (pdfMode(p) === "image") return;
    try {
      await this.deps.engine.wholePage(this.uri(this.core.sourceOf(doc, state, p)), p.pdfPage!);
    } catch (e) {
      throw e instanceof DocsError && e.code === "undrawn" ? new DocsError(e.code, e.message, String(at + 1)) : e;
    }
  }

  replaceImage(docId: string, key: string, input: ReplaceImage): Promise<DocState> {
    return this.change(docId, async ({ doc, state, pins }) => {
      const at = this.indexOf(state, key);
      const old = state.pages[at]!;
      await this.mustBeWhole(doc, state, at);
      const keep = Boolean(input.keepLayers) && old.layers.length > 0;
      const image = await pins.take(input.uri);
      const ocr = input.ocr ? await this.writeOcr(input.ocr, pins) : null;
      let page: PageState = {
        ...DocService.asPicture(old),
        image,
        thumb: image,
        width: input.width,
        height: input.height,
        dpi: input.dpi ?? (old.dpi * input.width) / old.width,
        base: null,
        layers: keep ? old.layers : [],
        assets: keep ? old.assets : {},
        render: input.render === undefined ? old.render : input.render,
        ocr,
        touched: input.render === undefined && old.render !== null ? true : (old.touched ?? false),
      };
      if (input.render) page = { ...page, touched: false };
      page = keep ? await this.core.burn(page, this.core.infoFor(doc, at, state.pages.length), pins) : await this.withThumb(page, pins);
      return { pages: state.pages.map((p, i) => (i === at ? page : p)), source: state.source };
    });
  }

  setPageText(docId: string, key: string, ocr: PageOcr): Promise<DocState> {
    return this.change(docId, async ({ state, pins }) => {
      const at = this.indexOf(state, key);
      // The text is that of the page as it lies now: what it was turned by since the last reading is in it.
      const { ocrTurn, ...old } = state.pages[at]!;
      const before = old.ocr && old.layers.some(hides) ? await this.core.store.readOcr(old.ocr) : null;
      const full = before ? withHidden(ocr, before, ocrTurn, old.layers, old.width, old.height) : ocr;
      const page: PageState = { ...old, ocr: await this.writeOcr(full, pins) };
      return { pages: state.pages.map((p, i) => (i === at ? page : p)), source: state.source };
    });
  }

  async readPageAgain(docId: string, key: string, opts: Pick<OcrRequest, "script" | "signal"> = {}): Promise<DocState> {
    const { page } = await this.page(docId, key);
    const { ocr } = await this.background.look(docId, page, { urgent: true, ...opts });
    opts.signal?.throwIfAborted();
    return this.change(docId, async ({ state, pins }) => {
      const at = this.indexOf(state, key);
      // Read from the page without its layers: what lies under a redaction is in it already, once.
      const { ocrTurn: _old, ...rest } = state.pages[at]!;
      const next: PageState = { ...rest, ocr: await this.writeOcr(ocr, pins) };
      return { pages: state.pages.map((p, i) => (i === at ? next : p)), source: state.source };
    });
  }

  private async withThumb(p: PageState, pins: Pins): Promise<PageState> {
    const [t] = await this.deps.engine.thumbs([this.uri(p.image)]);
    return t ? { ...p, thumb: await pins.take(t.uri, { move: true }) } : p;
  }

  private indexOf(state: DocState, key: string): number {
    const at = state.pages.findIndex((p) => p.key === key);
    if (at < 0) throw new DocsError("not_found", `page not found: ${key}`);
    return at;
  }

  replacePages(docId: string, pages: NewPage[], note: VersionNote = {}): Promise<DocState> {
    return this.change(
      docId,
      async ({ doc, state, pins }) => {
        await this.core.closeVersion(doc, state);
        const info = this.core.infoFor(doc, 0, pages.length);
        const made = await this.seed(pages, pins, { title: info.title, date: info.date, before: 0, total: pages.length });
        // The same pages in another look keep their keys (exam: original and blank).
        const same = made.length === state.pages.length;
        return { pages: same ? made.map((p, i) => ({ ...p, key: state.pages[i]!.key })) : made };
      },
      { note },
    );
  }

  async setLayers(docId: string, key: string, input: SetLayers): Promise<DocState> {
    // A PDF page needs its picture to put the layers on.
    await this.ensurePageImage(docId, key);
    return this.change(docId, async ({ doc, state, pins }) => {
      const at = this.indexOf(state, key);
      const old = state.pages[at]!;
      const base = old.base ?? old.image;
      const assets: Record<string, string> = {};
      for (const [k, uri] of Object.entries(input.assets)) {
        const known = Object.values(old.assets).find((path) => this.uri(path) === uri);
        assets[k] = known ?? (await pins.take(uri));
      }
      const { overlayOnly: _o, stamped: _s, ...plain } = old;
      let page: PageState = { ...plain, layers: input.layers, assets, base };
      if (input.layers.length === 0) page = await this.withThumb({ ...page, image: base, base: null, assets: {} }, pins);
      else {
        const stamp = old.pdfPage !== undefined && !input.layers.some(hides);
        if (!stamp) await this.mustBeWhole(doc, state, at);
        page = await this.core.burn({ ...page, ...(stamp ? { overlayOnly: true } : {}) }, this.core.infoFor(doc, at, state.pages.length), pins);
      }
      return { pages: state.pages.map((p, i) => (i === at ? page : p)), source: state.source };
    });
  }

  fillForm(docId: string, input: FillForm): Promise<DocState> {
    return this.change(docId, async ({ doc, state, pins }) => {
      const { engine } = this.deps;
      if (!state.source) throw new DocsError("unsupported", "the pages do not come from a PDF");
      const made = await engine.fillForm(this.uri(state.source), input.values, { flat: input.flat ?? false, name: `form-${docId}` });
      const source = await pins.take(made.uri, { move: true, ext: "pdf" });
      const shown = new Set(input.pages);
      const at = state.pages.flatMap((p, i) => (p.pdfPage !== undefined && !p.pdfSource && shown.has(p.pdfPage) ? [i] : []));
      const from = at.map((i) => state.pages[i]!);
      const pics = await engine.drawPdf(this.uri(source), from.map((p) => ({ page: p.pdfPage!, ...(p.pdfRotate ? { rotate: p.pdfRotate } : {}) })), { maxSide: DRAW_SIDE, urgent: true });
      // Its own text at once, so that the answers are found; a page that had to be read from its picture is read again.
      const texts = await engine.pdfText(this.uri(source), from.map((p) => p.pdfPage!)).catch(() => []);
      const pages = [...state.pages];
      for (const [n, i] of at.entries()) {
        const pic = pics[n];
        if (!pic) throw new DocsError("failed", "a filled page could not be drawn");
        const { ocrTurn: _turn, stamped: _stamped, ...old } = pages[i]!;
        const image = await pins.take(pic.uri, { move: true });
        const text = texts[n]?.words.length ? { ocr: await this.writeOcr(texts[n]!, pins), ...(old.pdfRotate ? { ocrTurn: old.pdfRotate } : {}) } : { ocr: null };
        const page: PageState = { ...old, image, thumb: await pins.take(pic.thumbUri, { move: true }), base: null, width: pic.width, height: pic.height, dpi: (old.dpi * pic.width) / old.width, ...text };
        pages[i] = page.layers.length > 0 ? await this.core.burn({ ...page, base: image }, this.core.infoFor(doc, i, state.pages.length), pins) : page;
      }
      return { pages, source };
    });
  }

  // Between documents --------------------------------------------------------------------------

  /**
   * Copies of pages for another document: new keys, own files. Under the lock of `fromDoc`, so none
   * of its files is cleaned up while it is copied.
   */
  private async clone(fromDoc: string, keys: readonly string[] | "all", toDoc: string, pins: Pins): Promise<PageState[]> {
    await this.core.look(fromDoc);
    return this.core.lock.run(fromDoc, async () => {
      const doc = await this.core.must(fromDoc);
      const { state } = await this.core.store.load(doc);
      const chosen = keys === "all" ? state.pages : keys.map((k) => state.pages[this.indexOf(state, k)]!);
      const copies = new Map<string, Promise<string>>();
      const copy = (path: string): Promise<string> => {
        if (fromDoc === toDoc && path.startsWith(`${pagesDir(toDoc)}/`)) return Promise.resolve(path);
        const known = copies.get(path);
        if (known) return known;
        const to = pins.file(extOf(path));
        const p = this.deps.files.copy(path, to).then(() => to);
        copies.set(path, p);
        return p;
      };
      return together(
        chosen.map(async (p): Promise<PageState> => {
          const assets: Record<string, string> = {};
          for (const [k, path] of Object.entries(p.assets)) assets[k] = await copy(path);
          return {
            ...p,
            key: newId(this.core.now()),
            image: p.image ? await copy(p.image) : "",
            thumb: p.thumb ? await copy(p.thumb) : "",
            base: p.base ? await copy(p.base) : null,
            photo: p.photo ? { ...p.photo, file: await copy(p.photo.file) } : null,
            ocr: p.ocr ? await copy(p.ocr) : null,
            assets,
            ...(p.pdfPage !== undefined ? { pdfSource: await copy(this.core.sourceOf(doc, state, p)) } : {}),
            ...(p.pdfPage !== undefined && chosen.length < state.pages.length ? { excerpt: true } : {}),
          };
        }),
      );
    });
  }

  private async newFrom(parts: { docId: string; keys: readonly string[] | "all" }[], title: string, folder: FolderRecord, text = ""): Promise<DocumentRecord> {
    const docs = await Promise.all(parts.map((p) => this.core.must(p.docId)));
    const types = new Set(docs.map((d) => d.type));
    const meta = this.deps.newMeta({
      title,
      type: types.size === 1 ? docs[0]!.type : "other",
      source: "import",
      sensitive: docs.some((d) => d.sensitivity === "sensitive"),
      pages: 0,
    });
    return this.making(meta.id, async (pins) => {
      const pages: PageState[] = [];
      for (const p of parts) pages.push(...(await this.clone(p.docId, p.keys, meta.id, pins)));
      const lang = docs.find((d) => d.meta.language)?.meta.language;
      const res = await this.createFrom(
        { meta: lang ? { ...meta, language: lang } : meta, fileName: title, folder, needsReview: false, mode: (docs[0]!.mode ?? null) as CreateInput["mode"], text },
        { pages },
      );
      return res.record;
    });
  }

  async copyPages(fromDoc: string, keys: string[], target: PageTarget): Promise<DocumentRecord> {
    if ("newTitle" in target) return this.newFrom([{ docId: fromDoc, keys }], target.newTitle, target.folder);
    const pins = this.core.pins(target.docId);
    try {
      const pages = await this.clone(fromDoc, keys, target.docId, pins);
      const sensitive = (await this.core.must(fromDoc)).sensitivity === "sensitive";
      await this.change(
        target.docId,
        async ({ state }) => {
          const i = Math.max(0, Math.min(state.pages.length, Math.round(target.at)));
          return { pages: [...state.pages.slice(0, i), ...pages, ...state.pages.slice(i)], source: state.source };
        },
        { sensitive },
      );
    } finally {
      pins.release();
    }
    return this.core.must(target.docId);
  }

  async movePages(fromDoc: string, keys: string[], target: PageTarget): Promise<DocumentRecord> {
    if ("docId" in target && target.docId === fromDoc) {
      const state = await this.state(fromDoc);
      const rest = state.pages.filter((p) => !keys.includes(p.key)).map((p) => p.key);
      const before = state.pages.slice(0, target.at).filter((p) => !keys.includes(p.key)).length;
      await this.orderPages(fromDoc, [...rest.slice(0, before), ...keys, ...rest.slice(before)]);
      return this.core.must(fromDoc);
    }
    const res = await this.copyPages(fromDoc, keys, target);
    const left = (await this.state(fromDoc)).pages.filter((p) => !keys.includes(p.key));
    // The copy is safe by now; a crash here leaves the pages in both documents, not in none.
    if (left.length === 0) await moveToTrash(fromDoc, { repo: this.deps.repo, files: this.deps.files, docs: this, ...(this.deps.now ? { now: this.deps.now } : {}) });
    else await this.removePages(fromDoc, keys);
    this.deps.changed?.();
    return res;
  }

  async split(docId: string, groups: string[][], opts: { titles?: string[]; folder?: FolderRecord } = {}): Promise<DocumentRecord[]> {
    const doc = await this.core.must(docId);
    const folder = opts.folder ?? (await this.deps.repo.getFolder(doc.folderId)) ?? (await this.deps.inbox());
    const out: DocumentRecord[] = [];
    for (let i = 0; i < groups.length; i++) {
      if (groups[i]!.length === 0) continue;
      out.push(await this.newFrom([{ docId, keys: groups[i]! }], opts.titles?.[i] || `${doc.title} ${i + 1}`, folder));
    }
    return out;
  }

  async merge(docIds: string[], opts: { title: string; folder: FolderRecord; keepOriginals: boolean }): Promise<DocumentRecord> {
    const docs = await Promise.all(docIds.map((id) => this.core.must(id)));
    const text = docs.map((d) => d.text).filter(Boolean).join("\n\n");
    const before = new Map<string, DocState>();
    for (const id of docIds) before.set(id, await this.state(id));
    const record = await this.newFrom(docIds.map((docId) => ({ docId, keys: "all" as const })), opts.title, opts.folder, text);
    if (!opts.keepOriginals) {
      for (const [id, was] of before) {
        // Changed while it was copied, maybe by a sync pass: the new document doesn't have that, so this one stays.
        if (!samePages(was.pages, (await this.state(id)).pages)) continue;
        await moveToTrash(id, { repo: this.deps.repo, files: this.deps.files, docs: this, ...(this.deps.now ? { now: this.deps.now } : {}) });
      }
      this.deps.changed?.();
    }
    return record;
  }

  async duplicate(docId: string, opts: { title?: string; folder?: FolderRecord } = {}): Promise<DocumentRecord> {
    const doc = await this.core.must(docId);
    const now = this.core.now();
    const id = newId(now);
    const folder = opts.folder ?? (await this.deps.repo.getFolder(doc.folderId)) ?? (await this.deps.inbox());
    return this.making(id, async (pins) => {
      const pages = await this.clone(docId, "all", id, pins);
      const res = await this.createFrom(
        {
          meta: { ...doc.meta, id, title: opts.title ?? doc.title, version: { number: 1, author: this.deps.author, createdAt: isoDateTimeLocal(now) } },
          fileName: opts.title ?? doc.fileName.replace(/\.pdf$/i, ""),
          folder,
          needsReview: doc.needsReview,
          mode: doc.mode as CreateInput["mode"],
          text: doc.text,
        },
        { pages },
      );
      return res.record;
    });
  }

  // Several edits as one version ---------------------------------------------------------------

  async beginEdit(docId: string, note: VersionNote = {}): Promise<void> {
    const held = this.core.holds.get(docId);
    if (held) {
      held.count++;
      held.note = { ...held.note, ...note };
      return;
    }
    this.core.holds.set(docId, { count: 1, note });
    this.background.queue.drop(`build:${docId}`);
    // Edits before this one stay a version of their own when the new one gets a name.
    if (note.label || note.reason) {
      const close = this.core.lock.run(docId, async () => {
        const state = await this.core.store.stored(docId);
        if (state) await this.core.closeVersion(await this.core.must(docId), state);
      });
      // Nobody ends what never began: without this the PDF would not be built again until the next start.
      await close.catch(async (e: unknown) => {
        await this.endEdit(docId);
        throw e;
      });
    }
  }

  async endEdit(docId: string): Promise<void> {
    const held = this.core.holds.get(docId);
    if (!held) return;
    held.count--;
    if (held.count > 0) return;
    this.core.holds.delete(docId);
    if ((await this.deps.repo.getDocument(docId))?.fileStatus === "pending_pdf") this.background.scheduleBuild(docId, Math.min(300, this.deps.quietMs ?? 300));
  }

  // Make a page again from its photo -----------------------------------------------------------

  async sessionPage(docId: string, key: string, version?: number): Promise<StoredSessionPage | null> {
    const old = version === undefined ? null : (await this.versionState(docId, version).catch(() => null))?.pages.find((p) => p.key === key);
    const found = version === undefined ? await this.page(docId, key).catch(() => null) : old ? { page: old } : null;
    if (!found) return null;
    let { page } = found;
    if (page.image === "" && !old) {
      await this.ensurePageImage(docId, key);
      ({ page } = await this.page(docId, key));
    }
    return sessionOf(page, (file) => this.uri(file));
  }

  async applySessionPage(docId: string, key: string, input: StoredSessionPage): Promise<DocState> {
    const page = await this.deps.engine.renderPage(input);
    const full = page.full;
    if (!full) throw new DocsError("failed", "the page could not be rendered");
    const variant = input.options.examView === "blank" && full.blank ? "blank" : "main";
    const pic = variant === "blank" ? full.blank! : full;
    const render = renderOf({ ...input, page }, variant);
    return this.change(docId, async ({ doc, state, pins }) => {
      const at = this.indexOf(state, key);
      const old = state.pages[at]!;
      const image = await pins.take(pic.uri);
      const plain = { x: 0, y: 0 };
      const from = { quad: old.render?.quad ?? [plain, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], rotation: old.render?.rotation ?? 0, width: old.width, height: old.height } as const;
      const next: PageState = {
        ...DocService.asPicture(old),
        image,
        thumb: image,
        width: pic.width,
        height: pic.height,
        dpi: full.dpi,
        // A page without a photo is cut from its own picture from now on.
        photo: old.photo ?? { file: old.base ?? old.image, width: old.width, height: old.height },
        render,
        base: null,
        layers: recutLayers(old.layers, { ...from, quad: [...from.quad] as PageRender["quad"] }, { quad: render.quad, rotation: render.rotation, width: pic.width, height: pic.height }),
        ocr: null,
        touched: false,
      };
      const done = next.layers.length > 0 ? await this.core.burn(next, this.core.infoFor(doc, at, state.pages.length), pins) : await this.withThumb(next, pins);
      return { pages: state.pages.map((p, i) => (i === at ? done : p)), source: state.source };
    });
  }

  // History ------------------------------------------------------------------------------------

  async versions(docId: string): Promise<DocVersion[]> {
    const doc = await this.core.must(docId);
    const known = new Map((await this.core.store.history(docId)).map((v) => [v.number, v]));
    known.set(doc.versionNumber, doc.meta.version);
    const out: DocVersion[] = [];
    for (const v of [...known.values()].sort((a, b) => b.number - a.number)) {
      const current = v.number === doc.versionNumber;
      // One that can't be read doesn't hide the others.
      const state = await (current ? this.state(docId) : this.core.store.version(docId, v.number)).catch(() => null);
      if (!state) continue;
      out.push({
        number: v.number,
        createdAt: v.createdAt,
        author: v.author,
        ...(v.label ? { label: v.label } : {}),
        ...(v.reason ? { reason: v.reason } : {}),
        pages: state.pages.length,
        current,
        thumb: state.pages[0]?.thumb || null,
      });
    }
    return out;
  }

  async versionState(docId: string, n: number): Promise<DocState | null> {
    const doc = await this.core.must(docId);
    return n === doc.versionNumber ? this.state(docId) : this.core.store.version(docId, n);
  }

  async restoreVersion(docId: string, n: number): Promise<DocState> {
    const label = (await this.core.store.history(docId)).find((v) => v.number === n)?.label;
    return this.change(
      docId,
      async ({ doc, state }) => {
        // Read under the lock: until then its files may be cleaned up.
        const old = await this.core.store.version(docId, n);
        if (!old) throw new DocsError("not_found", `version ${n} is not kept`);
        // Edits that were not built yet stay a version of their own.
        await this.core.closeVersion(doc, state);
        return { pages: old.pages, source: old.source };
      },
      { note: { reason: `restore:${n}`, ...(label ? { label } : {}) } },
    );
  }

  async undoLast(docId: string): Promise<DocState | null> {
    if (!(await this.core.store.canUndo(docId))) return null;
    // Looked up and dropped under the lock: an edit that is still being made has its own step by then, and two calls
    // at once go back two steps.
    const step: { last?: Awaited<ReturnType<PageStore["lastUndo"]>> } = {};
    const change = this.change(
      docId,
      async () => {
        step.last = await this.core.store.lastUndo(docId);
        if (!step.last) throw new DocsError("not_found", "nothing to take back");
        return { pages: step.last.state.pages, source: step.last.state.source };
      },
      {
        undo: false,
        written: async () => {
          // It is taken back. A step that can't be removed now is one too many, no reason to say it failed (and to build no PDF).
          await step.last?.drop().catch(() => undefined);
          const held = this.core.holds.get(docId);
          if (held) held.kept = false;
        },
      },
    );
    return change.catch((e: unknown) => {
      if (step.last === null) return null;
      throw e;
    });
  }

  canUndo(docId: string): Promise<boolean> {
    return this.core.store.canUndo(docId);
  }

  // Files that leave the app -------------------------------------------------------------------

  async encrypt(docId: string, password: string): Promise<DocFile> {
    const pdf = await this.ensurePdf(docId);
    const out = await this.deps.engine.encrypt(pdf.uri, password, pdf.name.replace(/\.pdf$/i, ""));
    return { uri: out.uri, name: pdf.name, bytes: out.bytes };
  }
}
