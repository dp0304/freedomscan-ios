/**
 * Reads for the user's own server. A paper that came by link as photos or a scan is only a picture over there: the
 * server has no reader, this phone has one. What stands on it goes back as the paper's next version, with its text, its
 * kind and its values, so that it is found and remembered everywhere. A browser that is open does the same
 * (`apps/web/src/features/upload/received.ts`), perhaps at this very moment: the server takes the first answer, and what
 * somebody has said about the paper meanwhile stays (`addVersion` in `services/server/src/services/documents.ts`).
 */
import { documentDateFor, extractFields, processCapture } from "@freedomscan/core";
import { readDocumentFields } from "@freedomscan/ocr/documents";
import type { DocumentDetail, DocumentMeta, DocumentSummary, DocumentType, Field, Locale, RegionCode } from "@freedomscan/schema";
import { buildMultipart } from "@freedomscan/sync";
import type { ComposePage, DocEngine } from "../library/doc-engine.ts";
import { isOwn } from "../library/doc-core.ts";
import type { DocsApi } from "../library/docs-api.ts";
import type { PageOcr, PageState } from "../library/pages.ts";
import { pdfPathOf } from "../library/place.ts";
import type { LibraryRepository } from "../library/types.ts";
import { corePage, isUnread } from "../read/page-text.ts";
import type { SqlSyncStore } from "../sync/store.ts";
import { serverCall, ServerError, type ServerFetch, type ServerLogin } from "./client.ts";

// What waits over there ----------------------------------------------------------------------------

/** A longer scan would keep the phone busy for minutes that nobody has asked for. It is read page by page when somebody opens it. */
const MOST_PAGES = 40;

export interface Waiting {
  /** Where the next look goes on. */
  cursor: string;
  papers: Record<string, WaitingPaper>;
}
export interface WaitingPaper {
  pages: number;
  version: number;
  /** How often reading it was begun here, and which readers there were. */
  tries?: number;
  readers?: string;
}

/** (`needsReading`: servers know it since 24 December 2026.) */
type Unread = { needsReading?: boolean };
type Listed = Pick<DocumentSummary, "id" | "pages" | "versionNumber"> & Unread;
type Paper = DocumentDetail & Unread;

const failedWith = (e: unknown, status: number): boolean => e instanceof ServerError && e.status === status;

