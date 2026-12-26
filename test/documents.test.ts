/** Documents and folders as entries of the library: names, places, fields, trash. Pages: `docs.test.ts`. */
import { describe, expect, it } from "vitest";
import { daysLeftInTrash, deleteForever, deleteFromTrash, moveDocument, moveToTrash, purgeExpiredTrash, renameDocument, restoreFromTrash, updateDocumentMeta, type DocumentDeps } from "../src/lib/library/documents.ts";
import { deleteFolder, ensureChildFolder, ensureFolder, FolderError, renameFolder, repairFolders } from "../src/lib/library/folders.ts";
import { MemoryLibraryRepository } from "../src/lib/library/memory.ts";
import { pagesDir } from "../src/lib/library/pages.ts";
import { SqliteLibraryRepository } from "../src/lib/library/sqlite.ts";
import type { FolderRecord, LibraryRepository } from "../src/lib/library/types.ts";
import { namer, testLibrary, type TestLibrary } from "./helpers/docs.ts";
import { meta } from "./helpers/fixtures.ts";
import { openNodeSqlite } from "./helpers/node-sqlite.ts";

let serial = 0;
async function setup(repo?: LibraryRepository) {
  let today = new Date(2026, 2, 14, 12);
  const l = testLibrary({ ...(repo ? { repo } : {}), now: () => today });
  const deps: DocumentDeps = { repo: l.repo, files: l.files, docs: l.docs, now: () => today };
  const receipts = await ensureFolder(l.repo, l.files, "finance_receipts", namer, { year: 2026 });
  const inbox = await ensureFolder(l.repo, l.files, "inbox", namer, { year: 2026 });
  const save = async (name: string, folder: FolderRecord): Promise<string> => {
    const res = await l.docs.create({ meta: meta({ id: `01JENTRY${String(++serial).padStart(18, "0")}`, title: name }), fileName: name, folder, pages: [l.page(name)], needsReview: true, mode: "receipt" });
    await l.quiet();
    return res.record.id;
  };
  return { l, deps, receipts, inbox, save, on: (d: Date) => (today = d) };
}
const doc = async (l: TestLibrary, id: string) => (await l.repo.getDocument(id))!;

