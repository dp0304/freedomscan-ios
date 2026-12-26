/** The index is only a list of what lies on the disk: a database that is full, damaged or gone loses no document. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "@freedomscan/studio";
import { moveToTrash } from "../src/lib/library/documents.ts";
import { ensureChildFolder, ensureFolder, renameFolder } from "../src/lib/library/folders.ts";
import { namer, ocrOf, pdfBytes } from "./helpers/docs.ts";
import { Disk, phone } from "./helpers/expo-files.ts";
import { meta, record } from "./helpers/fixtures.ts";
import { openNodeSqlite } from "./helpers/node-sqlite.ts";
import { faultsOf, newPhone, shelves, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

/** The databases of the pretend phone, by path, and what is wrong with them. */
const dbs = vi.hoisted(() => ({ byName: new Map<string, unknown>(), trouble: new Map<string, string>(), refuse: null as ((sql: string) => string | null) | null }));
vi.mock("expo-sqlite", () => ({
  defaultDatabaseDirectory: "/documents/SQLite",
  openDatabaseAsync: async (name: string) => {
    const at = `/documents/SQLite/${name}`;
    // A file that was moved away is not there any more: a new one is made.
    if (!phone.disk.files.has(at)) {
      phone.disk.files.set(at, new Uint8Array(1));
      dbs.byName.set(at, openNodeSqlite());
      dbs.trouble.delete(at);
    }
    const db = dbs.byName.get(at) as ReturnType<typeof openNodeSqlite>;
    const guard = async <T>(sql: string, run: () => Promise<T>): Promise<T> => {
      const wrong = dbs.trouble.get(at) ?? dbs.refuse?.(sql) ?? null;
      if (wrong) throw new Error(wrong);
      return run();
    };
    return {
      execAsync: (s: string) => guard(s, () => db.execAsync(s)),
      runAsync: (s: string, p: never[]) => guard(s, () => db.runAsync(s, p)),
      getAllAsync: (s: string, p: never[]) => guard(s, () => db.getAllAsync(s, p)),
      getFirstAsync: (s: string, p: never[]) => guard(s, () => db.getFirstAsync(s, p)),
      closeAsync: async () => undefined,
    };
  },
}));

const FILE = "/documents/SQLite/freedomscan-library.db";
const FULL = "Error code 13: database or disk is full";
const MALFORMED = "Error code 11: database disk image is malformed";

beforeEach(() => {
  phone.disk = new Disk();
  phone.disk.dirs.add("/documents/SQLite");
  dbs.byName.clear();
  dbs.trouble.clear();
  dbs.refuse = null;
});

describe("opening the library", () => {
  const open = async () => (await import("../src/native/library.ts")).openLibrary("Library", "en");

  it("never goes on with an empty list when the index can't be opened", async () => {
    const first = await open();
    await first.repo.upsertDocument(record({ id: "01JSAFE0000000000000000001", title: "Lease" }));
    dbs.trouble.set(FILE, FULL);
    await expect(open()).rejects.toThrow("full");
    dbs.trouble.clear();
    expect((await (await open()).repo.listDocuments()).map((d) => d.title)).toEqual(["Lease"]);
  });

  it("needs no room when there is nothing to write", async () => {
    await open();
    dbs.refuse = (sql) => (/^\s*(INSERT|UPDATE|DELETE|PRAGMA user_version =)/.test(sql) ? FULL : null);
    await expect(open()).resolves.toMatchObject({ blank: false });
  });

  it("sets a damaged index aside, with its log, and asks for a new one", async () => {
    await (await open()).repo.upsertDocument(record({ id: "01JSAFE0000000000000000001", title: "Lease" }));
    phone.disk.files.set(`${FILE}-wal`, new Uint8Array(3));
    dbs.trouble.set(FILE, MALFORMED);
    const again = await open();
    expect(again.blank).toBe(true);
    expect([...phone.disk.files.keys()].filter((f) => f.startsWith("/documents/SQLite/")).sort()).toEqual(["/documents/SQLite/damaged-freedomscan-library.db", "/documents/SQLite/damaged-freedomscan-library.db-wal", FILE]);
  });

  it("finds damage that only shows later, at the next start", async () => {
    const lib = await open();
    dbs.trouble.set(FILE, MALFORMED);
    await expect(lib.repo.getDocument("x")).rejects.toThrow("malformed");
    await vi.waitFor(() => expect([...phone.disk.files.keys()]).toContain("/documents/Library/.freedomscan/index/rebuild.json"));
    // Whatever the old file looks like then.
    dbs.trouble.clear();
    expect((await open()).blank).toBe(true);
  });
});

