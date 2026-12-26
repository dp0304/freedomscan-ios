import { getPdfInfo, readDocumentId, readDocumentMeta } from "@freedomscan/pdf";
import { composePdfBytes } from "@freedomscan/pdf/compose";
import { samePages } from "@freedomscan/pdf/same";
import { MemoryProvider, SyncEngine, type LocalDocRecord } from "@freedomscan/sync";
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { ComposeJob } from "../src/lib/library/doc-engine.ts";
import { deleteForever, moveToTrash, renameDocument, restoreFromTrash, updateDocumentMeta, type DocumentDeps } from "../src/lib/library/documents.ts";
import { MemoryFileStore } from "../src/lib/library/files.ts";
import { ensureFolder } from "../src/lib/library/folders.ts";
import { SqliteLibraryRepository } from "../src/lib/library/sqlite.ts";
import { libraryView, memoryDirtyQueue, syncPass, trackLibraryChanges } from "../src/lib/sync/bridge.ts";
import { arrivalOf, SqlSyncStore } from "../src/lib/sync/store.ts";
import { accountLabel, normalizeCredentials, pdfOnly, samePlace, syncRootPath, wayBack } from "../src/lib/sync/targets.ts";
import { namer, testLibrary, type TestLibrary } from "./helpers/docs.ts";
import { meta } from "./helpers/fixtures.ts";
import { openNodeSqlite } from "./helpers/node-sqlite.ts";

const sha = async (b: Uint8Array) => {
  let h = 2166136261;
  for (const x of b) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `fnv:${h.toString(16)}:${b.length}`;
};

/** A grey dot: the smallest picture a PDF can hold. */
function png(shade: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const head = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.from([0, shade]))), chunk("IEND", Buffer.alloc(0))]));
}

/** Real PDFs instead of the pretend ones: they go over to the other device. */
function writeRealPdfs({ engine, files }: TestLibrary): void {
  const read = async (uri: string) => files.outside.get(uri) ?? files.read(uri.slice(files.rootUri.length + 1));
  engine.compose = async (job: ComposeJob) => {
    const pdf = await composePdfBytes({
      title: job.title,
      meta: job.meta,
      sources: job.sources.map((uri) => () => read(uri)),
      pages: job.pages.map((p) => ("copy" in p ? { copy: p.copy, source: p.source ?? 0 } : { image: async () => ({ bytes: await read(p.image) }), width: p.width, height: p.height, dpi: p.dpi })),
    });
    return { uri: engine.put(pdf, "pdf"), bytes: pdf.length, text: "" };
  };
  engine.pdfInfo = async (uri: string) => ({ pages: Array.from({ length: (await getPdfInfo(await read(uri))).pageCount }, () => ({ widthPt: 595, heightPt: 842 })) });
  engine.pdfText = async (_uri: string, pages: number[]) => pages.map(() => ({ from: "pdf" as const, text: "", words: [] }));
  engine.drawPdf = async (_uri: string, pages: { page: number }[]) => pages.map(() => ({ uri: engine.put(png(9)), thumbUri: engine.put(png(9)), width: 1697, height: 2400 }));
}

async function device(name: string, provider: MemoryProvider) {
  const db = openNodeSqlite();
  const raw = new SqliteLibraryRepository(db);
  await raw.init();
  const files = new MemoryFileStore();
  const dirty = memoryDirtyQueue();
  const repo = trackLibraryChanges(raw, dirty);
  const now = () => new Date(2026, 11, 21, 9);
  const l = testLibrary({ repo, files, now });
  writeRealPdfs(l);
  const store = await new SqlSyncStore(db, files, "target-1", libraryView(raw, files)).init();
  const awake = { ok: true };
  const deps: DocumentDeps = { repo, files, docs: l.docs, now };
  const engine = new SyncEngine({ provider, local: store, root: "/Freedomscan", deviceName: name, readDocumentId, hash: sha, importFilter: pdfOnly });
  const bridge = { store, repo: raw, files, dirty, hash: sha, readMeta: (pdf: Uint8Array) => (awake.ok ? readDocumentMeta(pdf).catch(() => null) : Promise.reject(new Error("asleep"))), region: "intl-us" as const, deviceName: name, samePages: async (path: string, other: string) => samePages(await files.read(path), await files.read(other)), onReplaced: (id: string, sameAs: number | null) => l.docs.newPdf(id, sameAs), onUnfinished: l.docs.outdated };
  const sync = async (opts: Omit<NonNullable<Parameters<typeof syncPass>[2]>, "adoptAll"> = {}) => {
    const report = await syncPass(bridge, engine, { adoptAll: true, ...opts });
    await l.quiet();
    return report;
  };
  return { raw, repo, files, store, deps, dirty, sync, engine, provider, l, /** false: the PDF engine does not answer. */ awake };
}
type Device = Awaited<ReturnType<typeof device>>;