describe("a document in the library", () => {
  it("is renamed and moved with its file; the PDF is written again with the new name inside", async () => {
    const { l, deps, receipts, inbox, save } = await setup();
    const id = await save("Costco", receipts);
    await save("Taken", receipts);
    expect(await renameDocument(id, "Taken!", "Taken", deps)).toMatchObject({ title: "Taken!", fileStatus: "pending_pdf" });
    const name = (await doc(l, id)).fileName;
    expect(name).not.toBe("Taken.pdf");
    expect(await l.files.exists("Finance/Receipts/Costco.pdf")).toBe(false);
    expect((await moveDocument(id, inbox, deps)).meta.folder).toBe("Inbox");
    await l.quiet();
    expect(await l.pdf(id)).toMatchObject({ title: "Taken!", meta: { title: "Taken!", folder: "Inbox" } });
    expect(await doc(l, id)).toMatchObject({ folderPath: "Inbox", fileName: name, fileStatus: "ready", versionNumber: 1 });
  });

  it("takes new fields; what lies in a sensitive folder stays sensitive", async () => {
    const { l, deps, inbox, save } = await setup();
    const id = await save("Lease", inbox);
    const changed = await updateDocumentMeta(id, { type: "contract", documentDate: "2026-01-05", language: "de", sensitivity: "sensitive", tags: ["home"], needsReview: false }, deps);
    expect(changed).toMatchObject({ type: "contract", documentDate: "2026-01-05", sensitivity: "sensitive", tags: ["home"], needsReview: false });
    expect(changed.meta).toMatchObject({ documentDate: "2026-01-05", language: "de", sensitivity: "sensitive" });
    expect((await updateDocumentMeta(id, { sensitivity: "normal", language: null, documentDate: null }, deps)).meta.language).toBeUndefined();
    expect(await doc(l, id)).toMatchObject({ sensitivity: "normal", documentDate: null });
    const ids = await ensureFolder(l.repo, l.files, "ids", namer, { year: 2026 });
    await moveDocument(id, ids, deps);
    expect((await updateDocumentMeta(id, { sensitivity: "normal" }, deps)).sensitivity).toBe("sensitive");
  });

  it("lies in the trash for 30 days, comes back whole, and leaves nothing when it goes", async () => {
    const { l, deps, inbox, save, on } = await setup();
    const id = await save("Exam", inbox);
    await moveToTrash(id, deps);
    expect(await l.files.exists("Inbox/Exam.pdf")).toBe(false);
    expect(await l.repo.listDocuments()).toEqual([]);
    const other = await save("Exam", inbox);
    const back = (await restoreFromTrash(id, deps))!;
    expect(back.trashedAt).toBeNull();
    expect(back.fileName).not.toBe((await doc(l, other)).fileName);
    expect((await l.pdf(id)).pages).toEqual(["Exam"]);
    expect((await l.docs.state(id)).pages).toHaveLength(1);

    await moveToTrash(id, deps);
    on(new Date(2026, 3, 1));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    on(new Date(2026, 5, 1));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    on(new Date(2026, 5, 2));
    expect(await purgeExpiredTrash(deps)).toBe(1);
    expect(await l.repo.getDocument(id)).toBeNull();
    expect(await l.files.exists(pagesDir(id))).toBe(false);
    await deleteForever(other, deps);
    expect(await l.files.exists("Inbox/Exam.pdf")).toBe(false);
  });

  it("keeps what is in the trash for 30 days, whatever the phone's clock says for a while", async () => {
    const { l, deps, save, inbox, on } = await setup();
    const id = await save("Contract", inbox);
    await moveToTrash(id, deps);
    // Set ahead for an evening (some games want that), and right again the next day.
    on(new Date(2027, 0, 1, 20));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    on(new Date(2027, 0, 1, 23));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    on(new Date(2026, 2, 15, 12));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    // A few minutes past the thirtieth midnight are not 30 days.
    on(new Date(2026, 3, 13, 0, 5));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    expect(daysLeftInTrash((await doc(l, id)).trashedAt!, new Date(2026, 3, 13, 0, 5))).toBe(1);
    on(new Date(2026, 3, 13, 12, 5));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    on(new Date(2026, 3, 14, 12, 5));
    expect(await purgeExpiredTrash(deps)).toBe(1);
  });

  it("counts from now when it was deleted while the clock stood in the past", async () => {
    const { l, deps, save, inbox, on } = await setup();
    const id = await save("Contract", inbox);
    // The battery was empty: the phone begins at some old date.
    on(new Date(2020, 0, 1));
    await moveToTrash(id, deps);
    for (const day of [15, 16, 17, 30]) {
      on(new Date(2026, 2, day));
      expect(await purgeExpiredTrash(deps)).toBe(0);
    }
    on(new Date(2026, 3, 16));
    expect(await purgeExpiredTrash(deps)).toBe(1);
    expect(await l.repo.getDocument(id)).toBeNull();
  });

  it("never goes by a date that can't be read", async () => {
    const { l, deps, save, inbox, on } = await setup();
    const id = await save("Contract", inbox);
    await moveToTrash(id, deps);
    await l.repo.trashDocument(id, "yesterday");
    on(new Date(2026, 5, 1));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    on(new Date(2026, 6, 1));
    expect(await purgeExpiredTrash(deps)).toBe(0);
    expect(daysLeftInTrash("yesterday", new Date(2026, 6, 1))).toBe(30);
  });

  it("does not delete what came back while somebody was looking at the trash", async () => {
    const { l, deps, save, inbox } = await setup();
    const id = await save("Contract", inbox);
    await moveToTrash(id, deps);
    // Another device restored it, and sync brought it back.
    await restoreFromTrash(id, deps);
    expect(await deleteFromTrash(id, deps)).toBe(false);
    expect((await l.pdf(id)).pages).toEqual(["Contract"]);
    await moveToTrash(id, deps);
    expect(await deleteFromTrash(id, deps)).toBe(true);
    expect(await l.repo.getDocument(id)).toBeNull();
  });

  it("is built after all when it was deleted before its PDF was ready", async () => {
    const { l, deps, inbox } = await setup();
    const res = await l.docs.create({ meta: meta({ id: "01JENTRYQUICK0000000000001" }), fileName: "Quick", folder: inbox, pages: [l.page("q")], needsReview: false, mode: null });
    await moveToTrash(res.record.id, deps);
    await l.quiet();
    expect(await l.files.exists("Inbox/Quick.pdf")).toBe(false);
    await restoreFromTrash(res.record.id, deps);
    await l.quiet();
    expect((await l.pdf(res.record.id)).pages).toEqual(["q"]);
  });
});

