/**
 * Filing in the background (§8.3 steps 4–9): once the pages of a new document were read, its type,
 * name, fields, folder and reminders are worked out. What the user decided stays as it is
 * (`lib/library/filing.ts`). The list of documents still to do is kept in the library, so nothing is
 * forgotten when the app closes.
 */
import { processCapture, type OcrPage } from "@freedomscan/core";
import { type DocPage, readDocumentFields } from "@freedomscan/ocr/documents";
import { confidenceLevel, type CaptureMode, type DocumentType } from "@freedomscan/schema";
import { asSaved, fileDocument, type ToFile } from "../lib/library/filing.ts";
import { systemPaths } from "../lib/library/files.ts";
import { resolveTargetFolder } from "../lib/library/folders.ts";
import { draftNeedsReview } from "../lib/pipeline/document.ts";
import { corePage, isUnread } from "../lib/read/page-text.ts";
import type { AppContextValue } from "../state/app.tsx";
import { docs } from "./docs.ts";
import { deviceName } from "./platform.ts";
import { rules, type Ruling } from "./rules.ts";

export interface ToOrganize extends ToFile {
  mode: CaptureMode;
}

/** What was decided for a document, for the note on its page. */
export interface Organized {
  type: DocumentType;
  title: string;
  folderPath: string;
  /** The rule of the user that put it there, or gave it its tags. */
  rule?: string;
}

export { corePage };

type App = Pick<AppContextValue, "library" | "deps" | "locale" | "region" | "namer" | "refresh" | "syncReminders">;

const FILE = `${systemPaths.dir}/organize.json`;
/** Name, type and fields stand on the first pages. */
const MAX_PAGES = 8;

let app: App | null = null;
let todo: Record<string, ToOrganize> = {};
let loaded: Promise<void> | null = null;
/** The list on disk is known. Until then nothing is written over it. */
let known = false;
const busy = new Set<string>();
/** Results of this run of the app, until the user has seen them. */
const fresh = new Map<string, Organized>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

async function load(): Promise<void> {
  const files = app?.library?.files;
  if (!files || known) return;
  try {
    const text = (await files.exists(FILE)) ? await files.readText(FILE) : "{}";
    if (files !== app?.library?.files || known) return;
    known = true;
    // What was added meanwhile is newer.
    todo = { ...(JSON.parse(text) as Record<string, ToOrganize>), ...todo };
  } catch {
    // Can't be read now: the next writing tries again. Or it is damaged, then there is nothing to be had from it.
  }
}

async function store(): Promise<void> {
  await load();
  if (known) await app?.library?.files.write(FILE, JSON.stringify(todo)).catch(() => undefined);
}

async function organize(id: string): Promise<void> {
  const { library, deps } = app ?? {};
  if (!todo[id] || !library || !deps || busy.has(id)) return;
  busy.add(id);
  try {
    const doc = await library.repo.getDocument(id);
    if (doc && !doc.trashedAt) {
      const state = await docs.state(id);
      const pages: OcrPage[] = [];
      const layouts: DocPage[] = [];
      let unread = 0;
      let blank = 0;
      for (const [i, p] of state.pages.slice(0, MAX_PAGES).entries()) {
        const ocr = await docs.pageText(id, p.key);
        pages.push(corePage(ocr, i + 1));
        if (ocr?.layout) layouts.push({ ...ocr.layout, page: i + 1 });
        // (The code lines of a passport say what it is in any country.)
        if (isUnread(ocr) && !ocr.text.includes("<<<")) unread++;
        else if (!ocr.text.trim()) blank++;
      }
      // A letter of which only the telephone number could be read is no business card: it stays on the list until there is a reader for it.
      if (unread > 0 && unread + blank === pages.length) return;
      // Nothing to go by (a photo, a drawing): the document keeps the name it was saved with.
      if (pages.some((p) => p.text.trim())) await file(id, pages, layouts);
    }
    delete todo[id];
    await store();
    app?.refresh();
    void app?.syncReminders();
    emit();
  } catch {
    // Read again at the next start.
  } finally {
    busy.delete(id);
  }
}

