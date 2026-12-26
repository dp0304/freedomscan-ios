/**
 * A phone in memory: the app's own file store on the stand-in disk (`expo-files.ts`), its SQLite index, the
 * document service with a pretend engine, and the order in which the app starts. The disk counts every step,
 * so a test can end the app after each of them and look at what the next start makes of it.
 */
import type { DocumentMeta } from "@freedomscan/schema";
import { basicMeta } from "../../src/lib/basic-meta.ts";
import type { DocServiceDeps } from "../../src/lib/library/doc-core.ts";
import { DocService } from "../../src/lib/library/doc-service.ts";
import { finishOpenWork, purgeExpiredTrash, type DocumentDeps } from "../../src/lib/library/documents.ts";
import { initLibraryLayout, type FileStore } from "../../src/lib/library/files.ts";
import { ensureFolder, repairFolders } from "../../src/lib/library/folders.ts";
import { filesOf } from "../../src/lib/library/page-store.ts";
import type { DocState, NewPage } from "../../src/lib/library/pages.ts";
import { placeOf } from "../../src/lib/library/place.ts";
import { needsRebuild, rebuildIndex } from "../../src/lib/library/rebuild.ts";
import { SqliteLibraryRepository, type SqlDb } from "../../src/lib/library/sqlite.ts";
import type { DocumentRecord, LibraryRepository } from "../../src/lib/library/types.ts";
import { remindersFor, toReminderRecords } from "../../src/lib/reminders.ts";
import { sqlDirtyQueue, trackLibraryChanges, type DirtyQueue } from "../../src/lib/sync/bridge.ts";
import { ExpoFileStore } from "../../src/native/files.ts";
import { FakeEngine, namer, parsePdf, type FakePdf } from "./docs.ts";
import { Disk, phone as current, type Cut } from "./expo-files.ts";
import { openNodeSqlite } from "./node-sqlite.ts";

const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);

/** The database as the phone has it: every write is a step that needs room. */
function sqlOn(disk: Disk, db: SqlDb): SqlDb {
  const write = async <T>(sql: string, run: () => Promise<T>): Promise<T> => {
    await null;
    disk.step(`sql ${sql.replace(/\s+/g, " ").trim().slice(0, 60)}`, true);
    return run();
  };
  const read = async <T>(run: () => Promise<T>): Promise<T> => {
    await null;
    disk.alive("sql read");
    return run();
  };
  // Tables that are there, and a journal mode that is set, write nothing.
  const idle = (sql: string) => /^\s*(CREATE (TABLE|INDEX) IF NOT EXISTS|PRAGMA journal_mode)/.test(sql);
  return {
    execAsync: (sql) => (idle(sql) ? read(() => db.execAsync(sql)) : write(sql, () => db.execAsync(sql))),
    runAsync: (sql, params) => write(sql, () => db.runAsync(sql, params)),
    getAllAsync: (sql, params) => read(() => db.getAllAsync(sql, params)),
    getFirstAsync: (sql, params) => read(() => db.getFirstAsync(sql, params)),
  };
}

export interface Phone {
  disk: Disk;
  sql: SqlDb;
  repo: LibraryRepository;
  rawRepo: LibraryRepository;
  dirty: DirtyQueue;
  files: FileStore;
  engine: FakeEngine;
  docs: DocService;
  deps: DocumentDeps;
  now: () => Date;
  /** A page whose picture is called `name`. */
  page(name: string, more?: Partial<NewPage>): NewPage;
  /** Everything in the background is done, or has failed. */
  quiet(): Promise<void>;
  /** The app is gone (it was switched off already, or is now) and starts again on what lies on the disk. */
  restart(): Promise<Phone>;
}

let runs = 0;

