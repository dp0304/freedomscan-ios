/**
 * What happens behind an edit, one job at a time:
 *
 * 1. `text`: an imported PDF's own text (no recognition), so its first build already carries it.
 * 2. `build`: the pages are frozen as a version, the PDF is composed in the cache and moved into
 *    place. An edit that arrives meanwhile makes the result worthless: it is thrown away and the
 *    build of that edit follows. Until the move the user's old file stays as it is.
 * 3. `receive`: a PDF that came in through sync: its pages, its picture for the lists, its text.
 * 4. `read`: pages without text are recognised; when all are done the PDF is built once more.
 * 5. `draw`: pictures of PDF pages nobody has looked at yet.
 *
 * Whatever is unfinished when the app stops is found again: unbuilt PDFs by the index
 * (`pending_pdf`), unread pages by `.freedomscan/pages/unread.json`.
 */
import { toSidecarMarkdown } from "@freedomscan/core";
import type { DocumentMeta } from "@freedomscan/schema";
import { withFallback } from "../safe.ts";
import type { ComposeJob, ComposePage } from "./doc-engine.ts";
import { hasMargins, isOwn, type DocCore } from "./doc-core.ts";
import { planReminders } from "./documents.ts";
import { readingCopyOf, sameCut } from "./from-photo.ts";
import { hides, visibleText } from "./page-geometry.ts";
import { pdfPath } from "./page-store.ts";
import { DocsError, PAGES_DIR, pdfMode, type DocState, type DocStatus, type OcrApi, type OcrRequest, type PageOcr, type PageState } from "./pages.ts";
import { systemPaths, thumbPath } from "./files.ts";
import type { Rotation } from "../pipeline/plan.ts";
import { shownMeta } from "./shown-meta.ts";
import type { DocumentRecord } from "./types.ts";
import { WorkQueue } from "./work-queue.ts";

/** Long side of a PDF page's picture: like a scanned page, good enough to edit and print. */
export const DRAW_SIDE = 2400;
/** Pages of a PDF drawn ahead; the others when somebody opens them. */
const DRAW_AHEAD = 60;
const DRAW_BATCH = 4;
const TEXT_BATCH = 25;

const UNREAD = `${PAGES_DIR}/unread.json`;
/** Documents with pages in a script that no reader on this phone knew when they were read, and which script. */
const WANTS = `${PAGES_DIR}/wants.json`;
const RANK = { text: 0, build: 1, receive: 2, read: 3, draw: 4 } as const;

/**
 * The document is still the PDF that came through sync, or that an older app version wrote, and was
 * never edited here. What is read in it goes to the index only: writing the file again on every
 * device would make them send each other new versions for ever.
 */
