/**
 * What all document operations share: one lock per document, files that must not be cleaned up yet,
 * and the step that makes new pages the document's pages (state, undo, version, index, listeners).
 */
import { DocumentMeta as DocumentMetaSchema, type DocumentMeta, type DocumentType, type SourceKind, type VersionAuthor, type VersionInfo } from "@freedomscan/schema";
import type { Layer, PageInfo } from "@freedomscan/studio";
import type { DocEngine, LayerPaint } from "./doc-engine.ts";
import { changeStamp, planReminders } from "./documents.ts";
import { baseName, systemPaths, thumbPath, type FileStore } from "./files.ts";
import { turnWords } from "./page-geometry.ts";
import { PageStore, pdfPath } from "./page-store.ts";
import { DocsError, versionStatePath, type DocChange, type DocState, type PageState, type VersionNote } from "./pages.ts";
import type { DocumentRecord, FolderRecord, LibraryRepository } from "./types.ts";
import type { Rotation } from "../pipeline/plan.ts";
import { dayOf } from "../time.ts";
import { locksOf, type KeyedLock } from "./work-queue.ts";

export interface DocServiceDeps {
  repo: LibraryRepository;
  files: FileStore;
  engine: DocEngine;
  /** Who edits on this device. */
  author: VersionAuthor;
  /** document.json of documents made here (import, split, merge). */
  newMeta(input: { title: string; type: DocumentType; source: SourceKind; sensitive: boolean; pages: number; originalFileName?: string }): DocumentMeta;
  /** Where imports go when nobody says. */
  inbox(): Promise<FolderRecord>;
  reminderTitle?: (spec: DocumentMeta["reminders"][number], meta: DocumentMeta) => string;
  /** Also write `<name>.json` and `<name>.md` next to the PDF. */
  writeSidecars?: () => boolean;
  /** A date as margin layers print it; default YYYY-MM-DD. */
  formatDate?: (iso: string) => string;
  /** Preferred reading languages, BCP-47. */
  languages?: () => string[];
  /** The index changed: lists look again. */
  changed?: () => void;
  /** A document was deleted for good: what is kept about it elsewhere goes too. */
  gone?: (docId: string) => void;
  /** Background work is done (a sync pass is worth it). */
  idle?: () => void;
  now?: () => Date;
  /** Quiet time after an edit before the PDF is built, ms. */
  quietMs?: number;
}

/** The part of a state an operation may replace. */
export interface NextPages {
  pages: PageState[];
  source?: string | undefined;
}

export interface EditOptions {
  /** False: no undo step (taking back). */
  undo?: boolean;
  note?: VersionNote;
  /** Text of pages that came in, for the index until the PDF is built. */
  addText?: string;
  /** Pages of a sensitive document came in. */
  sensitive?: boolean;
  /** Runs once the pages are written, still under the lock. */
  written?: () => Promise<void>;
}

/** Files taken in for an operation that has not saved its state yet. */
export class Pins {
  readonly names = new Set<string>();
  constructor(
    private readonly core: DocCore,
    readonly docId: string,
    private readonly close: (p: Pins) => void,
  ) {}

  /** A new file name in the document's folder, safe from cleaning up until `release`. */
  file(ext: string): string {
    const path = this.core.store.newFile(this.docId, ext);
    this.names.add(baseName(path));
    return path;
  }

  /** Copy a file in (`move`: engine results nobody else needs). */
  async take(uri: string, opts: { move?: boolean; ext?: string } = {}): Promise<string> {
    const path = this.file(opts.ext ?? extOf(uri));
    await this.core.deps.files.adopt(uri, path, { move: opts.move ?? false });
    return path;
  }

  release(): void {
    this.close(this);
  }
}

export const extOf = (uri: string): string => {
  const e = /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(uri)?.[1]?.toLowerCase() ?? "jpg";
  return e === "jpeg" ? "jpg" : e;
};