async function file(id: string, pages: OcrPage[], layouts: DocPage[]): Promise<void> {
  const { library, deps, locale, region, namer } = app as App;
  const saved = await library?.repo.getDocument(id);
  const begun = todo[id];
  if (!library || !deps || !saved || !begun) return;
  const captured = new Date(saved.capturedAt);
  // Tables and boxes say more about an invoice than its text alone.
  let ruling: Ruling | null = null;
  const readFields = (t: DocumentType) => readDocumentFields({ doc: layouts, type: t, locale, region, now: captured }).fields;
  const r = processCapture({ pages, mode: begun.mode, locale, region, device: deviceName, now: captured, id, ...(layouts.length === pages.length ? { readFields } : {}) });
  const doc = await fileDocument(
    id,
    () => todo[id] ?? begun,
    {
      meta: r.meta,
      name: r.fileName,
      folder: async (type) =>
        r.folderKey ? resolveTargetFolder(library.repo, library.files, { folderOverride: null, folderKey: r.folderKey, type, documentDate: r.meta.documentDate ?? null }, namer, { year: captured.getFullYear() }) : null,
      review: (type, chosen) => draftNeedsReview({ meta: { ...r.meta, type }, fileName: r.fileName, folderKey: r.folderKey, folderOverride: null, typeConfirmed: chosen }),
      rule: async (d, own) => {
        ruling = await rules.rule(d, pages.map((p) => p.text).join("\n")).catch(() => null);
        return ruling && { ...ruling, sure: own || !ruling.byKind || confidenceLevel(r.meta.typeConfidence ?? 0) === "high" };
      },
    },
    deps,
  );
  // (What a function sets is no news to the compiler.)
  const ruled = ruling as Ruling | null;
  const took = ruled !== null && (ruled.folder?.path === doc.folderPath || (ruled.folder === null && ruled.tags.length > 0));
  if (took) await rules.filed(ruled.id, id, ruled.folder?.path ?? null);
  if (doc.type !== "other" || took) fresh.set(id, { type: doc.type, title: doc.title, folderPath: doc.folderPath, ...(took ? { rule: ruled.id } : {}) });
  // Somebody chose the folder before anything was read: that says where such papers go, too.
  if (todo[id]?.folder ?? begun.folder) {
    const chosen = await library.repo.findFolderByPath(doc.folderPath);
    if (chosen) void rules.moved([doc], chosen, false);
  }
}

export const organizer = {
  /** Bound to the open library by the root layout; returns the function that stops it. */
  start(next: App): () => void {
    if (next.library !== app?.library) {
      // Another library has a list of its own.
      todo = {};
      known = false;
      loaded = null;
    }
    app = next;
    if (!next.library) return () => undefined;
    loaded ??= load();
    const stop = docs.onChange("*", (e) => {
      if (e.kind === "text" && todo[e.docId] && docs.status(e.docId).reading === 0) void organize(e.docId);
    });
    void loaded.then(async () => {
      for (const id of Object.keys(todo)) {
        const s = docs.status(id);
        const state = await docs.state(id).catch(() => null);
        if (!state) delete todo[id];
        else if (s.reading === 0 && state.pages.every((p) => p.ocr)) await organize(id);
      }
    });
    return stop;
  },

  async add(id: string, job: ToOrganize): Promise<void> {
    await loaded;
    const doc = await app?.library?.repo.getDocument(id).catch(() => null);
    todo[id] = { ...job, ...(doc ? { was: asSaved(doc) } : {}) };
    await store();
    emit();
    // Already read (imported text, very fast phones).
    const state = await docs.state(id).catch(() => null);
    if (state && state.pages.every((p) => p.ocr)) void organize(id);
  },

  /** The user named or filed the document meanwhile. */
  decided(id: string, what: Partial<Pick<ToOrganize, "title" | "folder" | "type">>): void {
    fresh.delete(id);
    if (todo[id]) {
      todo[id] = { ...todo[id], ...what };
      void store();
    }
    emit();
  },

  pending: (id: string): boolean => todo[id] !== undefined,
  result: (id: string): Organized | null => fresh.get(id) ?? null,
  /** The note was read. */
  seen(id: string): void {
    if (fresh.delete(id)) emit();
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