/** The papers without a reader, going on from the last look. Null: a server from before, which doesn't tell. */
export async function whatWaits(fetch: ServerFetch, login: ServerLogin, last: Waiting | null): Promise<Waiting | null> {
  const get = <T>(path: string) => serverCall<T>(fetch, login.baseUrl, `GET ${path}`, { token: login.accessToken });
  const since = (cursor?: string) => get<{ changed: Listed[]; gone: string[]; cursor: string; startOver?: boolean }>(`/v1/documents/changes${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
  const papers: Waiting["papers"] = {};
  const note = (d: Listed) => {
    if (!d.needsReading || d.pages < 1 || d.pages > MOST_PAGES) return;
    const known = last?.papers[d.id];
    papers[d.id] = known?.version === d.versionNumber ? known : { pages: d.pages, version: d.versionNumber };
  };
  try {
    // (A cursor that means nothing to it is as good as none.)
    const news = last && (await since(last.cursor).catch((e: unknown) => (failedWith(e, 400) ? null : Promise.reject(e))));
    if (news && !news.startOver) {
      Object.assign(papers, last.papers);
      for (const id of [...news.gone, ...news.changed.map((d) => d.id)]) delete papers[id];
      news.changed.forEach(note);
      return { cursor: news.cursor, papers };
    }
    // All of them, and where to go on first: what changes meanwhile comes again.
    const { cursor } = await since();
    let next: string | null = "";
    while (next !== null) {
      const page: { items: Listed[]; nextCursor: string | null } = await get(`/v1/documents?limit=200${next ? `&cursor=${encodeURIComponent(next)}` : ""}`);
      page.items.forEach(note);
      next = page.nextCursor;
    }
    return { cursor, papers };
  } catch (e) {
    if (failedWith(e, 404)) return null;
    throw e;
  }
}

// What a paper says --------------------------------------------------------------------------------

/** Kind and values stand on the first pages. */
const TELLING_PAGES = 8;

export interface Findings {
  /** Left out: nothing is known but the text. */
  change?: { type?: DocumentType; typeConfidence?: number; fields: Field[]; documentDate: string | null };
  language?: string;
}

/** What the pages say that nobody has said about the paper yet. Its name is not touched: it was given one when it came. */
export function findingsOf(paper: Pick<Paper, "type" | "fields" | "documentDate" | "capturedAt">, read: readonly PageOcr[], o: { locale: Locale; region: RegionCode }): Findings {
  const kind = paper.type === "other" ? null : paper.type;
  if (kind && paper.fields.length > 0) return {};
  const first = read.slice(0, TELLING_PAGES);
  const pages = first.map((ocr, i) => corePage(ocr, i + 1));
  const layouts = first.flatMap(({ layout }, i) => (layout ? [{ ...layout, page: i + 1 }] : []));
  const from = { ...o, now: new Date(paper.capturedAt) };
  // Tables and boxes say more about an invoice than its text alone.
  const readFields = (type: DocumentType) => (layouts.length === pages.length ? readDocumentFields({ ...from, doc: layouts, type }).fields : extractFields({ ...from, pages, type }));
  if (kind) {
    const fields = readFields(kind);
    return fields.length > 0 ? { change: { fields, documentDate: paper.documentDate ?? documentDateFor(kind, fields) } } : {};
  }
  const { meta } = processCapture({ ...from, pages, readFields });
  return {
    ...(meta.language ? { language: meta.language } : {}),
    ...(meta.type === "other" ? {} : { change: { type: meta.type, ...(meta.typeConfidence === undefined ? {} : { typeConfidence: meta.typeConfidence }), fields: meta.fields, documentDate: paper.documentDate ?? meta.documentDate ?? null } }),
  };
}

/** A change would break the signature of a signed PDF. */
export function isSigned(pdf: Uint8Array): boolean {
  const mark = [..."/ByteRange"].map((c) => c.charCodeAt(0));
  for (let i = pdf.indexOf(mark[0]!); i >= 0; i = pdf.indexOf(mark[0]!, i + 1)) if (mark.every((c, k) => pdf[i + k] === c)) return true;
  return false;
}

// The work -----------------------------------------------------------------------------------------

export interface ReadingDeps {
  fetch: ServerFetch;
  login: () => Promise<ServerLogin>;
  /** What the sync knows about the papers; null once the phone is signed out. */
  records: () => Promise<Pick<SqlSyncStore, "get" | "localIds" | "arrivals" | "getUnread" | "setUnread"> | null>;
  repo: Pick<LibraryRepository, "getDocument">;
  /** Hash of a file of the library, as the sync makes it. */
  hashOf: (path: string) => Promise<string>;
  docs: Pick<DocsApi, "state" | "uri" | "pageText">;
  engine: Pick<DocEngine, "compose" | "discard"> & {
    /** The data a file carries about its document; null for a file of others. */
    papersIn: (uri: string) => Promise<DocumentMeta | null>;
    bytes: (uri: string) => Promise<Uint8Array>;
  };
  /** Which scripts can be read here. */
  readers: () => string;
  /** The address of the screen that is open; null while the app is not in front. */
  front: () => string | null;
  /** A paper went out: its new version comes back with the next sync pass. */
  sent: () => void;
  locale: Locale;
  region: RegionCode;
  /** What the version with the text is called in the paper's history. */
  reason: string;
  pause?: (ms: number) => Promise<void>;
}

/** A file that is too much for the phone takes the app with it. That must not happen at every start. */
const TRIES = 2;
/** The phone is in use for something else: each paper is followed by a rest as long as the work was, up to this. */
const REST_MS = 20_000;
/** So long until the next look at a paper that somebody has open. */
const OPEN_MS = 20_000;
/** How often a paper is sent that others give names and tags meanwhile. */
const SENDS = 3;
/** Many photos take their time over the air. */
const SEND_MS = 180_000;

type Outcome =
  /** It has its text now, from here or from elsewhere, or there is nothing to read on it. */
  | "done"
  /** There is no reader for its script on this phone. */
  | "lacks"
  /** Somebody has it open: a new version would come between them and their work. */
  | "open"
  /** Its file is not here yet, or not any more. */
  | "later";

/** The server is away or busy, or the phone was signed out: the paper is as good as before. */
const isAway = (e: unknown): boolean => e instanceof ServerError && (e.status === null || e.status === 401 || e.status === 429 || e.status >= 500);

/** Its pages are those of the file that came in, as they were. */
const untouched = (p: PageState, i: number): boolean => p.pdfPage === i && !p.pdfRotate && !p.pdfSource && p.layers.length === 0;

/** One of these for each connection. */
export class ServerReading {
  private readonly d: ReadingDeps;
  private readonly pause: (ms: number) => Promise<void>;
  private known: Waiting | null | undefined;
  /** Not to be looked at again until something has come in. */
  private readonly aside = new Set<string>();
  private asked = false;
  private over = false;
  private running: Promise<void> | null = null;

  constructor(d: ReadingDeps) {
    this.d = d;
    this.pause = d.pause ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  /** Something may have come in: asks what waits, and reads until nothing does or the app is left. */
  look(): Promise<void> {
    if (this.over || this.d.front() === null) return Promise.resolve();
    this.asked = true;
    return (this.running ??= this.work()
      // Next time.
      .catch(() => undefined)
      .finally(() => {
        this.running = null;
        // (Asked for in the very moment it came to its end.)
        if (this.asked) void this.look();
      }));
  }

  /** The connection has ended, or the app speaks another language now. */
  stop(): void {
    this.over = true;
  }

  private async work(): Promise<void> {
    while (!this.over && this.d.front() !== null) {
      if (this.asked) {
        this.asked = false;
        await this.ask();
      }
      const next = await this.next();
      if (!next) return;
      if (next === "open") {
        await this.pause(OPEN_MS);
        continue;
      }
      const began = Date.now();
      await this.take(...next);
      await this.pause(Math.min(Date.now() - began, REST_MS));
    }
  }

  private async ask(): Promise<void> {
    const { d } = this;
    if (this.known === undefined) this.known = JSON.parse((await (await d.records())?.getUnread()) ?? "null") as Waiting | null;
    this.aside.clear();
    this.known = await whatWaits(d.fetch, await d.login(), this.known);
    await this.keep();
  }

  private async keep(): Promise<void> {
    if (this.known) await (await this.d.records())?.setUnread(JSON.stringify(this.known));
  }

  private async note(id: string, paper: WaitingPaper | null): Promise<void> {
    if (!this.known) return;
    if (paper) this.known.papers[id] = paper;
    else delete this.known.papers[id];
    await this.keep();
  }

  /** The short ones first. */
  private async next(): Promise<[id: string, paper: WaitingPaper] | "open" | null> {
    const readers = this.d.readers();
    let open = false;
    for (const [id, paper] of Object.entries(this.known?.papers ?? {}).sort(([, a], [, b]) => a.pages - b.pages)) {
      if (this.aside.has(id) || (paper.readers === readers && (paper.tries ?? 0) >= TRIES)) continue;
      const here = await this.here(id, paper.version);
      if (here && !this.isOpen(here.id)) return [id, paper];
      if (here) open = true;
    }
    return open ? "open" : null;
  }

  private isOpen(localId: string): boolean {
    return this.d.front()?.includes(localId) === true;
  }

  /** The paper on this phone, with the file that came from there in this version. Null: not here yet, changed here, or thrown away. */
  private async here(id: string, version: number): Promise<{ id: string; file: string; pages: PageState[] } | null> {
    const { d } = this;
    const store = await d.records();
    const local = (await store?.localIds([id]))?.get(id);
    const rec = local ? await store?.get(local) : null;
    if (!local || !rec || rec.etag !== String(version) || rec.dirty || rec.pendingOp || rec.trashedAt || (await store?.arrivals())?.has(local)) return null;
    const doc = await d.repo.getDocument(local);
    if (!doc || doc.trashedAt || doc.fileStatus !== "ready") return null;
    const file = pdfPathOf(doc);
    // (Changed since the last pass: the sync doesn't know yet.)
    if ((await d.hashOf(file).catch(() => null)) !== rec.contentHash) return null;
    const { pages, source } = await d.docs.state(local);
    return source !== undefined && !isOwn(source) && pages.every(untouched) ? { id: local, file, pages } : null;
  }

  private async take(id: string, paper: WaitingPaper): Promise<void> {
    const readers = this.d.readers();
    const before = paper.readers === readers ? (paper.tries ?? 0) : 0;
    await this.note(id, { ...paper, readers, tries: before + 1 });
    let out: Outcome;
    try {
      out = await this.read(id, paper.version);
    } catch (e) {
      // (Otherwise the try counts: next time it may work, and after that it won't.)
      if (isAway(e)) {
        await this.note(id, paper);
        throw e;
      }
      return;
    }
    if (out === "later") this.aside.add(id);
    await this.note(id, out === "done" ? null : out === "lacks" ? { ...paper, readers, tries: TRIES } : paper);
  }

  private async read(id: string, version: number): Promise<Outcome> {
    const { d } = this;
    const login = await d.login();
    const at = `/v1/documents/${encodeURIComponent(id)}` as const;
    const ask = () => serverCall<Paper>(d.fetch, login.baseUrl, `GET ${at}`, { token: login.accessToken }).catch((e: unknown) => (failedWith(e, 404) ? null : Promise.reject(e)));
    const change = (body: object) => serverCall(d.fetch, login.baseUrl, `PATCH ${at}`, { token: login.accessToken, body });
    // (Null: thrown away over there.)
    if (!(await ask())?.needsReading) return "done";

    const here = await this.here(id, version);
    if (!here) return "later";
    const read: PageOcr[] = [];
    for (const { key } of here.pages) {
      if (this.over || d.front() === null) return "later";
      read.push(await d.docs.pageText(here.id, key, { urgent: false }));
    }
    const text = read.flatMap((p, i) => (p.text.trim() && !isUnread(p) ? [{ page: i + 1, text: p.text }] : []));
    if (text.length === 0) {
      if (read.some(isUnread)) return "lacks";
      // A photo of a dog: no other app has to look.
      await change({ needsReading: false });
      return "done";
    }

    let refused = 0;
    for (let i = 0; i < SENDS; i++) {
      const paper = await ask();
      if (!paper?.needsReading) return "done";
      // It has other pages now, not only another name: they have to come in first.
      if (paper.versionNumber === refused || !(await this.here(id, version))) return "later";
      const found = findingsOf(paper, read, d);
      const file = await this.withText(paper, here, read, found);
      if (this.isOpen(here.id)) return "open";
      if (this.over) return "later";
      const form = buildMultipart([
        { name: "file", fileName: "paper.pdf", contentType: "application/pdf", body: file.bytes },
        { name: "reason", body: d.reason },
        { name: "text", body: JSON.stringify(text) },
        { name: "basedOn", body: String(version) },
      ]);
      try {
        await serverCall(d.fetch, login.baseUrl, `POST ${at}/versions`, { token: login.accessToken, form, ifMatch: paper.versionNumber, ms: SEND_MS });
      } catch (e) {
        if (!failedWith(e, 409)) throw e;
        refused = paper.versionNumber;
        continue;
      }
      if (found.change && !file.tells) await change({ ...found.change, typeConfidence: undefined, reason: d.reason });
      d.sent();
      return "done";
    }
    return "later";
  }

  /** The paper's file with the text behind its pictures. `tells`: what was found stands in it, too, and the server takes it from there: one version, which is there as a whole or not at all. */
  private async withText(paper: Paper, here: { id: string; file: string }, read: readonly PageOcr[], { change, language }: Findings): Promise<{ bytes: Uint8Array; tells: boolean }> {
    const { docs, engine } = this.d;
    const uri = docs.uri(here.file);
    const papers = await engine.papersIn(uri);
    const bytes = await engine.bytes(uri);
    if (papers?.id !== paper.id || isSigned(bytes)) return { bytes, tells: false };
    const { pages } = await docs.state(here.id);
    const out = await engine.compose({
      name: "paper",
      title: paper.title,
      ...(language ? { language } : {}),
      meta: { ...papers, ...change, ...(language ? { language } : {}) },
      sources: [uri],
      // (A page in a script nobody here reads stays a picture: its scraps would only look as if it had been read.)
      pages: pages.map((p, i): ComposePage => ({ copy: i, ...(p.ocr && !isUnread(read[i]) ? { text: { uri: docs.uri(p.ocr), ...(p.ocrTurn ? { turn: p.ocrTurn } : {}) } } : {}) })),
    });
    try {
      return { bytes: await engine.bytes(out.uri), tells: true };
    } finally {
      engine.discard?.(out.uri);
    }
  }
}