export const isOwn = (path: string): boolean => path.startsWith(`${systemPaths.dir}/`);

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Page sizes for document.json, in points. */
function pageInfoOf(pages: readonly PageState[]): NonNullable<DocumentMeta["pageInfo"]> {
  return pages.map((p, i) => ({ index: i + 1, widthPt: Math.max(1, round2((p.width / p.dpi) * 72)), heightPt: Math.max(1, round2((p.height / p.dpi) * 72)) }));
}

/** Fields remember where they were found: follow the page and its turns, or drop the place when the page is gone or cut anew. */
function moveFields(fields: DocumentMeta["fields"], before: readonly PageState[], after: readonly PageState[]): DocumentMeta["fields"] {
  if (before.length === after.length && before.every((p, i) => p === after[i])) return fields;
  return fields.map((f) => {
    if (!f.page) return f;
    const was = before[f.page - 1];
    const at = after.findIndex((p) => p.key === was?.key);
    const { page: _page, box, ...rest } = f;
    if (at < 0) return rest;
    const now = after[at]!;
    const kept = box && (was!.ocr === null || now.ocr !== null) ? turnWords([{ text: "", box }], (((now.ocrTurn ?? 0) - (was!.ocrTurn ?? 0) + 360) % 360) as Rotation)[0]!.box : null;
    return { ...rest, page: at + 1, ...(kept ? { box: kept } : {}) };
  });
}

/** All of them, or the first error, but only when every one has ended: what is still being written would be left over. */
export async function together<T>(work: readonly Promise<T>[]): Promise<T[]> {
  const ended = await Promise.allSettled(work);
  return ended.map((x) => {
    if (x.status === "rejected") throw x.reason;
    return x.value;
  });
}

/** Which PDF the pages count in: the document's `source` when it is still used, else the first one used. */
export function withSource(pages: PageState[], source: string | undefined): NextPages & { backing: DocState["backing"] } {
  const vector = pages.filter((p) => p.pdfPage !== undefined);
  if (vector.length === 0) return { pages, backing: "images" };
  const main = vector.some((p) => p.pdfSource === undefined) ? source : vector[0]!.pdfSource;
  const settled = pages.map((p) => {
    if (p.pdfPage === undefined || p.pdfSource === undefined || p.pdfSource !== main) return p;
    const { pdfSource: _same, ...rest } = p;
    return rest;
  });
  return { pages: settled, source: main, backing: "pdf" };
}

export const hasMargins = (layers: readonly Layer[]): boolean => layers.some((l) => l.kind === "margin" && !l.hidden);

export class DocCore {
  readonly store: PageStore;
  readonly lock: KeyedLock;
  /** Edits that belong together. `kept`: the pages before the first of them are an undo step already. */
  readonly holds = new Map<string, { count: number; note: VersionNote; kept?: boolean }>();
  private readonly listeners = new Map<string, Set<(e: DocChange) => void>>();
  private readonly pinned = new Map<string, Set<Pins>>();
  /** Received PDFs that can't be opened (locked, damaged): not tried again until the next start. */
  private readonly closedPdfs = new Set<string>();

  constructor(readonly deps: DocServiceDeps) {
    this.store = new PageStore(deps.files);
    this.lock = locksOf(deps.files);
  }

  now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  async must(docId: string): Promise<DocumentRecord> {
    const doc = await this.deps.repo.getDocument(docId);
    if (!doc) throw new DocsError("not_found", `document not found: ${docId}`);
    return doc;
  }

  /**
   * The document's record with its real page count and sizes. A PDF that came in through sync and was
   * not made by this app has none until somebody looks into it. `received`: the file is new, look in
   * any case and start its pages. Not to be called under the document's lock.
   */
  async look(docId: string, received = false): Promise<DocumentRecord> {
    const doc = await this.must(docId);
    if (!received && ((doc.pages > 0 && doc.meta.pageInfo?.length === doc.pages) || this.closedPdfs.has(docId))) return doc;
    return this.lock.run(docId, async () => {
      const now = await this.must(docId);
      const { state, stored } = await this.store.load(now);
      // Edited here: the pages are known.
      if (now.trashedAt || !state.source || isOwn(state.source)) return now;
      const info = await this.deps.engine.pdfInfo(this.deps.files.uri(state.source)).catch(() => null);
      if (!info) {
        this.closedPdfs.add(docId);
        return now;
      }
      const pageInfo = info.pages.map((p, i) => ({ index: i + 1, widthPt: Math.max(1, round2(p.widthPt)), heightPt: Math.max(1, round2(p.heightPt)) }));
      const same = now.pages === pageInfo.length && JSON.stringify(now.meta.pageInfo) === JSON.stringify(pageInfo);
      const known = same ? now : { ...now, pages: pageInfo.length, meta: DocumentMetaSchema.parse({ ...now.meta, pages: pageInfo.length, pageInfo }) };
      if (!same) await this.deps.repo.upsertDocument(known);
      if ((received && !stored) || (stored && state.pages.length !== known.pages)) await this.store.startOver(known, null);
      return known;
    });
  }