const asReceived = (s: DocState): boolean => s.source !== undefined && !isOwn(s.source);

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class DocBackground {
  readonly queue: WorkQueue;
  ocr: OcrApi | null = null;
  private readonly building = new Map<string, Promise<void>>();
  private readonly failed = new Map<string, string>();
  private readonly reading = new Map<string, number>();
  /** Pictures that could not be read: not tried again until the next start. */
  private readonly unreadable = new Set<string>();
  private unread: Promise<Set<string>> | null = null;
  private wants: Promise<Map<string, string[]>> | null = null;
  private readonly drawing = new Map<string, Promise<void>>();
  private readonly quiet: number;

  constructor(private readonly core: DocCore) {
    this.quiet = core.deps.quietMs ?? 2500;
    this.queue = new WorkQueue(() => core.deps.idle?.());
  }

  status(docId: string): DocStatus {
    const error = this.failed.get(docId);
    const pdf = this.building.has(docId) ? "building" : error !== undefined ? "failed" : this.queue.has(`build:${docId}`) ? "waiting" : "ready";
    return { pdf, ...(error !== undefined && pdf === "failed" ? { error } : {}), reading: this.reading.get(docId) ?? 0 };
  }

  forget(docId: string): void {
    for (const k of Object.keys(RANK)) this.queue.drop(`${k}:${docId}`);
    this.failed.delete(docId);
    this.reading.delete(docId);
    void this.markUnread(docId, false);
    void this.markWants(docId, []);
  }

  // Scheduling ---------------------------------------------------------------------------------

  /** After an edit: read what has to be read, then build. */
  async follow(docId: string, state: DocState, delay = this.quiet): Promise<void> {
    if (state.pages.some((p) => p.ocr === null)) {
      await this.markUnread(docId, true);
      if (state.pages.some((p) => p.ocr === null && p.pdfPage !== undefined)) this.queue.put(`text:${docId}`, RANK.text, 0, () => this.readPdfText(docId));
      else this.scheduleRead(docId);
    }
    if (state.pages.some((p) => p.image === "")) this.queue.put(`draw:${docId}`, RANK.draw, 0, () => this.drawAhead(docId));
    this.scheduleBuild(docId, delay);
  }

  scheduleBuild(docId: string, delay = this.quiet): void {
    this.failed.delete(docId);
    if (this.core.holds.has(docId)) return;
    this.queue.put(`build:${docId}`, RANK.build, delay, () => this.build(docId, false).catch(() => undefined));
  }

  private scheduleRead(docId: string, delay = 0): void {
    if (this.ocr) this.queue.put(`read:${docId}`, RANK.read, delay, () => this.readNext(docId));
  }

  setOcr(api: OcrApi | null): void {
    this.ocr = api;
    this.unreadable.clear();
    if (api) void this.unreadDocs().then((ids) => ids.forEach((id) => this.scheduleRead(id)));
  }

  /** At start: finish what the last run left. */
  async resume(): Promise<number> {
    const { core } = this;
    const pending = await core.deps.repo.listDocuments({ fileStatus: "pending_pdf" });
    for (const { id } of pending) {
      await core.lock.run(id, () => core.catchUp(id)).catch(() => undefined);
      this.scheduleBuild(id, 0);
    }
    for (const id of [...(await this.unreadDocs())]) {
      const state = await core.store.stored(id).catch(() => undefined);
      if (state) this.queue.put(`text:${id}`, RANK.text, 0, () => this.readPdfText(id));
      // (Undefined: its pages can't be read right now. The next start finds it in the list again.)
      else if (state === null) await this.received(id);
    }
    return pending.length;
  }

  /** A document that came in through sync. */
  async received(docId: string): Promise<void> {
    await this.markUnread(docId, true);
    this.queue.put(`receive:${docId}`, RANK.receive, 0, () => this.receive(docId));
  }

  private async receive(docId: string): Promise<void> {
    await this.core.look(docId, true);
    await this.ensureListThumb(docId).catch(() => undefined);
    await this.readPdfText(docId);
  }

  // Unread list --------------------------------------------------------------------------------

  private unreadDocs(): Promise<Set<string>> {
    return (this.unread ??= this.core.deps.files.readText(UNREAD).then(
      (json) => new Set(JSON.parse(json) as string[]),
      () => new Set<string>(),
    ).catch(() => new Set<string>()));
  }

  private async markUnread(docId: string, on: boolean): Promise<void> {
    const set = await this.unreadDocs();
    if (set.has(docId) === on) return;
    if (on) set.add(docId);
    else set.delete(docId);
    // On a full disk the pages are read in this run, or when somebody opens them.
    await this.core.deps.files.write(UNREAD, JSON.stringify([...set])).catch(() => undefined);
  }

  // Pages that wait for a reader ----------------------------------------------------------------

  private wanted(): Promise<Map<string, string[]>> {
    return (this.wants ??= this.core.deps.files.readText(WANTS).then(
      (json) => new Map(Object.entries(JSON.parse(json) as Record<string, string[]>)),
      () => new Map<string, string[]>(),
    ).catch(() => new Map<string, string[]>()));
  }

  private async markWants(docId: string, scripts: readonly string[]): Promise<void> {
    const all = await this.wanted();
    if ((all.get(docId) ?? []).join() === scripts.join()) return;
    if (scripts.length > 0) all.set(docId, [...scripts]);
    else all.delete(docId);
    await this.core.deps.files.write(WANTS, JSON.stringify(Object.fromEntries(all))).catch(() => undefined);
  }

  /** How many documents have pages in each script that nobody here can read. */
  async unknownScripts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const scripts of (await this.wanted()).values()) for (const s of scripts) out[s] = (out[s] ?? 0) + 1;
    return out;
  }

  /** A reader for a script has arrived: the pages that asked for it are read again. `only`: those of the document somebody is looking at. */
  async readFor(script: string, only?: string): Promise<void> {
    const { core } = this;
    const all = await this.wanted();
    // (What a page asks for stands on the page, too: the list may have been lost.)
    for (const [docId, scripts] of only ? [[only, all.get(only) ?? [script]] as const] : [...all]) {
      if (!scripts.includes(script)) continue;
      const open = await core.lock
        .run(docId, async () => {
          const state = await core.store.stored(docId);
          if (!state) return false;
          const pages: PageState[] = [];
          for (const p of state.pages) {
            const ocr = p.ocr ? await core.store.readOcr(p.ocr) : null;
            const { ocrTurn: _old, ...rest } = p;
            pages.push(ocr?.layout?.wants === script ? { ...rest, ocr: null } : p);
          }
          if (pages.every((p, i) => p === state.pages[i])) return false;
          const next = { ...state, pages };
          await core.amend(docId, next);
          core.emit(docId, "text", next);
          return true;
        })
        .catch(() => false);
      await this.markWants(docId, scripts.filter((s) => s !== script));
      if (!open) continue;
      await this.markUnread(docId, true);
      this.scheduleRead(docId);
    }
  }

  // Build --------------------------------------------------------------------------------------

  /** `insist`: go on until the file matches the pages, whatever happens meanwhile (`ensurePdf`). */
  build(docId: string, insist: boolean): Promise<void> {
    const running = this.building.get(docId);
    if (running) return insist ? running.catch(() => undefined).then(() => this.build(docId, true)) : running;
    const p = this.buildLoop(docId, insist)
      .then(
        () => void this.failed.delete(docId),
        (e: unknown) => {
          this.failed.set(docId, message(e));
          throw e;
        },
      )
      .finally(() => {
        this.building.delete(docId);
        void this.announce(docId);
      });
    this.building.set(docId, p);
    return p;
  }

  private async announce(docId: string): Promise<void> {
    const doc = await this.core.deps.repo.getDocument(docId).catch(() => null);
    const loaded = doc && (await this.core.store.load(doc).catch(() => null));
    this.core.emit(docId, "file", loaded?.state ?? null);
  }

  private async buildLoop(docId: string, insist: boolean): Promise<void> {
    for (let i = 0; i < (insist ? 10 : 1); i++) {
      const job = await this.core.lock.run(docId, () => this.prepare(docId));
      if (!job) return;
      const out = await this.core.deps.engine.compose(job.compose);
      let done: "placed" | "gone" | "changed" | null = null;
      try {
        done = await this.core.lock.run(docId, () => this.install(docId, job, out));
      } finally {
        if (done !== "placed") this.core.deps.engine.discard?.(out.uri);
      }
      if (done !== "changed") return;
    }
    // The document changed while its PDF was made.
    this.scheduleBuild(docId);
  }

  /** Under the lock: freeze the pages as they are and describe the PDF. Null: nothing to build. */
  private async prepare(docId: string): Promise<BuildJob | null> {
    const { core } = this;
    const found = await core.deps.repo.getDocument(docId);
    if (!found || found.trashedAt || found.fileStatus === "ready") return null;
    const doc = await core.reconcile(found);
    let { state } = await core.store.load(doc);
    if (state.pages.length === 0) throw new DocsError("damaged", "the document has no pages");
    state = await this.renewMargins(doc, state);
    await core.store.seal(state, docId);
    await core.rememberVersion(doc);

    const uri = (p: string) => core.deps.files.uri(p);
    const hidden = state.pages.some((p) => p.layers.some(hides));
    /** The PDF the new one is made of: with it comes what it carries beside its pages. */
    let excerpt = false;
    const sources: string[] = [];
    if (state.source && state.pages.some((p) => pdfMode(p) !== "image" && !p.pdfSource)) sources.push(state.source);
    const pages = state.pages.map((p, i): ComposePage => {
      const black = p.layers.filter(hides);
      const text = p.ocr ? { text: { uri: uri(p.ocr), ...(p.ocrTurn ? { turn: p.ocrTurn } : {}), ...(black.length ? { hidden: black } : {}) } } : {};
      const mode = pdfMode(p);
      if (mode === "image") return { image: uri(p.image), width: p.width, height: p.height, dpi: p.dpi, ...text };
      const from = core.sourceOf(doc, state, p);
      if (!sources.includes(from)) sources.push(from);
      if (p.excerpt && from === sources[0]) excerpt = true;
      const paint = mode === "stamp" ? { paint: { ...core.paintOf(p, core.infoFor(doc, i, state.pages.length)), width: p.width, height: p.height } } : {};
      return { copy: p.pdfPage!, source: sources.indexOf(from), ...(p.pdfRotate ? { rotate: p.pdfRotate } : {}), ...paint, ...text };
    });
    return {
      compose: {
        name: doc.fileName.replace(/\.pdf$/i, ""),
        title: doc.title,
        ...(doc.meta.language ? { language: doc.meta.language } : {}),
        meta: await shownMeta(doc.meta, state.pages, (path) => core.store.readOcr(path)),
        // An attachment or the data behind a form says once more what was blackened, or left where the page came from.
        ...(hidden || excerpt ? { pagesOnly: true } : {}),
        sources: sources.map(uri),
        pages,
      },
      rev: state.rev,
      meta: JSON.stringify(doc.meta),
      read: state.pages.every((p) => p.ocr !== null),
      hides: hidden,
    };
  }

  /** Under the lock: put the PDF into place, unless the document changed while it was made. */
  private async install(docId: string, job: BuildJob, out: { uri: string; bytes: number; text: string }): Promise<"placed" | "gone" | "changed"> {
    const { repo, files } = this.core.deps;
    const doc = await repo.getDocument(docId);
    // Deleted meanwhile: nobody needs the file; a restore builds it again.
    if (!doc || doc.trashedAt) return "gone";
    const { state } = await this.core.store.load(doc);
    if (state.rev !== job.rev || JSON.stringify(doc.meta) !== job.meta) return "changed";
    const path = pdfPath(doc);
    await files.adopt(out.uri, path, { move: true });
    // Whatever could not be written with the edit, in this run or an earlier one: from now on nobody would look.
    await planReminders(this.core.deps, doc, this.core.now());
    await this.core.listThumb(docId, state);
    // Until every page was read the index keeps what it was given, but nothing that is blackened now.
    const text = job.read || job.hides ? out.text : doc.text || out.text;
    const ready: DocumentRecord = { ...doc, fileStatus: "ready", sizeBytes: out.bytes, text };
    await repo.upsertDocument(ready);
    // An edit made while an earlier build ran has asked for one more; this was it.
    this.queue.drop(`build:${docId}`);
    await files.remove(`${systemPaths.pending}/${docId}`);
    if (this.core.deps.writeSidecars?.()) await this.writeSidecars(path, job.compose.meta, text);
    await this.core.store.collect(docId, (name) => this.core.isPinned(docId, name)).catch(() => 0);
    this.core.deps.changed?.();
    return "placed";
  }

  private async writeSidecars(path: string, meta: DocumentMeta, text: string): Promise<void> {
    const { files } = this.core.deps;
    const stem = path.replace(/\.pdf$/i, "");
    await files.write(`${stem}.json`, `${JSON.stringify(meta, null, 2)}\n`);
    const md = withFallback("core.toSidecarMarkdown", () => toSidecarMarkdown(meta, text ? [{ page: 1, text }] : []), () => null);
    if (md) await files.write(`${stem}.md`, md);
  }

  /** Page numbers and titles in the margins follow the order of the pages and the document's name. */
  private async renewMargins(doc: DocumentRecord, state: DocState): Promise<DocState> {
    const stale = state.pages.map((p, i) => hasMargins(p.layers) && JSON.stringify(p.stamped) !== JSON.stringify(this.core.infoFor(doc, i, state.pages.length)));
    if (!stale.some(Boolean)) return state;
    const pins = this.core.pins(doc.id);
    try {
      const pages: PageState[] = [];
      for (let i = 0; i < state.pages.length; i++) {
        const p = state.pages[i]!;
        pages.push(stale[i] ? await this.core.burn(p, this.core.infoFor(doc, i, state.pages.length), pins) : p);
      }
      const next = { ...state, pages };
      await this.core.amend(doc.id, next);
      await this.core.listThumb(doc.id, next, state);
      this.core.emit(doc.id, "images", next);
      return next;
    } finally {
      pins.release();
    }
  }

  // Text ---------------------------------------------------------------------------------------

  /** Text of all pages read so far, as the search index wants it. */
  private async textOf(state: DocState): Promise<string> {
    const out: string[] = [];
    for (const p of state.pages) {
      const ocr = p.ocr ? await this.core.store.readOcr(p.ocr) : null;
      if (ocr) out.push(visibleText(ocr, p.ocrTurn, p.layers, p.width, p.height).text);
    }
    return out.filter(Boolean).join("\n\n");
  }

  /** Store what was read, for pages that still look the same. */
  private store(docId: string, read: Map<string, Reading>): Promise<void> {
    const { core } = this;
    return core.lock.run(docId, async () => {
      const doc = await core.deps.repo.getDocument(docId);
      const state = await core.store.stored(docId);
      if (!doc || !state) return;
      const pins = core.pins(docId);
      try {
        let hit = false;
        let rebuild = false;
        const wants = new Set((await this.wanted()).get(docId));
        const pages: PageState[] = [];
        for (const p of state.pages) {
          const r = read.get(p.key);
          if (!r || p.ocr !== null || r.look !== lookOf(p, state.source)) {
            pages.push(p);
            continue;
          }
          const path = pins.file("json");
          await core.deps.files.write(path, JSON.stringify(r.ocr));
          const { ocrTurn: _old, ...rest } = p;
          pages.push({ ...rest, ocr: path, ...(r.turn ? { ocrTurn: r.turn } : {}) });
          hit = true;
          if (r.ocr.layout?.wants) wants.add(r.ocr.layout.wants);
          // What a page of a PDF says itself is in the file already: only the index has to know.
          if (!asReceived(state) && (r.ocr.from !== "pdf" || pdfMode(p) === "image")) rebuild = true;
        }
        if (!hit) return;
        await this.markWants(docId, [...wants]);
        const next = { ...state, ...(rebuild ? { rev: state.rev + 1 } : {}), pages };
        if (!rebuild) {
          await core.amend(docId, next);
          const text = await this.textOf(next);
          if (text) await core.deps.repo.upsertDocument({ ...doc, text });
          core.deps.changed?.();
        } else {
          // The PDF has to be written again with the words; mark it before the state says it has them.
          if (doc.fileStatus === "ready") await core.deps.repo.upsertDocument({ ...doc, fileStatus: "pending_pdf" });
          await core.amend(docId, next);
        }
        core.emit(docId, "text", next);
      } finally {
        pins.release();
      }
    });
  }

  /** The text imported PDFs bring along. */
  private async readPdfText(docId: string): Promise<void> {
    const { core } = this;
    const doc = await core.deps.repo.getDocument(docId);
    const loaded = doc && !doc.trashedAt ? await core.store.load(doc) : null;
    if (!doc || !loaded?.stored) return this.markUnread(docId, false);
    const { state } = loaded;
    const todo = state.pages.filter((p) => p.ocr === null && p.pdfPage !== undefined && !this.unreadable.has(`pdf:${p.key}`));
    const bySource = new Map<string, PageState[]>();
    for (const p of todo) {
      const s = core.sourceOf(doc, state, p);
      bySource.set(s, [...(bySource.get(s) ?? []), p]);
    }
    for (const [source, pages] of bySource) {
      for (let i = 0; i < pages.length; i += TEXT_BATCH) {
        const batch = pages.slice(i, i + TEXT_BATCH);
        for (const p of batch) this.unreadable.add(`pdf:${p.key}`);
        const texts = await core.deps.engine.pdfText(core.deps.files.uri(source), batch.map((p) => p.pdfPage!)).catch(() => [] as PageOcr[]);
        const read = new Map<string, Reading>();
        batch.forEach((p, k) => {
          const ocr = texts[k];
          // The text comes the way the file shows the page: a turn made here comes on top.
          if (ocr && ocr.words.length > 0) read.set(p.key, { look: lookOf(p, state.source), ocr, ...(p.pdfRotate ? { turn: p.pdfRotate } : {}) });
        });
        if (read.size > 0) await this.store(docId, read);
      }
    }
    // Recognising the pages of everything that comes in through sync would take hours: only on demand.
    if (asReceived(state)) return this.markUnread(docId, false);
    if (!this.queue.has(`build:${docId}`) && (await core.deps.repo.getDocument(docId))?.fileStatus === "pending_pdf") this.scheduleBuild(docId, 0);
    const left = (await core.store.stored(docId))?.pages.some((p) => p.ocr === null) ?? false;
    if (left) this.scheduleRead(docId);
    else await this.markUnread(docId, false);
  }

  private readable(p: PageState, state: DocState): boolean {
    return p.ocr === null && !this.unreadable.has(lookOf(p, state.source));
  }

  /** Recognise one page, then make room for more urgent work. */
  private async readNext(docId: string): Promise<void> {
    const { core } = this;
    const doc = await core.deps.repo.getDocument(docId);
    const state = doc && !doc.trashedAt ? await core.store.stored(docId) : null;
    if (!doc || !state) {
      this.reading.delete(docId);
      return this.markUnread(docId, false);
    }
    // Words the file brought along come first, a reading of the picture is only close to them. When the app starts, this job may come before theirs.
    if (!asReceived(state) && state.pages.some((p) => p.ocr === null && p.pdfPage !== undefined && !this.unreadable.has(`pdf:${p.key}`))) return this.readPdfText(docId);
    const todo = state.pages.filter((p) => this.readable(p, state));
    this.reading.set(docId, todo.length);
    const page = todo[0];
    if (page) await this.readPage(docId, page, false).catch(() => null);
    if (todo.length > 1) {
      this.scheduleRead(docId);
      return;
    }
    this.reading.delete(docId);
    await this.markUnread(docId, state.pages.some((p) => p.ocr === null && this.unreadable.has(lookOf(p, state.source))));
    this.core.emit(docId, "text", await core.store.stored(docId));
    if ((await core.deps.repo.getDocument(docId))?.fileStatus === "pending_pdf") this.scheduleBuild(docId, 0);
  }

  /**
   * Reads the page without its layers: text under a redaction is left out later, where it is used. A page without text has no words; one that can't be read throws.
   * `asked`: somebody wants this very page, perhaps before `readPdfText` has come to it.
   */
  async readPage(docId: string, page: PageState, urgent: boolean, asked = false): Promise<PageOcr> {
    const { look, ocr } = (asked && (await this.ownText(docId, page))) || (await this.look(docId, page, { urgent }));
    await this.store(docId, new Map([[page.key, { look, ocr }]]));
    return ocr;
  }

  /** The words the file itself has for a page. Somebody who opens a PDF right after it came in is faster than `readPdfText`, and a reading of the picture is only close to them. */
  private async ownText(docId: string, p: PageState): Promise<Reading | null> {
    if (p.pdfPage === undefined || p.pdfRotate) return null;
    const { core } = this;
    const doc = await core.must(docId);
    const { state } = await core.store.load(doc);
    const [ocr] = await core.deps.engine.pdfText(core.deps.files.uri(core.sourceOf(doc, state, p)), [p.pdfPage]).catch(() => []);
    return ocr?.words.length ? { look: lookOf(p, state.source), ocr } : null;
  }

  /** What stands on the page as it lies now; nothing is stored. */
  async look(docId: string, page: PageState, req: Omit<OcrRequest, "languages">): Promise<Reading> {
    const { core } = this;
    const { urgent } = req;
    if (!this.ocr) throw new DocsError("unsupported", "this device cannot recognise text");
    const now = async () => {
      const state = await core.store.stored(docId);
      return { p: state?.pages.find((x) => x.key === page.key) ?? page, source: state?.source };
    };
    let { p, source } = await now();
    if (p.image === "") {
      await this.draw(docId, [p.key], urgent);
      ({ p, source } = await now());
      if (p.image === "") throw new DocsError("failed", "the page has no picture to read");
    }
    const look = lookOf(p, source);
    const copy = await this.readingCopy(p, urgent);
    try {
      return { look, ocr: await this.ocr.page(copy ?? core.deps.files.uri(p.base ?? p.image), { ...req, languages: core.deps.languages?.() ?? [] }) };
    } catch (e) {
      if (!req.signal?.aborted) this.unreadable.add(look);
      throw e;
    } finally {
      if (copy) core.deps.engine.discard?.(copy);
    }
  }

  /** The page made for reading (`readingCopyOf`); null: read its picture. */
  private async readingCopy(p: PageState, urgent: boolean): Promise<string | null> {
    const { files, engine } = this.core.deps;
    const from = readingCopyOf(p, (file) => files.uri(file));
    if (!from) return null;
    const full = await engine.renderPage(from, { urgent }).then((r) => r.full, () => null);
    if (!full) return null;
    if (sameCut(full, p)) return full.uri;
    engine.discard?.(full.uri);
    return null;
  }

  // Pictures of PDF pages ---------------------------------------------------------------------

  /** Draw pages that have no picture yet. Calls for the same pages share the work. */
  draw(docId: string, keys: string[], urgent: boolean): Promise<void> {
    const id = `${docId}/${keys.join(",")}`;
    const running = this.drawing.get(id);
    if (running) return running;
    const p = this.drawNow(docId, new Set(keys), urgent).finally(() => this.drawing.delete(id));
    this.drawing.set(id, p);
    return p;
  }

  private async drawNow(docId: string, keys: Set<string>, urgent: boolean): Promise<void> {
    const { core } = this;
    const doc = await core.must(docId);
    const { state } = await core.store.load(doc);
    const todo = state.pages.filter((p) => keys.has(p.key) && p.image === "" && p.pdfPage !== undefined);
    const bySource = new Map<string, PageState[]>();
    for (const p of todo) {
      const s = core.sourceOf(doc, state, p);
      bySource.set(s, [...(bySource.get(s) ?? []), p]);
    }
    for (const [source, pages] of bySource) {
      const pics = await core.deps.engine.drawPdf(
        core.deps.files.uri(source),
        pages.map((p) => ({ page: p.pdfPage!, ...(p.pdfRotate ? { rotate: p.pdfRotate } : {}) })),
        { maxSide: DRAW_SIDE, urgent },
      );
      await core.lock.run(docId, async () => {
        const now = await core.deps.repo.getDocument(docId);
        if (!now) return;
        const { state: cur } = await core.store.load(now);
        const pins = core.pins(docId);
        try {
          const next = [...cur.pages];
          for (let i = 0; i < pages.length; i++) {
            const pic = pics[i];
            const at = next.findIndex((p) => p.key === pages[i]!.key);
            const p = next[at];
            // Turned, or drawn by another call, while this one was at it.
            if (!pic || !p || p.image !== "" || p.pdfRotate !== pages[i]!.pdfRotate) continue;
            next[at] = {
              ...p,
              image: await pins.take(pic.uri, { move: true }),
              thumb: await pins.take(pic.thumbUri, { move: true }),
              width: pic.width,
              height: pic.height,
              dpi: (p.dpi * pic.width) / p.width,
            };
          }
          const drawn = { ...cur, pages: next };
          // The list's picture first: later nothing would notice that it is missing.
          await core.listThumb(docId, drawn, cur);
          await core.amend(docId, drawn);
          core.emit(docId, "images", drawn);
          if (cur.pages[0]?.thumb !== next[0]?.thumb) core.deps.changed?.();
        } finally {
          pins.release();
        }
      });
    }
  }

  private async drawAhead(docId: string): Promise<void> {
    const state = await this.core.store.stored(docId);
    if (!state) return;
    const todo = state.pages.slice(0, DRAW_AHEAD).filter((p) => p.image === "" && p.pdfPage !== undefined);
    if (todo.length === 0) return;
    await this.draw(docId, todo.slice(0, DRAW_BATCH).map((p) => p.key), false);
    if (todo.length > DRAW_BATCH) this.queue.put(`draw:${docId}`, RANK.draw, 0, () => this.drawAhead(docId));
  }

  /** A document without a list picture: draw its first page. */
  private async ensureListThumb(docId: string): Promise<void> {
    const doc = await this.core.deps.repo.getDocument(docId);
    if (!doc || doc.trashedAt || (await this.core.deps.files.exists(thumbPath(docId)))) return;
    const { state } = await this.core.store.load(doc);
    const first = state.pages[0];
    if (!first) return;
    if (first.image === "") await this.draw(doc.id, [first.key], false);
    else await this.core.listThumb(doc.id, state);
  }
}

interface BuildJob {
  compose: ComposeJob;
  /** The state and document.json it was made from. */
  rev: number;
  meta: string;
  /** Every page was read. */
  read: boolean;
  /** Something is blackened. */
  hides: boolean;
}

interface Reading {
  look: string;
  ocr: PageOcr;
  turn?: Rotation;
}

/**
 * What a page looks like without its layers: the same value means the same picture was read. A page of a PDF doesn't
 * become another one by being drawn, only by another file behind it (a form that was filled in). `source`: of its
 * document's state; the user's own file, which can be moved, counts as none.
 */
export const lookOf = (p: PageState, source = ""): string => (p.pdfPage === undefined ? (p.base ?? p.image) : `pdf:${p.key}/${p.pdfSource ?? (isOwn(source) ? source : "")}:${p.pdfPage}:${p.pdfRotate ?? 0}`);