const picture = (d: Device, shade: number) => ({ uri: d.l.engine.put(png(shade), "png"), width: 100, height: 141 });
async function addPage(d: Device, id: string, shade: number): Promise<void> {
  await d.l.docs.insertPages(id, 0, [picture(d, shade)]);
  await d.l.quiet();
}

const nothingHere = { fileOf: async () => null, documentAt: async () => null };

describe("SqlSyncStore", () => {
  it("round-trips every LocalDocRecord field and keeps cursors per target", async () => {
    const db = openNodeSqlite();
    const files = new MemoryFileStore();
    const [a, b] = [await new SqlSyncStore(db, files, "a", nothingHere).init(), await new SqlSyncStore(db, files, "b", nothingHere).init()];
    const rec: LocalDocRecord = {
      documentId: "D1",
      path: "Work/x.pdf",
      remoteId: "r1",
      etag: '"e1"',
      contentHash: "h1",
      versionNumber: 3,
      syncState: "conflict",
      updatedAt: "2026-12-21T01:02:03.000Z",
      trashedAt: "2026-12-20T00:00:00.000Z",
      dirty: true,
      remotePath: "Work/old.pdf",
      remoteHash: "md5:abc",
      baseHash: "h0",
      syncedVersion: 2,
      size: 1234,
      trashOrigin: "remote",
      remoteTrashed: true,
      remoteTrashPath: "/Freedomscan/.freedomscan/trash/2026-12-20/x.pdf",
      conflictOf: "D0",
      pendingOp: { op: "upload", startedAt: "2026-12-21T01:00:00.000Z", hash: "h1", tempPath: ".freedomscan/tmp/u1" },
      lastError: "offline",
    };
    await a.put(rec);
    expect(await a.get("D1")).toEqual(rec);
    expect(await b.get("D1")).toBeNull();
    await a.setCursor("c-a");
    expect(await a.getCursor()).toBe("c-a");
    expect(await b.getCursor()).toBeNull();
  });

  it("keeps what comes in aside until the library takes it over, and knows what it replaces", async () => {
    const files = new MemoryFileStore();
    await files.write("Inbox/n.pdf", new Uint8Array([1]));
    const s = await new SqlSyncStore(openNodeSqlite(), files, "t", { fileOf: async (id) => (id === "N1" ? "Inbox/n.pdf" : null), documentAt: async (path) => (path === "Inbox/n.pdf" ? "N1" : null) }).init();
    const rec: LocalDocRecord = { documentId: "N1", path: "Inbox/n.pdf", contentHash: "h1", versionNumber: 1, syncState: "synced", updatedAt: "x", dirty: false };
    await s.put(rec);
    expect([...(await s.readFile("N1"))!]).toEqual([1]);
    expect(await s.aboutToReplace("N1")).toBeNull();

    await s.writeFile("N1", new Uint8Array([1, 2]));
    await s.put({ ...rec, contentHash: "h2" });
    await s.writeFile("N1", new Uint8Array([1, 2, 3]));
    expect([...(await s.readFile("N1"))!]).toEqual([1, 2, 3]);
    expect([...(await files.read("Inbox/n.pdf"))]).toEqual([1]);
    expect(await s.aboutToReplace("N1")).toBe("h1");
    expect([...(await s.arrivals())]).toEqual(["N1"]);

    // The record goes when the trash is emptied; the library's files are not its business.
    await s.delete("N1");
    expect(await files.exists(arrivalOf("N1"))).toBe(false);
    expect(await files.exists("Inbox/n.pdf")).toBe(true);
    expect(await s.get("N1")).toBeNull();
  });

  it("says which places are taken: by a document without a file yet, by a file nobody knows", async () => {
    const files = new MemoryFileStore();
    await files.write("Inbox/foreign.pdf", "x");
    const s = await new SqlSyncStore(openNodeSqlite(), files, "t", { fileOf: async () => null, documentAt: async (path) => (path === "Inbox/new scan.pdf" ? "N1" : null) }).init();
    expect(await s.taken("Inbox/new scan.pdf", "N2")).toBe(true);
    expect(await s.taken("Inbox/new scan.pdf", "N1")).toBe(false);
    await s.put({ documentId: "N1", path: "Inbox/elsewhere.pdf", contentHash: "h", versionNumber: 1, syncState: "synced", updatedAt: "x", dirty: false });
    expect(await s.taken("Inbox/new scan.pdf", "N2")).toBe(false);
    expect(await s.taken("Inbox/foreign.pdf")).toBe(true);
    expect(await s.taken("Inbox/free.pdf")).toBe(false);
  });
});