  // Listeners ----------------------------------------------------------------------------------

  listen(docId: string, fn: (e: DocChange) => void): () => void {
    const set = this.listeners.get(docId) ?? new Set();
    set.add(fn);
    this.listeners.set(docId, set);
    return () => {
      set.delete(fn);
      if (set.size === 0) this.listeners.delete(docId);
    };
  }

  emit(docId: string, kind: DocChange["kind"], state: DocState | null): void {
    for (const key of [docId, "*"]) {
      for (const fn of [...(this.listeners.get(key) ?? [])]) {
        try {
          fn({ docId, kind, state });
        } catch {
          // a listener's problem is not the document's
        }
      }
    }
  }

  // Files in use -------------------------------------------------------------------------------

  pins(docId: string): Pins {
    const p = new Pins(this, docId, (x) => {
      const s = this.pinned.get(docId);
      s?.delete(x);
      if (s?.size === 0) this.pinned.delete(docId);
    });
    const set = this.pinned.get(docId) ?? new Set();
    set.add(p);
    this.pinned.set(docId, set);
    return p;
  }

  isPinned(docId: string, name: string): boolean {
    return [...(this.pinned.get(docId) ?? [])].some((p) => p.names.has(name));
  }

  // Edits --------------------------------------------------------------------------------------

  /**
   * The pages, ready to be changed. A document that has no stored state yet, or whose PDF is still
   * the user's own file, first gets a copy of that PDF and its present pages as a version: nothing
   * of it can get lost by the edit.
   */
  private async editable(doc: DocumentRecord, pins: Pins): Promise<DocState> {
    const { state, stored } = await this.store.load(doc);
    const foreign = state.source !== undefined && !isOwn(state.source);
    if (stored && !foreign) return state;
    let own = state;
    if (foreign) {
      const copy = pins.file("pdf");
      await this.deps.files.copy(state.source!, copy);
      own = { ...state, source: copy };
    }
    await this.store.seal(own, doc.id);
    await this.store.save(own, doc.id);
    await this.rememberVersion(doc);
    return own;
  }

  /** Put the record's version into the history file when it is not there yet. */
  async rememberVersion(doc: DocumentRecord): Promise<void> {
    const list = await this.store.history(doc.id);
    const v = doc.meta.version;
    const at = list.findIndex((x) => x.number === v.number);
    if (at >= 0 && JSON.stringify(list[at]) === JSON.stringify(v)) return;
    const next = at >= 0 ? list.map((x, i) => (i === at ? v : x)) : [...list, v].sort((a, b) => a.number - b.number);
    await this.store.writeHistory(doc.id, next);
  }

  /** Freeze the open version, so that the next edit starts a new one. Under the lock. */
  async closeVersion(doc: DocumentRecord, state: DocState): Promise<void> {
    if (await this.deps.files.exists(versionStatePath(doc.id, state.version))) return;
    await this.store.seal(state, doc.id);
    await this.rememberVersion(doc);
  }