const failed = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e instanceof FolderError ? e.code : String(e)));

describe.each(["memory", "sqlite"])("folders (%s)", (kind) => {
  const open = async () => {
    const repo = kind === "memory" ? new MemoryLibraryRepository() : new SqliteLibraryRepository(openNodeSqlite());
    await repo.init();
    return setup(repo);
  };

  it("are renamed with everything inside, on disk and in the index", async () => {
    const { l, receipts, save, deps } = await open();
    const [a, gone] = [await save("A", receipts), await save("Gone", receipts)];
    await moveToTrash(gone, deps);
    const finance = (await l.repo.findFolderByPath("Finance"))!;
    expect(await renameFolder(l.repo, l.files, finance.id, "Money: 2026")).toMatchObject({ name: "Money 2026", path: "Money 2026" });
    expect(await doc(l, a)).toMatchObject({ folderPath: "Money 2026/Receipts" });
    expect((await l.repo.getFolder(receipts.id))!.path).toBe("Money 2026/Receipts");
    expect((await l.pdf(a)).pages).toEqual(["A"]);
    expect(await l.files.exists("Finance")).toBe(false);
    expect((await restoreFromTrash(gone, deps))!.folderPath).toBe("Money 2026/Receipts");
    expect((await l.pdf(gone)).pages).toEqual(["Gone"]);
    expect(await failed(renameFolder(l.repo, l.files, finance.id, "Inbox"))).toBe("name_taken");
    // Only the case: some file systems take both for the same directory.
    expect((await renameFolder(l.repo, l.files, finance.id, "money 2026")).path).toBe("money 2026");
    expect((await l.pdf(a)).pages).toEqual(["A"]);
  });

  it("keep their name when the index can't be written, and find their files again when the app was stopped there", async () => {
    const { l, receipts, save } = await open();
    const a = await save("A", receipts);
    const finance = (await l.repo.findFolderByPath("Finance"))!;
    const rename = l.repo.renameFolder.bind(l.repo);
    l.repo.renameFolder = () => Promise.reject(new Error("disk full"));
    await expect(renameFolder(l.repo, l.files, finance.id, "Money")).rejects.toThrow("disk full");
    expect((await l.pdf(a)).pages).toEqual(["A"]);
    // Stopped before the directory was back.
    const move = l.files.move.bind(l.files);
    l.files.move = (from, to) => (to === "Finance" ? Promise.reject(new Error("killed")) : move(from, to));
    await expect(renameFolder(l.repo, l.files, finance.id, "Money")).rejects.toThrow("disk full");
    expect(await l.files.exists("Finance")).toBe(false);
    l.files.move = move;
    l.repo.renameFolder = rename;
    await repairFolders(l.repo, l.files);
    expect((await l.pdf(a)).pages).toEqual(["A"]);
  });

  it("are deleted with their subfolders; the documents move, the app's own folders stay", async () => {
    const { l, inbox, save } = await open();
    const trip = await ensureChildFolder(l.repo, l.files, await ensureFolder(l.repo, l.files, "archive", namer, { year: 2026 }), "Trip");
    const hotel = await ensureChildFolder(l.repo, l.files, trip, "Hotel");
    const [a, b] = [await save("Ticket", trip), await save("Ticket", hotel)];
    expect(await failed(deleteFolder(l.repo, l.files, trip.id, { moveTo: hotel }))).toBe("target_inside");
    expect(await failed(deleteFolder(l.repo, l.files, inbox.id, { moveTo: trip }))).toBe("protected");
    await deleteFolder(l.repo, l.files, trip.id, { moveTo: inbox });
    expect((await l.repo.listFolders()).map((f) => f.path)).not.toContain(hotel.path);
    expect(await l.files.exists(trip.path)).toBe(false);
    const [x, y] = [await doc(l, a), await doc(l, b)];
    expect([x.folderPath, y.folderPath]).toEqual(["Inbox", "Inbox"]);
    expect(x.fileName).not.toBe(y.fileName);
    expect((await l.pdf(b)).pages).toEqual(["Ticket"]);
  });
});