describe("sync between two devices (MemoryProvider + SyncEngine + SQLite store)", () => {
  async function pair() {
    const provider = new MemoryProvider({ stableIds: false });
    const [a, b] = [await device("iPhone", provider), await device("Pixel", provider)];
    const folder = await ensureFolder(a.repo, a.files, "inbox", namer, { year: 2026 });
    const res = await a.l.docs.create({ meta: meta({ id: "01JSYNCDOC0000000000000001", title: "Lease", folder: "Inbox" }), fileName: "Lease", folder, pages: [picture(a, 200)], needsReview: false, mode: null });
    return { a, b, id: res.record.id };
  }

  it("uploads what is built, downloads into the other library, follows a rename", async () => {
    const { a, b, id } = await pair();
    // Its PDF is not there yet: it waits for the next pass.
    a.l.docs.close();
    expect((await a.sync()).uploaded).toBe(0);
    expect(a.dirty.ids.has(id)).toBe(true);
    await a.l.docs.ensurePdf(id);
    expect((await a.sync()).uploaded).toBe(1);
    expect((await a.raw.getDocument(id))?.syncState).toBe("synced");
    expect(a.dirty.ids.size).toBe(0);

    expect((await b.sync()).downloaded).toBe(1);
    expect(await b.raw.getDocument(id)).toMatchObject({ title: "Lease", folderPath: "Inbox", pages: 1, fileStatus: "ready" });
    expect(await b.files.exists("Inbox/Lease.pdf")).toBe(true);
    expect((await b.sync()).uploaded).toBe(0);

    await renameDocument(id, "Lease 2026", "Lease 2026", b.deps);
    await b.l.quiet();
    await b.sync();
    await a.sync();
    expect(await a.raw.getDocument(id)).toMatchObject({ fileName: "Lease 2026.pdf", title: "Lease 2026" });
    expect(await a.files.exists("Inbox/Lease 2026.pdf")).toBe(true);
  });

  it("brings the reminders along, with what was changed about them", async () => {
    const provider = new MemoryProvider({ stableIds: false });
    const [a, b] = [await device("iPhone", provider), await device("Pixel", provider)];
    const folder = await ensureFolder(a.repo, a.files, "inbox", namer, { year: 2026 });
    const id = "01JSYNCDOC0000000000000009";
    await a.l.docs.create({ meta: meta({ id, title: "Passport", type: "passport", folder: "Inbox", fields: [{ key: "expiryDate", value: "2099-09-02", confidence: 1 }] }), fileName: "Passport", folder, pages: [picture(a, 200)], needsReview: false, mode: null });
    const now = (await a.raw.getDocument(id))!.meta.reminders;
    await updateDocumentMeta(id, { reminders: [...now.map((r) => ({ ...r, enabled: false })), { kind: "custom", title: "Book the flight", dueDate: "2099-01-10", leadTimes: [{ days: 3 }], enabled: true }] }, a.deps);
    await a.l.quiet();
    await a.sync();
    await b.sync();
    const there = () => b.raw.listReminders().then((all) => all.map((r) => [r.kind, r.title, r.dueDate, r.enabled]));
    expect(await there()).toEqual([
      ["custom", "Book the flight", "2099-01-10", true],
      ["passport_expiry", "Passport", "2099-09-02", false],
    ]);
    // Switched on again over there: here, too.
    await updateDocumentMeta(id, { reminders: (await b.raw.getDocument(id))!.meta.reminders.map((r) => ({ ...r, enabled: true })) }, b.deps);
    await b.l.quiet();
    await b.sync();
    await a.sync();
    expect((await a.raw.listReminders()).map((r) => r.enabled)).toEqual([true, true]);
  });

  it("waits with a new document while its details can't be read, instead of losing them", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await a.sync();
    b.awake.ok = false;
    await b.sync();
    expect(await b.raw.getDocument(id)).toBeNull();
    b.awake.ok = true;
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ title: "Lease", type: "receipt", fileStatus: "ready" });
  });

  it("fills the other library file by file while the pass is running", async () => {
    const { a, b, id } = await pair();
    const folder = await ensureFolder(a.repo, a.files, "inbox", namer, { year: 2026 });
    for (const n of [2, 3, 4]) await a.l.docs.create({ meta: meta({ id: `01JSYNCDOC000000000000000${n}`, title: `Lease ${n}`, folder: "Inbox" }), fileName: `Lease ${n}`, folder, pages: [picture(a, 200)], needsReview: false, mode: null });
    await a.l.quiet();
    const sent: string[] = [];
    await a.sync({ onSent: (d) => void sent.push(d) });
    expect(sent).toHaveLength(4);

    const steps: string[] = [];
    const arrived: Promise<unknown>[] = [];
    await b.sync({
      fillEveryMs: 0,
      onProgress: (p) => void steps.push(`${p.direction} ${p.done}/${p.total}`),
      onArrived: () => void arrived.push(b.raw.listDocuments().then((all) => steps.push(`${all.length} there`))),
    });
    await Promise.all(arrived);
    expect(steps.filter((s) => s.startsWith("down"))).toEqual(["down 0/4", "down 1/4", "down 2/4", "down 3/4", "down 4/4"]);
    expect(steps.indexOf("1 there")).toBeGreaterThan(-1);
    expect(steps.indexOf("1 there")).toBeLessThan(steps.indexOf("down 4/4"));
    expect((await b.raw.listDocuments()).map((d) => d.versionNumber)).toEqual([1, 1, 1, 1]);

    // A file that was replaced counts as one new version, not as two.
    await addPage(a, id, 90);
    await a.sync();
    await b.sync({ fillEveryMs: 0 });
    expect(await b.raw.getDocument(id)).toMatchObject({ versionNumber: 2, pages: 2 });
  });

  it("puts what was deleted in the cloud into the trash here, and tells it once", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await a.sync();
    await b.sync();
    await moveToTrash(id, a.deps);
    await a.sync();
    const told: string[][] = [];
    const onTrashed = (ids: string[]) => void told.push(ids);
    await b.sync({ onTrashed });
    expect((await b.raw.getDocument(id))?.trashedAt).not.toBeNull();
    await b.sync({ onTrashed });
    expect(told).toEqual([[id]]);
    // Who throws it away does not have to be told.
    await a.sync({ onTrashed });
    expect(told).toHaveLength(1);
  });

  it("brings back what was restored in the cloud, with its pages", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await a.sync();
    await b.sync();
    await addPage(b, id, 90);
    await b.sync();
    await a.sync();
    const pages = (await b.l.docs.state(id)).pages.map((p) => [p.key, p.image]);

    await moveToTrash(id, a.deps);
    await a.sync();
    await b.sync();
    expect((await b.raw.getDocument(id))?.trashedAt).not.toBeNull();
    await restoreFromTrash(id, a.deps);
    await a.sync();
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ trashedAt: null, folderPath: "Inbox", fileName: "Lease.pdf", syncState: "synced", versionNumber: 2 });
    expect(await b.files.exists("Inbox/Lease.pdf")).toBe(true);
    expect((await b.l.docs.state(id)).pages.map((p) => [p.key, p.image])).toEqual(pages);

    // Restored there under another name, with a page more.
    await moveToTrash(id, a.deps);
    await a.sync();
    await b.sync();
    await restoreFromTrash(id, a.deps);
    await renameDocument(id, "Lease signed", "Lease signed", a.deps);
    await addPage(a, id, 30);
    await a.sync();
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ trashedAt: null, title: "Lease signed", fileName: "Lease signed.pdf", pages: 3 });
    expect((await b.l.docs.state(id)).pages).toHaveLength(3);
    expect((await b.raw.listDocuments()).length).toBe(1);
  });

  it("deleted for good on this phone: it goes to the trash in the cloud, and comes in again when it is restored there", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await a.sync();
    await b.sync();
    // Without a connection in between.
    await moveToTrash(id, a.deps);
    await deleteForever(id, a.deps);
    await a.sync();
    await b.sync();
    expect((await b.raw.getDocument(id))?.trashedAt).not.toBeNull();
    await restoreFromTrash(id, b.deps);
    await b.sync();
    await a.sync();
    expect(await a.raw.getDocument(id)).toMatchObject({ title: "Lease", trashedAt: null, fileStatus: "ready" });
    expect(await a.files.exists("Inbox/Lease.pdf")).toBe(true);
  });

  it("two scans of the same name: the one that is being saved here and the one that comes in stay two documents", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await a.sync();
    const folder = await ensureFolder(b.repo, b.files, "inbox", namer, { year: 2026 });
    const mine = "01JSYNCDOC0000000000000002";
    // Saved while the pass runs: the list of what changed was already made, and its PDF comes later.
    const download = b.store.writeFile.bind(b.store);
    let saved: Promise<unknown> | null = null;
    b.store.writeFile = async (doc, bytes) => {
      saved ??= b.l.docs.create({ meta: meta({ id: mine, title: "Lease", folder: "Inbox" }), fileName: "Lease", folder, pages: [picture(b, 10), picture(b, 20)], needsReview: false, mode: null });
      await saved;
      return download(doc, bytes);
    };
    await b.sync();
    await b.sync();
    await b.sync();
    const all = await b.raw.listDocuments();
    expect(all.map((d) => [d.id, d.pages]).sort()).toEqual([[id, 1], [mine, 2]]);
    expect(new Set(all.map((d) => d.fileName)).size).toBe(2);
    for (const d of all) expect((await getPdfInfo(await b.files.read(`Inbox/${d.fileName}`))).pageCount).toBe(d.pages);
    await a.sync();
    expect((await a.raw.listDocuments()).map((d) => [d.id, d.pages]).sort()).toEqual([[id, 1], [mine, 2]]);
  });

  it("finishes what a pass brought in before the app was stopped", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await a.sync();
    await b.sync();
    await addPage(a, id, 90);
    await a.sync();
    await b.engine.syncOnce(); // the library never hears of it
    expect(await b.raw.getDocument(id)).toMatchObject({ pages: 1, versionNumber: 1 });
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ pages: 2, versionNumber: 2 });
    expect((await b.l.docs.state(id)).pages).toHaveLength(2);
    expect((await b.raw.listDocuments()).length).toBe(1);

    // Only renamed here meanwhile: both come together.
    await addPage(a, id, 30);
    await a.sync();
    await b.engine.syncOnce();
    b.dirty.ids.clear();
    const inbox = (await b.raw.getDocument(id))!;
    await b.files.move("Inbox/Lease.pdf", "Inbox/Mine.pdf");
    await b.repo.upsertDocument({ ...inbox, fileName: "Mine.pdf" });
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ pages: 3, fileName: "Mine.pdf" });
    expect((await b.raw.listDocuments()).length).toBe(1);

    // Changed here meanwhile: both are kept.
    await addPage(a, id, 50);
    await a.sync();
    await b.engine.syncOnce();
    await b.l.docs.removePages(id, [(await b.l.docs.state(id)).pages[0]!.key]);
    await b.l.quiet();
    await b.sync();
    expect((await b.raw.listDocuments()).map((d) => d.pages).sort()).toEqual([2, 4]);
  });

  it("follows names that were handed on in the cloud", async () => {
    const { a, b, id } = await pair();
    const folder = await ensureFolder(a.repo, a.files, "inbox", namer, { year: 2026 });
    const second = "01JSYNCDOC0000000000000002";
    await a.l.docs.create({ meta: meta({ id: second, title: "Second", folder: "Inbox" }), fileName: "Second", folder, pages: [picture(a, 200), picture(a, 100)], needsReview: false, mode: null });
    await a.l.quiet();
    await a.sync();
    await b.sync();
    await a.provider.move("/Freedomscan/Inbox/Second.pdf", "/Freedomscan/Inbox/Third.pdf");
    await a.provider.move("/Freedomscan/Inbox/Lease.pdf", "/Freedomscan/Inbox/Second.pdf");
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ fileName: "Second.pdf", title: "Second", pages: 1 });
    expect(await b.raw.getDocument(second)).toMatchObject({ fileName: "Third.pdf", title: "Third", pages: 2 });
    expect((await getPdfInfo(await b.files.read("Inbox/Second.pdf"))).pageCount).toBe(1);
    expect((await getPdfInfo(await b.files.read("Inbox/Third.pdf"))).pageCount).toBe(2);
    expect(b.dirty.ids.size).toBe(0);
  });

  it("only the name was changed on the other device: the pages stay the ones that can be edited here", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    const shot = (await a.l.docs.state(id)).pages[0]!;
    expect(shot).toMatchObject({ image: expect.stringMatching(/\.png$/) });
    expect(shot.pdfPage).toBeUndefined();
    await a.sync();
    await b.sync();
    await renameDocument(id, "Lease of the flat", "Lease of the flat", b.deps);
    await updateDocumentMeta(id, { tags: ["home"] }, b.deps);
    await b.l.quiet();
    await b.sync();
    const [composed, drawn] = [a.l.engine.count("compose"), a.l.engine.count("draw")];
    expect((await a.sync()).downloaded).toBe(1);

    expect(await a.raw.getDocument(id)).toMatchObject({ title: "Lease of the flat", tags: ["home"], versionNumber: 2, fileStatus: "ready", syncState: "synced" });
    // The very page, with its picture; nothing was drawn, written or sent again.
    expect((await a.l.docs.state(id)).pages).toEqual([shot]);
    expect([a.l.engine.count("compose"), a.l.engine.count("draw")]).toEqual([composed, drawn]);
    expect((await a.sync()).uploaded).toBe(0);
    expect((await a.l.docs.versions(id)).map((v) => [v.number, v.pages, v.current])).toEqual([
      [2, 1, true],
      [1, 1, false],
    ]);

    // An edit here is a version of its own, and goes over.
    await addPage(a, id, 30);
    expect(await a.raw.getDocument(id)).toMatchObject({ versionNumber: 3, pages: 2 });
    await a.sync();
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ title: "Lease of the flat", pages: 2 });
    expect((await b.l.docs.state(id)).pages.map((p) => p.pdfPage)).toEqual([0, 1]);

    // The other way round: the pictures drawn of the pages of a PDF stay, too.
    const pages = (await b.l.docs.state(id)).pages;
    await renameDocument(id, "Lease", "Lease", a.deps);
    await a.l.quiet();
    await a.sync();
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ title: "Lease", pages: 2 });
    expect((await b.l.docs.state(id)).pages).toEqual(pages);
  });

  it("an edit that waits while a new file is taken over finds the pages of that file", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await addPage(a, id, 30);
    await a.sync();
    await b.sync();
    await renameDocument(id, "Lease of the flat", "Lease of the flat", b.deps);
    await b.l.quiet();
    await b.sync();
    // The user takes a page out in the moment the file comes in.
    const [first, second] = (await a.l.docs.state(id)).pages;
    const own = a.files.move.bind(a.files);
    let edit: Promise<unknown> | undefined;
    a.files.move = async (from, to) => {
      edit ??= a.l.docs.removePages(id, [first!.key]);
      return own(from, to);
    };
    await a.sync();
    await edit;
    await a.l.quiet();
    expect(await a.raw.getDocument(id)).toMatchObject({ title: "Lease of the flat", versionNumber: 4, pages: 1, fileStatus: "ready" });
    expect((await a.l.docs.state(id)).pages).toEqual([second]);
    await a.sync();
    await b.sync();
    expect(await b.raw.getDocument(id)).toMatchObject({ title: "Lease of the flat", pages: 1 });
  });

  it("shows the pages the other device made; when both edit, both are kept", async () => {
    const { a, b, id } = await pair();
    await a.l.quiet();
    await a.sync();
    await b.sync();
    await addPage(b, id, 90);
    await b.sync();
    await a.sync();
    expect((await a.l.docs.state(id)).pages.map((p) => p.pdfPage)).toEqual([0, 1]);
    expect(await a.raw.getDocument(id)).toMatchObject({ pages: 2, fileStatus: "ready" });

    await addPage(a, id, 10);
    await addPage(b, id, 30);
    await b.l.docs.removePages(id, [(await b.l.docs.state(id)).pages[1]!.key]);
    await b.l.quiet();
    await a.sync();
    expect((await b.sync()).conflicts).toBe(1);
    const all = await b.raw.listDocuments();
    expect(all.map((d) => d.pages).sort()).toEqual([2, 3]);
    expect(all.some((d) => d.syncState === "conflict")).toBe(true);
  });
});