describe("the index made anew", () => {
  let n = 0;
  const id = () => `01JSAFE${String(++n).padStart(19, "0")}`;
  const redaction: Layer = { id: "black", kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 500, cy: 350, w: 1000, h: 700, rotation: 0 };

  async function library(p: Phone) {
    const inbox = await ensureFolder(p.repo, p.files, "inbox", namer, { year: 2026 });
    const receipts = await ensureFolder(p.repo, p.files, "finance_receipts", namer, { year: 2026 });
    const ids = await ensureFolder(p.repo, p.files, "ids", namer, { year: 2026 });
    const mine = await ensureChildFolder(p.repo, p.files, receipts, "Holiday");
    await renameFolder(p.repo, p.files, mine.id, "Trip");
    const trip = (await p.repo.getFolder(mine.id))!;
    const scan = async (title: string, pages: string[], folder: typeof inbox) => {
      const res = await p.docs.create({
        meta: meta({ id: id(), title, type: "passport", tags: ["home"], fields: [{ key: "expiryDate", value: "2099-09-02", confidence: 1 }] }),
        fileName: title,
        folder,
        pages: pages.map((x) => p.page(x, { ocr: ocrOf(`WORDS ${x}`) })),
        needsReview: false,
        mode: "document",
      });
      await p.quiet();
      return res.record.id;
    };
    const lease = await scan("Lease", ["a", "b"], inbox);
    await p.docs.removePages(lease, [(await p.docs.state(lease)).pages[1]!.key]);
    await p.docs.setLayers(lease, (await p.docs.state(lease)).pages[0]!.key, { layers: [redaction], assets: {} });
    await p.quiet();
    await scan("Lease", ["other"], inbox);
    const passport = await scan("Passport", ["p"], ids);
    const bill = await scan("Bill", ["t"], trip);
    const gone = await scan("Old bill", ["o"], receipts);
    await moveToTrash(gone, p.deps);
    const came = id();
    const path = `${trip.path}/From elsewhere.pdf`;
    await p.files.write(path, pdfBytes({ pages: ["r1", "r2"], title: "From elsewhere", text: ["first", "second"], meta: meta({ id: came, title: "From elsewhere", type: "contract", pages: 2, folder: trip.path, fields: [] }) }));
    await p.rawRepo.upsertDocument(record({ id: came, title: "From elsewhere", type: "contract", folderId: trip.id, folderPath: trip.path, pages: 2, meta: meta({ id: came, title: "From elsewhere", type: "contract", pages: 2, folder: trip.path, fields: [] }) }));
    await p.docs.background.received(came);
    await p.quiet();
    return { lease, passport, bill, gone, came, trip };
  }

  it("has every document again: in its folder, with its pages, versions, details, reminders and words", async () => {
    const p = await newPhone();
    const s = await library(p);
    const before = await shelves(p);
    expect(before).toHaveLength(6);
    expect(await faultsOf(p)).toEqual([]);
    const folders = (await p.repo.listFolders()).map((f) => [f.path, f.systemKey, f.sensitive]);
    const reminders = (await p.repo.listReminders()).map((r) => r.id);
    p.docs.close();

    const q = await newPhone({ disk: p.disk });
    await q.quiet();
    expect(await shelves(q)).toEqual(before);
    expect(await faultsOf(q)).toEqual([]);
    expect((await q.repo.listFolders()).map((f) => [f.path, f.systemKey, f.sensitive])).toEqual(folders);
    expect((await q.repo.listReminders()).map((r) => r.id)).toEqual(reminders);
    const lease = (await q.repo.getDocument(s.lease))!;
    expect(lease).toMatchObject({ type: "passport", tags: ["home"], fileStatus: "ready", trashedAt: null });
    // What is blackened stays out of the words, and the old version can still be opened.
    expect(lease.text).toBe("");
    expect((await q.docs.versions(s.lease)).map((v) => v.pages)).toEqual([1, 2]);
    expect((await q.repo.searchDocuments({ terms: ["WORDS t"] })).map((d) => d.id)).toEqual([s.bill]);
    expect((await q.repo.searchDocuments({ terms: ["second"] })).map((d) => d.id)).toEqual([s.came]);
    expect((await q.repo.getDocument(s.gone))!.trashedAt).not.toBeNull();
    // Everything has to find its counterpart in the cloud again.
    expect((await q.dirty.list()).length).toBe(6);
    q.docs.close();
  });

  it("keeps an edit whose PDF was not made yet, and a scan that has none", async () => {
    const p = await newPhone();
    const s = await library(p);
    p.engine.gate = new Promise(() => undefined);
    await p.docs.removePages(s.came, [(await p.docs.state(s.came)).pages[0]!.key]);
    const res = await p.docs.create({ meta: meta({ id: id(), title: "Just now" }), fileName: "Just now", folder: (await p.repo.findFolderByKey("inbox"))!, pages: [p.page("new")], needsReview: false, mode: "document" });
    p.docs.close();

    const q = await newPhone({ disk: p.disk });
    await q.quiet();
    expect(await faultsOf(q)).toEqual([]);
    const now = await shelves(q);
    expect(now).toHaveLength(7);
    expect(now.find((d) => d.title === "From elsewhere")!.pages).toEqual(["r2"]);
    expect((await q.repo.getDocument(res.record.id))!.pages).toBe(1);
    expect(now.some((d) => JSON.stringify(d.pages) === '["new"]')).toBe(true);
    q.docs.close();
  });

  it("tells the two copies of a conflict apart", async () => {
    const p = await newPhone();
    const s = await library(p);
    const doc = (await p.repo.getDocument(s.bill))!;
    await p.files.write(`${doc.folderPath}/Bill (conflict 2026-12-24 tablet).pdf`, pdfBytes({ pages: ["theirs"], title: "Bill", meta: doc.meta }));
    p.docs.close();
    const q = await newPhone({ disk: p.disk });
    await q.quiet();
    expect((await shelves(q)).filter((d) => d.folder === doc.folderPath).map((d) => [d.file, d.pages])).toEqual([
      ["Bill (conflict 2026-12-24 tablet).pdf", ["theirs"]],
      ["Bill.pdf", ["t"]],
      ["From elsewhere.pdf", ["r1", "r2"]],
    ]);
    expect((await q.repo.getDocument(s.bill))!.fileName).toBe("Bill.pdf");
    q.docs.close();
  });

  it("begins again when it was cut off, at any step", async () => {
    const p = await newPhone();
    await library(p);
    const before = await shelves(p);
    p.docs.close();
    const files = new Map(p.disk.files);
    const dirs = new Set(p.disk.dirs);
    const start = () => {
      const disk = new Disk();
      for (const [k, v] of files) disk.files.set(k, v);
      for (const d of dirs) disk.dirs.add(d);
      return disk;
    };
    const whole = start();
    const w = await newPhone({ disk: whole });
    const steps = whole.steps.length;
    await w.quiet();
    w.docs.close();
    expect(steps).toBeGreaterThan(20);
    for (let i = 0; i < steps; i += 3) {
      const disk = start();
      const db = openNodeSqlite();
      disk.cut = { after: i, how: "off" };
      await newPhone({ disk, db }).catch(() => undefined);
      disk.restart();
      const q = await newPhone({ disk, db });
      await q.quiet();
      expect(await faultsOf(q), `cut off after ${i}`).toEqual([]);
      expect(await shelves(q), `cut off after ${i}`).toEqual(before);
      q.docs.close();
    }
  });

  it("does not begin when nothing can be read: types and details would be lost", async () => {
    const p = await newPhone();
    await library(p);
    p.docs.close();
    const { rebuildIndex } = await import("../src/lib/library/rebuild.ts");
    const db = openNodeSqlite();
    const { SqliteLibraryRepository } = await import("../src/lib/library/sqlite.ts");
    const repo = new SqliteLibraryRepository(db);
    await repo.init();
    await expect(
      rebuildIndex({ repo, files: p.files, newMeta: () => meta(), inbox: async () => (await repo.listFolders())[0]!, readMeta: () => Promise.reject(new Error("no engine")), namers: [namer], received: async () => undefined }),
    ).rejects.toThrow("no engine");
    expect(await repo.countDocuments()).toBe(0);
  });
});