  /** Change a document's pages. `change` runs under the document's lock and returns the new pages. */
  async edit(
    docId: string,
    change: (x: { doc: DocumentRecord; state: DocState; pins: Pins }) => Promise<NextPages>,
    opts: EditOptions = {},
  ): Promise<DocState> {
    await this.look(docId);
    return this.lock.run(docId, async () => {
      const found = await this.must(docId);
      // Maybe on another device, while it is open here. What is added or drawn now would go with it after 30 days.
      if (found.trashedAt) throw new DocsError("not_found", `the document is in the trash: ${docId}`);
      const pins = this.pins(docId);
      try {
        const state = await this.editable(found, pins);
        // An index entry that could not be written after the last edit: versions go on from the pages.
        const doc = state.version > found.versionNumber ? await this.reconcile(found) : found;
        const next = await change({ doc, state, pins });
        if (next.pages.length === 0) throw new DocsError("last_page", "a document needs at least one page");
        const written = await this.commit(doc, state, next, pins, opts);
        await opts.written?.();
        return written;
      } finally {
        pins.release();
      }
    });
  }

  private async commit(
    doc: DocumentRecord,
    before: DocState,
    next: NextPages,
    pins: Pins,
    opts: EditOptions,
  ): Promise<DocState> {
    const { repo, files } = this.deps;
    const note = opts.note ?? this.holds.get(doc.id)?.note ?? {};
    const at = changeStamp(this.now(), doc.updatedAt);
    // A version is open until it was frozen for a build; edits until then belong to it.
    const open = !(await files.exists(versionStatePath(doc.id, before.version)));
    const version: VersionInfo = open
      ? { ...doc.meta.version, createdAt: at, ...(note.label ? { label: note.label } : {}), ...(note.reason ? { reason: note.reason } : {}), ...(note.author ? { author: note.author } : {}) }
      : {
          number: Math.max(before.version, doc.versionNumber) + 1,
          author: note.author ?? this.deps.author,
          createdAt: at,
          parentNumber: before.version,
          ...(note.label ? { label: note.label } : {}),
          ...(note.reason ? { reason: note.reason } : {}),
        };
    const pages = await this.withFirstThumb(next.pages, before.pages, pins);
    const settled = withSource(pages, next.source);
    const state: DocState = {
      v: 1,
      rev: before.rev + 1,
      version: version.number,
      updatedAt: at,
      backing: settled.backing,
      pages: settled.pages,
      ...(settled.source ? { source: settled.source } : {}),
    };

    // The index says "pending" before the pages change: after a crash at any point the start finds
    // the document, and `catchUp` brings the index in line with the pages that were written.
    if (doc.fileStatus === "ready") await repo.upsertDocument({ ...doc, fileStatus: "pending_pdf" });
    const held = this.holds.get(doc.id);
    try {
      if (opts.undo !== false && !held?.kept) {
        await this.store.pushUndo(before, doc.id);
        if (held) held.kept = true;
      }
      await this.store.save(state, doc.id);
    } catch (e) {
      // Nothing was changed, the PDF still shows these pages. Left at "pending", sync would leave the document out until the next start.
      if (doc.fileStatus === "ready") await repo.upsertDocument(doc).catch(() => undefined);
      throw e;
    }
    // The edit is made. A picture or an entry that can't be written now follows with the build or at the next start.
    await this.listThumb(doc.id, state, before).catch(() => undefined);
    const record = this.recordOf(doc, before.pages, state, version);
    if (opts.addText) record.text = [doc.text, opts.addText].filter(Boolean).join("\n\n");
    if (opts.sensitive) [record.sensitivity, record.meta.sensitivity] = ["sensitive", "sensitive"];
    await repo.upsertDocument(record).catch(() => undefined);
    this.emit(doc.id, "pages", state);
    this.deps.changed?.();
    return state;
  }

  recordOf(doc: DocumentRecord, before: readonly PageState[], state: DocState, version: VersionInfo): DocumentRecord {
    const meta = DocumentMetaSchema.parse({
      ...doc.meta,
      pages: state.pages.length,
      pageInfo: pageInfoOf(state.pages),
      fields: moveFields(doc.meta.fields, before, state.pages),
      version,
    });
    return { ...doc, meta, pages: state.pages.length, versionNumber: version.number, updatedAt: state.updatedAt, fileStatus: "pending_pdf" };
  }