describe("sync targets", () => {
  it("validates credentials and derives labels", () => {
    expect(normalizeCredentials("jianguoyun", { username: " me@example.com ", password: "" }).missing).toEqual(["password"]);
    const s3 = normalizeCredentials("s3", { endpoint: "https://x.r2.cloudflarestorage.com", bucket: "b", accessKeyId: "k", secretAccessKey: "s" });
    expect(s3.missing).toEqual([]);
    expect(s3.credentials.forcePathStyle).toBe("true");
    expect(accountLabel("webdav", { url: "https://nas.local:5006/dav", username: "anna" })).toBe("anna · nas.local:5006");
    expect(accountLabel("self_hosted", { baseUrl: "http://nas.local:8787", accessToken: "t", to: "anna@example.com" })).toBe("anna@example.com · nas.local:8787");
    // A Freedomscan server is a library; a drive has other things in it.
    expect(syncRootPath("webdav", "自由掃描")).toBe("/自由掃描");
    expect(syncRootPath("self_hosted", "自由掃描")).toBe("/");
    expect(pdfOnly({ name: "a.PDF" })).toBe(true);
    expect(pdfOnly({ name: "a.jpg" })).toBe(false);
  });

  it("knows a new password from a new place", () => {
    const nas = { url: "https://nas.local:5006/dav/", username: "anna", password: "old" };
    expect(samePlace("webdav", nas, { ...nas, password: "new" })).toBe(true);
    expect(samePlace("webdav", nas, { ...nas, url: "HTTP://NAS.local:5006/dav", password: "new" })).toBe(true);
    expect(samePlace("webdav", nas, { ...nas, username: "guest" })).toBe(false);
    expect(samePlace("webdav", nas, { ...nas, url: "https://nas.local:5006/other/" })).toBe(false);
    expect(samePlace("webdav", nas, { ...nas, url: "https://192.168.1.9:5006/dav/" })).toBe(false);
    expect(samePlace("jianguoyun", { username: "a@b.c", password: "1" }, { username: "a@b.c", password: "2" })).toBe(true);
    const s3 = { endpoint: "https://x.r2.cloudflarestorage.com", bucket: "b", accessKeyId: "k", secretAccessKey: "s" };
    expect(samePlace("s3", s3, { ...s3, accessKeyId: "k2", secretAccessKey: "s2" })).toBe(true);
    expect(samePlace("s3", s3, { ...s3, bucket: "c" })).toBe(false);
    expect(samePlace("s3", { bucket: "b", region: "us-east-1" }, { bucket: "b", region: "eu-west-1" })).toBe(false);
  });

  it("shows the way back in, where there is one", () => {
    expect(wayBack("webdav", "er.sync.auth")).toBe("m.sync.again.password");
    expect(wayBack("s3", "er.sync.auth")).toBe("m.sync.again.key");
    expect(wayBack("self_hosted", "er.sync.auth")).toBe("sv.signInAgain");
    expect(wayBack("webdav", "er.sync.address")).toBe("m.sync.again.address");
    for (const cause of ["er.sync.offline", "er.sync.full", "er.sync.gone", "er.failed"]) expect(wayBack("webdav", cause), cause).toBeNull();
  });
});