export async function newPhone(opts: { now?: () => Date; disk?: Disk; db?: SqlDb } = {}): Promise<Phone> {
  const disk = opts.disk ?? new Disk();
  const db = opts.db ?? openNodeSqlite();
  const now = opts.now ?? (() => new Date());
  current.disk = disk;
  const files = new ExpoFileStore("Library");
  await initLibraryLayout(files, "en");
  const sql = sqlOn(disk, db);
  const rawRepo = new SqliteLibraryRepository(sql);
  await rawRepo.init();
  const dirty = await sqlDirtyQueue(sql);
  const repo = trackLibraryChanges(rawRepo, dirty);
  const at = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ""));
  const engine = new FakeEngine({
    rootUri: files.rootUri,
    cache: `file:///cache/run${++runs}-`,
    outside: {
      get: (uri) => (disk.alive(uri), disk.files.get(at(uri))),
      set: (uri, data) => disk.put(at(uri), data, false),
      delete: (uri) => disk.drop(at(uri)),
    },
    read: (rel) => files.read(rel),
  });
  const newMeta: DocServiceDeps["newMeta"] = (d) => basicMeta({ ...d, region: "intl-us", device: "test" });
  const inbox = () => ensureFolder(repo, files, "inbox", namer, { year: 2026 });
  const docs = new DocService({ repo, files, engine, author: { kind: "device", device: "test" }, newMeta, inbox, quietMs: 1, now });
  if (await needsRebuild(rawRepo, files)) {
    const readMeta = async (path: string) => {
      const data = await files.read(path);
      return pdfOf(data)?.meta ?? null;
    };
    await rebuildIndex({ repo, files, newMeta, inbox, now, readMeta, namers: [namer], received: (id) => docs.background.received(id) });
  }
  const deps: DocumentDeps = { repo, files, docs, now };
  await repairFolders(repo, files).catch(() => undefined);
  await finishOpenWork({ ...deps, replaced: (id) => docs.replacedByPdf(id) }).catch(() => undefined);
  await docs.resume().catch(() => undefined);
  await purgeExpiredTrash(deps).catch(() => undefined);
  const quiet = () => docs.background.queue.drained();
  return {
    disk,
    sql,
    repo,
    rawRepo,
    dirty,
    files,
    engine,
    docs,
    deps,
    now,
    page: (name, more = {}) => ({ uri: engine.put(name), width: 1000, height: 1414, ...more }),
    quiet,
    restart: async () => {
      disk.on = false;
      docs.close();
      // What still ran finds the phone off and ends.
      await quiet();
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      disk.restart();
      return newPhone({ ...opts, disk, db });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// What a user has
// ---------------------------------------------------------------------------------------------

export interface Shelf {
  title: string;
  file: string;
  folder: string;
  trashed: boolean;
  /** What the pages of the document's PDF show. */
  pages: string[] | null;
}

const LIB = "/documents/Library";
const HIDDEN = `${LIB}/.freedomscan`;

const fileOf = (d: DocumentRecord): string => `${LIB}/${placeOf(d)}`;

const pdfOf = (data: Uint8Array): FakePdf | null => {
  try {
    return parsePdf(data);
  } catch {
    return null;
  }
};
const pdfAt = (disk: Disk, at: string): FakePdf | null => (disk.files.has(at) && !disk.torn.has(at) ? pdfOf(disk.files.get(at)!) : null);

async function rows(p: Phone): Promise<DocumentRecord[]> {
  const listed = [...(await p.rawRepo.listDocuments()), ...(await p.rawRepo.listDocuments({ trashed: true }))];
  return Promise.all(listed.map(async (d) => (await p.rawRepo.getDocument(d.id))!));
}

/** The documents as a user sees them. */
export async function shelves(p: Phone): Promise<Shelf[]> {
  const out = (await rows(p)).map((d): Shelf => ({ title: d.title, file: d.fileName, folder: d.folderPath, trashed: d.trashedAt !== null, pages: pdfAt(p.disk, fileOf(d))?.pages ?? null }));
  return out.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
}

/** Everything that is wrong with a library that has come to rest. Empty: nothing is lost, mixed up or left over. */
export async function faultsOf(p: Phone): Promise<string[]> {
  const { disk } = p;
  const out: string[] = [];
  const docs = await rows(p);
  const ids = new Set(docs.map((d) => d.id));
  const places = new Map<string, string>();
  const text = (rel: string) => utf8(disk.files.get(`${LIB}/${rel}`) ?? new Uint8Array());
  const read = <T>(rel: string): T | null => {
    try {
      return JSON.parse(text(rel)) as T;
    } catch {
      return null;
    }
  };
  for (const d of docs) {
    const at = fileOf(d);
    const who = `${d.title}${d.trashedAt ? " (in the trash)" : ""}`;
    const pdf = pdfAt(disk, at);
    const state = read<DocState>(`.freedomscan/pages/${d.id}/state.json`);
    if (!pdf) {
      if (disk.torn.has(at)) out.push(`${who}: its PDF is damaged`);
      else if (d.fileStatus === "ready") out.push(`${who}: the index points to a missing file: ${at}`);
      else if (!d.trashedAt) out.push(`${who}: its PDF was never built`);
      else if (!state) out.push(`${who}: neither a PDF nor pages`);
    } else {
      if (d.fileStatus !== "ready" && !d.trashedAt) out.push(`${who}: its PDF was not brought up to date`);
      if (pdf.meta && pdf.meta.id !== d.id) out.push(`${who}: its file is another document's PDF`);
      if (d.fileStatus === "ready" && state?.backing === "images") {
        const want = state.pages.map((x) => text(x.image));
        if (JSON.stringify(want) !== JSON.stringify(pdf.pages)) out.push(`${who}: the PDF shows ${pdf.pages.join(",")}, its pages are ${want.join(",")}`);
      }
      if (d.fileStatus === "ready" && pdf.meta && pdf.title !== d.title) out.push(`${who}: the PDF is called ${pdf.title}`);
    }
    if (d.meta.version.number !== d.versionNumber) out.push(`${who}: its version is number ${d.versionNumber} in the history and ${d.meta.version.number} in its data`);
    if (!d.trashedAt) {
      const key = at.normalize("NFC").toLowerCase();
      if (places.has(key)) out.push(`${who} and ${places.get(key)} have the same file: ${at}`);
      places.set(key, who);
    }
    // In the trash with a PDF that still has to be made: the entry and the picture follow with it, once the document is back.
    const waits = d.trashedAt !== null && d.fileStatus !== "ready";
    if (!waits && d.pages !== (state?.pages.length ?? d.pages)) out.push(`${who}: the index says ${d.pages} pages, there are ${state?.pages.length}`);
    const small = state?.pages[0]?.thumb;
    const shown = `${HIDDEN}/thumbnails/${d.id}/thumb.jpg`;
    if (small && !waits && (disk.torn.has(shown) || utf8(disk.files.get(shown) ?? new Uint8Array()) !== text(small))) out.push(`${who}: lists show ${utf8(disk.files.get(shown) ?? new Uint8Array()) || "no picture"}, not ${text(small)}`);
    const rings = toReminderRecords(d.meta as DocumentMeta, { now: p.now(), title: () => d.title }).map((r) => r.id);
    const planned = await p.sql.getAllAsync<{ id: string }>("SELECT id FROM reminders WHERE document_id = ?", [d.id]);
    if (remindersFor(d.meta, p.now()).length > 0 && rings.some((r) => !planned.some((x) => x.id === r))) out.push(`${who}: a reminder is missing`);
  }

  const own = new Set(docs.filter((d) => !d.trashedAt).flatMap((d) => [fileOf(d), ...[".json", ".md"].map((e) => fileOf(d).replace(/\.pdf$/i, "") + e)]));
  for (const at of disk.files.keys()) {
    // What stepped aside for a newer file, and could not be removed, goes with the next look into the folder.
    const aside = at.endsWith(".old") && disk.files.has(at.slice(0, -".old".length));
    if (at.startsWith(`${LIB}/`) && !at.startsWith(`${HIDDEN}/`) && !own.has(at) && !aside) out.push(`no document knows this file: ${at}`);
    if (at.startsWith(`${HIDDEN}/tmp/`)) out.push(`left in tmp: ${at}`);
  }
  for (const dir of ["pages", "thumbnails", "versions", "trash"]) {
    for (const rel of disk.tree(`${HIDDEN}/${dir}`)) {
      const id = rel.split("/")[0]!;
      if (rel.includes("/") && !ids.has(id)) out.push(`left of a document that is gone: ${dir}/${rel}`);
    }
  }
  for (const id of ids) {
    const dir = `${HIDDEN}/pages/${id}`;
    const names = disk.tree(dir);
    for (const name of names.filter((n) => /^(state|[uv]\d+)\.json$/.test(n))) {
      const state = read<DocState>(`.freedomscan/pages/${id}/${name}`);
      if (!state) {
        out.push(`${id}: ${name} is damaged`);
        continue;
      }
      for (const f of filesOf(state)) {
        if (!f.startsWith(".freedomscan/")) continue;
        if (!disk.files.has(`${LIB}/${f}`)) out.push(`${id}: ${name} points to a missing file: ${f}`);
        else if (disk.torn.has(`${LIB}/${f}`)) out.push(`${id}: ${name} points to a damaged file: ${f}`);
      }
    }
    const frozen = names.map((n) => Number(/^v(\d+)\.json$/.exec(n)?.[1] ?? 0)).filter((n) => n > 0);
    const known = await p.docs.core.store.history(id);
    for (const n of frozen) if (!known.some((v) => v.number === n)) out.push(`${id}: version ${n} is missing in the history`);
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------------------------
// The same thing, cut off at every step
// ---------------------------------------------------------------------------------------------

export interface Scene<S> {
  /** What is there when it begins. */
  before(p: Phone): Promise<S>;
  /** What is cut off. */
  run(p: Phone, s: S): Promise<unknown>;
  /** What a user may find afterwards besides the state before and the state after. */
  between?(now: Shelf[], before: Shelf[], after: Shelf[]): boolean;
}

export interface CutResult {
  how: Cut["how"];
  after: number;
  step: string;
  faults: string[];
}

/**
 * Runs a scene once to its end, then again for every step it took, cut off there, and starts the app again.
 * `atMost`: only so many of the steps, spread evenly over all of them.
 */
export async function cutEverywhere<S>(scene: Scene<S>, how: Cut["how"], opts: { now?: () => Date; atMost?: number } = {}): Promise<{ steps: string[]; bad: CutResult[] }> {
  const whole = await newPhone(opts);
  const s = await scene.before(whole);
  await whole.quiet();
  const before = await shelves(whole);
  const start = whole.disk.steps.length;
  await scene.run(whole, s);
  await whole.quiet();
  const steps = whole.disk.steps.slice(start);
  const after = await shelves(whole);
  const bad: CutResult[] = [];
  const same = (a: Shelf[], b: Shelf[]) => JSON.stringify(a) === JSON.stringify(b);
  const every = Math.max(1, steps.length / (opts.atMost ?? steps.length));
  for (let at = 0; at < steps.length; at += every) {
    const i = Math.floor(at);
    const p = await newPhone(opts);
    const here = await scene.before(p);
    await p.quiet();
    p.disk.cut = { after: p.disk.steps.length + i, how };
    await scene.run(p, here).catch(() => undefined);
    await p.quiet();
    const next = await p.restart();
    await next.quiet();
    const faults = await faultsOf(next);
    const now = await shelves(next);
    if (!same(now, before) && !same(now, after) && !scene.between?.(now, before, after)) faults.push(`neither before nor after: ${JSON.stringify(now)}`);
    if (faults.length > 0) bad.push({ how, after: i, step: steps[i]!, faults });
    next.docs.close();
  }
  whole.docs.close();
  return { steps, bad };
}
