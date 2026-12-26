/**
 * The user's own server in memory, as far as a phone asks it, with the pretend PDFs of `docs.ts`. What it takes and
 * refuses follows `addVersion` and `patchDocument` in `services/server/src/services/documents.ts`.
 */
import { isDeepStrictEqual } from "node:util";
import type { DocumentMeta } from "@freedomscan/schema";
import { sameTitle } from "@freedomscan/sync";
import { basicMeta } from "../../src/lib/basic-meta.ts";
import type { ServerFetch } from "../../src/lib/server/client.ts";
import { parsePdf, pdfBytes } from "./docs.ts";

type TextPage = { page: number; text: string };
interface Version {
  meta: DocumentMeta;
  file: Uint8Array;
  text: TextPage[];
  /** The version whose pages these are. */
  pagesOf: number;
  reason: string;
}
export interface ServerDoc {
  id: string;
  folder: string;
  needsReading: boolean;
  gone: boolean;
  versions: Version[];
}

class Refused extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, details?: unknown) {
    super(code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const TOLD_BY_THE_FILE = ["title", "type", "typeConfidence", "language", "documentDate", "tags", "sensitivity", "fields", "reminders"] as const;

/** The parts of a form. The pretend PDFs are texts, so the whole form is one. */
function partsOf(form: string | Uint8Array): Record<string, string> {
  const all = typeof form === "string" ? form : new TextDecoder().decode(form);
  const mark = all.slice(0, all.indexOf("\r\n"));
  return Object.fromEntries(
    all.split(mark).slice(1, -1).map((part) => {
      const cut = part.indexOf("\r\n\r\n");
      return [/name="(\w+)"/.exec(part.slice(0, cut))![1]!, part.slice(cut + 4, -2)];
    }),
  );
}

export class HomeServer {
  readonly base = "https://home.example.com";
  readonly login = { baseUrl: this.base, accessToken: "fss_1", to: "muster@example.com", accountId: "acc" };
  readonly docs = new Map<string, ServerDoc>();
  /** Every request, "POST /v1/documents/…". */
  readonly asked: string[] = [];
  /** It is from before papers were marked that nobody could read. */
  old = false;
  /** It is older than the app and can't read what a file says about itself: to it, that is the file of a stranger. */
  illiterate = false;
  /** Nobody answers. */
  away = false;
  /** Just before it answers a request that contains this text, once. */
  before: { asks: string; then: () => unknown } | null = null;
  private readonly log: string[] = [];
  private readonly folders = new Set<string>();
  private n = 0;
  private newId = () => `01HOME${String(++this.n).padStart(20, "0")}`;

  /** A paper came by link. */
  receive(title: string, pages: string[], o: { folder?: string; type?: DocumentMeta["type"]; text?: string[]; signed?: boolean } = {}): string {
    const meta = { ...basicMeta({ title, type: o.type ?? "other", region: "intl-us", source: "inbox_link", device: "", pages: pages.length }), documentDate: null, id: this.newId() };
    const text = (o.text ?? []).flatMap((t, i) => (t ? [{ page: i + 1, text: t }] : []));
    const file = pdfBytes({ pages, title, meta, ...(o.text ? { text: o.text } : {}), ...(o.signed ? { attached: ["/ByteRange [0 1 2 3]"] } : {}) });
    this.docs.set(meta.id, { id: meta.id, folder: o.folder ?? "Inbox/Ann", needsReading: true, gone: false, versions: [{ meta, file, text, pagesOf: 1, reason: "" }] });
    this.log.push(meta.id);
    return meta.id;
  }

  /** `createDocumentFromPdf`: what a phone sends stays byte for byte as it is, unless the file is a stranger's. */
  private take({ file, meta: said }: { file: string; meta: string }): ServerDoc {
    const { title: name, folderId, copy } = JSON.parse(said) as { title: string; folderId?: string; copy?: boolean };
    const pdf = parsePdf(new TextEncoder().encode(file));
    const own = this.illiterate || !pdf.meta ? null : pdf.meta;
    const taken = own ? this.docs.get(own.id) : undefined;
    if (taken && !copy) throw new Refused(409, "conflict", { id: taken.id, trashed: taken.gone });
    const folder = folderId ?? "Inbox";
    const base = own ?? { ...basicMeta({ title: name, type: "other", region: "intl-us", source: "upload", device: "", pages: pdf.pages.length }), documentDate: null };
    const title = own && sameTitle(own.title, name) ? own.title : name;
    const id = own && !taken ? own.id : this.newId();
    const meta = { ...base, id, title, folder, version: { ...base.version, number: 1 } };
    const d: ServerDoc = { id, folder, needsReading: false, gone: false, versions: [{ meta, file: own && !taken ? new TextEncoder().encode(file) : pdfBytes({ ...pdf, meta }), text: [], pagesOf: 1, reason: "" }] };
    this.docs.set(id, d);
    this.log.push(id);
    return d;
  }

  now(id: string): Version {
    return this.docs.get(id)!.versions.at(-1)!;
  }

  /** Somebody says something about it in a browser. */
  patch(id: string, { needsReading, reason = "", folderId, ...said }: Partial<DocumentMeta> & { needsReading?: boolean; reason?: string; folderId?: string }): void {
    const d = this.docs.get(id)!;
    const was = this.now(id);
    if (folderId) d.folder = folderId;
    const change = { ...said, ...(folderId ? { folder: folderId } : {}) };
    if (needsReading !== undefined) d.needsReading = needsReading;
    if (Object.keys(change).length > 0) this.put(d, { ...was.meta, ...change, ...(change.type ? { typeConfidence: 1 } : {}) }, was.file, was.text, was.pagesOf, reason);
    else this.log.push(id);
  }

  /** What a browser or a phone made of its file. */
  addVersion(id: string, form: { file: string; reason?: string; text?: string; basedOn?: string }, ifMatch?: number): void {
    const d = this.docs.get(id)!;
    const now = this.now(id);
    if (ifMatch !== undefined && ifMatch !== d.versions.length) throw new Refused(409, "conflict");
    const seen = form.basedOn === undefined ? now : d.versions[Number(form.basedOn) - 1];
    if (seen?.pagesOf !== now.pagesOf) throw new Refused(409, "conflict");
    const pdf = parsePdf(new TextEncoder().encode(form.file));
    const before = parsePdf(seen.file).meta;
    const sync = form.reason === "sync";
    const told = pdf.meta?.id === id ? TOLD_BY_THE_FILE.filter((k) => (sync ? k !== "title" || sameTitle(pdf.meta!.title, now.meta.title) : !isDeepStrictEqual(before?.[k], pdf.meta![k]))) : [];
    const meta = { ...now.meta, ...Object.fromEntries(told.map((k) => [k, pdf.meta![k]])) };
    const same = isDeepStrictEqual([pdf.pages, pdf.words ?? []], [parsePdf(now.file).pages, parsePdf(now.file).words ?? []]);
    const text = form.text === undefined ? now.text : (JSON.parse(form.text) as TextPage[]);
    if (form.text !== undefined && text.some((t) => t.text.trim())) d.needsReading = false;
    // (The words behind a picture are the file's own text from now on.)
    const file = pdfBytes({ ...pdf, text: pdf.pages.map((_, i) => pdf.words?.[i] || pdf.text?.[i] || "") });
    this.put(d, meta, file, text, same ? now.pagesOf : d.versions.length + 1, form.reason ?? "");
  }

  private put(d: ServerDoc, was: DocumentMeta, file: Uint8Array, text: TextPage[], pagesOf: number, reason: string): void {
    const meta = { ...was, version: { ...was.version, number: d.versions.length + 1 } };
    d.versions.push({ meta, file: pdfBytes({ ...parsePdf(file), meta, title: meta.title }), text, pagesOf, reason });
    this.log.push(d.id);
  }

  private summary(d: ServerDoc): object {
    const { meta, file } = this.now(d.id);
    const { id, title, type, documentDate, capturedAt, pages, sensitivity, tags } = meta;
    return { id, libraryId: "lib", folderId: d.folder, folderPath: d.folder, title, type, documentDate, capturedAt, pages, sensitivity, tags, needsReview: false, syncState: "synced", versionNumber: d.versions.length, sizeBytes: file.length, ...(d.needsReading && !this.old ? { needsReading: true } : {}) };
  }
  private detail(id: string): object {
    const d = this.docs.get(id);
    if (!d || d.gone) throw new Refused(404, "not_found");
    return { ...this.summary(d), fields: this.now(id).meta.fields, language: this.now(id).meta.language, versions: [], reminders: [], aiAccess: [] };
  }
  private listed(): ServerDoc[] {
    return [...this.docs.values()].filter((d) => !d.gone);
  }

  private answer(method: string, path: string, body: string | Uint8Array | undefined, ifMatch: number | undefined): unknown {
    const { pathname, searchParams: q } = new URL(path, this.base);
    const since = (at: string) => [...new Set(this.log.slice(Number(at)))].map((id) => this.docs.get(id)!);
    const [, id = "", rest = ""] = /^\/v1\/documents\/(01[^/]+)\/?(.*)$/.exec(pathname) ?? [];
    const folder = (p: string) => ({ id: p, path: p, name: p.split("/").at(-1), parentId: p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : null });
    if (pathname === "/v1/folders" && method === "POST") {
      const { name, parentId } = JSON.parse(String(body)) as { name: string; parentId: string | null };
      const path = parentId ? `${parentId}/${name}` : name;
      this.folders.add(path);
      return folder(path);
    }
    if (pathname === "/v1/folders") return [...new Set([...this.folders, ...this.listed().map((d) => d.folder)].flatMap((f) => f.split("/").map((_, i, all) => all.slice(0, i + 1).join("/"))))].map(folder);
    if (pathname === "/v1/documents" && method === "POST") return this.summary(this.take(partsOf(body!) as { file: string; meta: string }));
    if (pathname === "/v1/documents") {
      const from = Number(q.get("cursor") ?? 0);
      // (Two at a time: nobody may rely on getting all of them at once.)
      const all = this.listed().filter((d) => !q.get("folderId") || d.folder === q.get("folderId"));
      return { items: all.slice(from, from + 2).map((d) => this.summary(d)), nextCursor: from + 2 < all.length ? String(from + 2) : null };
    }
    if (pathname === "/v1/sync/changes") return { changes: since(q.get("cursor") ?? "0").map((d) => ({ documentId: d.id, kind: d.gone ? "trash" : "upsert", versionNumber: d.versions.length, folderPath: d.folder, title: this.now(d.id).meta.title, at: this.now(d.id).meta.capturedAt })), cursor: String(this.log.length), hasMore: false };
    if (pathname === "/v1/documents/changes" && !this.old) {
      const cursor = q.get("cursor");
      if (cursor !== null && !/^\d+$/.test(cursor)) throw new Refused(400, "validation");
      const touched = cursor === null ? [] : since(cursor);
      return { changed: touched.filter((d) => !d.gone).map((d) => this.summary(d)), gone: touched.filter((d) => d.gone).map((d) => d.id), cursor: String(this.log.length), total: this.docs.size, versions: 0 };
    }
    if (pathname.startsWith("/v1/files/")) return this.now(pathname.slice("/v1/files/".length)).file;
    if (id && rest === "file") return { url: `/v1/files/${id}`, expiresAt: "" };
    if (id && method === "PATCH") this.patch(id, JSON.parse(String(body)) as object);
    if (id && method === "POST" && rest === "versions") this.addVersion(id, partsOf(body!) as { file: string }, ifMatch);
    if (id) return this.detail(id);
    throw new Refused(404, "not_found");
  }

  fetch: ServerFetch = async (url, init) => {
    const { method } = init;
    const path = url.slice(this.base.length);
    this.asked.push(`${method} ${path}`);
    if (this.away) throw new TypeError("Network request failed");
    const said = (status: number, body: unknown) => new Response(body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body), { status });
    try {
      if (this.before && `${method} ${path}`.includes(this.before.asks)) {
        const { then } = this.before;
        this.before = null;
        await then();
      }
      const ifMatch = /^"(\d+)"$/.exec(new Headers(init.headers).get("if-match") ?? "")?.[1];
      return said(200, this.answer(method, path, init.body, ifMatch === undefined ? undefined : Number(ifMatch)));
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return said(e.status, { error: { code: e.code, message: e.code, details: e.details } });
    }
  };
}