  /** Old documents use the page picture as thumbnail: make a small one before lists show it. */
  private async withFirstThumb(pages: PageState[], before: readonly PageState[], pins: Pins): Promise<PageState[]> {
    const first = pages[0]!;
    if (!first.image || first.thumb !== first.image || before[0]?.image === first.image) return pages;
    const [t] = await this.deps.engine.thumbs([this.deps.files.uri(first.image)]);
    return t ? [{ ...first, thumb: await pins.take(t.uri, { move: true }) }, ...pages.slice(1)] : pages;
  }

  /** The picture lists show: the first page's thumbnail under a fixed name. */
  async listThumb(docId: string, state: DocState, before?: DocState): Promise<void> {
    const thumb = state.pages[0]?.thumb;
    if (!thumb || (thumb === before?.pages[0]?.thumb && (await this.deps.files.exists(thumbPath(docId))))) return;
    await this.deps.files.copy(thumb, thumbPath(docId));
  }

  /**
   * Write a state that differs only in what is not an edit: pictures that were drawn, text that was
   * read, margins burned again. The version's frozen copy follows, so going back to it later does not
   * start that work again.
   */
  async amend(docId: string, state: DocState): Promise<void> {
    await this.store.save(state, docId);
    if (await this.deps.files.exists(versionStatePath(docId, state.version))) await this.store.seal(state, docId);
  }

  /** At the start, for a document whose PDF was not finished: everything that follows from its pages and fields. Under the lock. */
  async catchUp(docId: string): Promise<void> {
    const doc = await this.reconcile(await this.must(docId));
    const state = await this.store.stored(docId);
    if (state) await this.listThumb(docId, state);
    await planReminders(this.deps, doc, this.now());
  }

  /** After a crash between the pages and the index: the pages win. */
  async reconcile(doc: DocumentRecord): Promise<DocumentRecord> {
    const state = await this.store.stored(doc.id);
    if (!state || (state.version === doc.versionNumber && state.pages.length === doc.pages)) return doc;
    // A newer index (sync brought a new file) is handled where it is written.
    if (state.version < doc.versionNumber) return doc;
    const version: VersionInfo =
      state.version === doc.versionNumber
        ? doc.meta.version
        : { number: state.version, author: this.deps.author, createdAt: state.updatedAt, parentNumber: doc.versionNumber };
    const fixed = this.recordOf(doc, [], state, version);
    // Without the old pages the places of fields can't be followed.
    fixed.meta.fields = doc.meta.fields.map(({ page: _p, box: _b, ...f }) => f);
    await this.deps.repo.upsertDocument(fixed);
    await this.listThumb(doc.id, state);
    return fixed;
  }

  // Layers -------------------------------------------------------------------------------------

  infoFor(doc: Pick<DocumentRecord, "title" | "documentDate" | "capturedAt">, index: number, pages: number): PageInfo {
    const iso = dayOf(doc.documentDate ?? doc.capturedAt);
    return { title: doc.title, page: index + 1, pages, date: this.deps.formatDate?.(iso) ?? iso };
  }

  paintOf(page: PageState, info: PageInfo): LayerPaint {
    const assets: Record<string, string> = {};
    for (const [k, path] of Object.entries(page.assets)) assets[k] = this.deps.files.uri(path);
    return { layers: page.layers, assets, info };
  }

  /** The page with its layers burned into its base picture. */
  async burn(page: PageState, info: PageInfo, pins: Pins): Promise<PageState> {
    const base = page.base ?? page.image;
    const out = await this.deps.engine.burn({ uri: this.deps.files.uri(base), width: page.width, height: page.height }, this.paintOf(page, info));
    const { stamped: _old, ...rest } = page;
    return {
      ...rest,
      base,
      image: await pins.take(out.uri, { move: true }),
      thumb: await pins.take(out.thumbUri, { move: true }),
      width: out.width,
      height: out.height,
      dpi: (page.dpi * out.width) / page.width,
      ...(hasMargins(page.layers) ? { stamped: info } : {}),
    };
  }

  /** What is needed from a page to draw it from its PDF. */
  sourceOf(doc: DocumentRecord, state: DocState, page: PageState): string {
    return page.pdfSource ?? state.source ?? pdfPath(doc);
  }
}
