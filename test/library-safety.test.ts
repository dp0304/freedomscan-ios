/**
 * Nothing may get lost, whenever the phone stops: every operation is cut off after each single step it takes
 * on the disk and in the index, the app starts again, and everything has to be as before or as after it.
 */
import { describe, expect, it, vi } from "vitest";
import type { Layer } from "@freedomscan/studio";
import { deleteForever, moveDocument, moveToTrash, renameDocument, restoreFromTrash, updateDocumentMeta } from "../src/lib/library/documents.ts";
import { deleteFolder, ensureChildFolder, ensureFolder, renameFolder } from "../src/lib/library/folders.ts";
import type { DocumentRecord, FolderRecord } from "../src/lib/library/types.ts";
import { meta, record } from "./helpers/fixtures.ts";
import { namer, ocrOf, pdfBytes } from "./helpers/docs.ts";
import { cutEverywhere, type CutResult, type Phone, type Scene } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

let serial = 0;
const folderOf = (p: Phone, key: "inbox" | "finance_receipts" | "ids"): Promise<FolderRecord> => ensureFolder(p.repo, p.files, key, namer, { year: 2026 });

/** A scan as the review saves it. */
async function scan(p: Phone, title: string, pages: string[], folder?: FolderRecord): Promise<DocumentRecord> {
  const res = await p.docs.create({
    meta: meta({ id: `01JSAFE${String(++serial).padStart(19, "0")}`, title, type: "passport", fields: [{ key: "expiryDate", value: "2099-09-02", confidence: 1 }] }),
    fileName: title,
    folder: folder ?? (await folderOf(p, "inbox")),
    pages: pages.map((n) => p.page(n, { ocr: ocrOf(`WORDS ${n}`), photo: { uri: p.engine.put(`photo of ${n}`), width: 1000, height: 1414 } })),
    needsReview: false,
    mode: "document",
  });
  return res.record;
}
/** One that is finished: its PDF is in its folder. */
async function filed(p: Phone, title: string, pages: string[], folder?: FolderRecord): Promise<DocumentRecord> {
  const d = await scan(p, title, pages, folder);
  await p.quiet();
  return (await p.rawRepo.getDocument(d.id))!;
}
/** One that came through sync or from an older app version: only the PDF is there. */
async function received(p: Phone, title: string, pages: string[]): Promise<DocumentRecord> {
  const folder = await folderOf(p, "inbox");
  const id = `01JSAFE${String(++serial).padStart(19, "0")}`;
  const d = record({ id, title, folderId: folder.id, folderPath: folder.path, pages: pages.length, versionNumber: 3, meta: meta({ id, title, type: "contract", fields: [], pages: pages.length, version: { number: 3, author: { kind: "device", device: "other" }, createdAt: "2026-03-14T10:00:00-07:00" } }) });
  await p.files.write(`${folder.path}/${d.fileName}`, pdfBytes({ pages, title, text: pages.map((n) => `text of ${n}`) }));
  await p.rawRepo.upsertDocument(d);
  await p.docs.background.received(id);
  await p.quiet();
  return (await p.rawRepo.getDocument(id))!;
}
const keysOf = async (p: Phone, id: string) => (await p.docs.state(id)).pages.map((x) => x.key);
const redaction: Layer = { id: "black", kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 500, cy: 350, w: 1000, h: 700, rotation: 0 };

const scenes: Record<string, Scene<never>> = {};
const scene = <S>(name: string, s: Scene<S>) => void (scenes[name] = s as unknown as Scene<never>);

scene("save a scan", { before: async () => null, run: (p) => scan(p, "Lease", ["a", "b"]) });
scene("save a scan under a name that is taken", { before: (p) => filed(p, "Lease", ["a"]), run: (p) => scan(p, "Lease", ["b"]) });
scene("change the details", { before: (p) => filed(p, "Lease", ["a"]), run: (p, d) => updateDocumentMeta(d.id, { tags: ["home"], fields: [{ key: "expiryDate", value: "2098-01-02", confidence: 1 }] }, p.deps) });
scene("turn a page", { before: (p) => filed(p, "Lease", ["a", "b"]), run: async (p, d) => p.docs.rotatePages(d.id, (await keysOf(p, d.id)).slice(0, 1), 90) });
scene("an edit session", {
  before: (p) => filed(p, "Lease", ["a", "b", "c"]),
  run: async (p, d) => {
    await p.docs.beginEdit(d.id);
    const keys = await keysOf(p, d.id);
    await p.docs.removePages(d.id, [keys[1]!]);
    await p.docs.orderPages(d.id, [keys[2]!, keys[0]!]);
    await p.docs.endEdit(d.id);
  },
  // The app stopped between the two edits of the session.
  between: (now) => now.length === 1 && JSON.stringify(now[0]!.pages) === '["a","c"]',
});
scene("blacken a spot", { before: (p) => filed(p, "Lease", ["a"]), run: async (p, d) => p.docs.setLayers(d.id, (await keysOf(p, d.id))[0]!, { layers: [redaction], assets: {} }) });
scene("undo", {
  before: async (p) => {
    const d = await filed(p, "Lease", ["a", "b"]);
    await p.docs.removePages(d.id, (await keysOf(p, d.id)).slice(0, 1));
    await p.quiet();
    return d;
  },
  run: (p, d) => p.docs.undoLast(d.id),
});
scene("go back to an old version", {
  before: async (p) => {
    const d = await filed(p, "Lease", ["a", "b"]);
    await p.docs.removePages(d.id, (await keysOf(p, d.id)).slice(0, 1));
    await p.quiet();
    return d;
  },
  run: (p, d) => p.docs.restoreVersion(d.id, 1),
});
scene("edit a document that came through sync", { before: (p) => received(p, "Lease", ["r1", "r2"]), run: async (p, d) => p.docs.removePages(d.id, (await keysOf(p, d.id)).slice(0, 1)) });
scene("rename a document", { before: async (p) => (await filed(p, "Other", ["x"]), filed(p, "Lease", ["a"])), run: (p, d) => renameDocument(d.id, "Contract", "Contract", p.deps) });
scene("rename a document that came through sync", { before: (p) => received(p, "Lease", ["r1", "r2"]), run: (p, d) => renameDocument(d.id, "Contract", "Contract", p.deps) });
scene("move a document", {
  before: async (p) => ({ d: await filed(p, "Lease", ["a"]), to: await folderOf(p, "finance_receipts"), other: await filed(p, "Lease", ["x"], await folderOf(p, "finance_receipts")) }),
  run: (p, s) => moveDocument(s.d.id, s.to, p.deps),
});
scene("move a document that came through sync", { before: async (p) => ({ d: await received(p, "Lease", ["r1"]), to: await folderOf(p, "finance_receipts") }), run: (p, s) => moveDocument(s.d.id, s.to, p.deps) });
scene("delete a document", { before: (p) => filed(p, "Lease", ["a"]), run: (p, d) => moveToTrash(d.id, p.deps) });
scene("delete a document that came through sync", { before: (p) => received(p, "Lease", ["r1"]), run: (p, d) => moveToTrash(d.id, p.deps) });
scene("bring a document back", {
  before: async (p) => {
    const d = await filed(p, "Lease", ["a"]);
    await moveToTrash(d.id, p.deps);
    await filed(p, "Lease", ["other"]);
    return d;
  },
  run: (p, d) => restoreFromTrash(d.id, p.deps),
});
scene("bring back one that came through sync", {
  before: async (p) => {
    const d = await received(p, "Lease", ["r1"]);
    await moveToTrash(d.id, p.deps);
    await filed(p, "Lease", ["other"]);
    return d;
  },
  run: (p, d) => restoreFromTrash(d.id, p.deps),
});
scene("empty the trash", {
  before: async (p) => {
    const ds = [await filed(p, "Lease", ["a", "b"]), await received(p, "Bill", ["r1"])];
    for (const d of ds) await moveToTrash(d.id, p.deps);
    await filed(p, "Stays", ["s"]);
    return ds;
  },
  run: async (p, ds) => {
    for (const d of ds) await deleteForever(d.id, p.deps);
  },
  between: (now, before) => now.length === 2 && now.every((d) => before.some((b) => JSON.stringify(b) === JSON.stringify(d))),
});
scene("rename a folder", {
  before: async (p) => {
    const finance = await folderOf(p, "finance_receipts");
    await filed(p, "Bill", ["a"], finance);
    await filed(p, "Trip", ["b"], await ensureChildFolder(p.repo, p.files, finance, "2026"));
    return finance;
  },
  run: (p, f) => renameFolder(p.repo, p.files, f.id, "Bons"),
});
scene("delete a folder", {
  before: async (p) => {
    const inbox = await folderOf(p, "inbox");
    const mine = await ensureChildFolder(p.repo, p.files, inbox, "Old flat");
    await filed(p, "Lease", ["x"]);
    await filed(p, "Lease", ["a"], mine);
    await filed(p, "Keys", ["b"], mine);
    return { mine, inbox };
  },
  run: (p, s) => deleteFolder(p.repo, p.files, s.mine.id, { moveTo: s.inbox }),
  // One document after the other moves out.
  between: (now, before) => now.length === before.length && now.every((d) => d.pages !== null && !d.trashed),
});
scene("import four files", {
  before: async () => null,
  run: (p) => {
    const file = (name: string, content: string | Uint8Array) => ({ uri: p.engine.put(content, name.split(".").pop()), name });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, ...new TextEncoder().encode("photo")]);
    return p.docs.importFiles([file("Report.pdf", pdfBytes({ pages: ["r1", "r2"], text: ["first page", ""] })), file("photo.jpg", jpeg), file("notes.txt", "one\ftwo"), file("Report.pdf", pdfBytes({ pages: ["q1"] }))]);
  },
  // Each file is a document of its own: the others are there.
  between: (now, _before, after) => now.every((d) => after.some((a) => a.title === d.title && JSON.stringify(a.pages) === JSON.stringify(d.pages))),
});
scene("move pages into another document", {
  before: async (p) => ({ from: await filed(p, "Stack", ["a", "b"]), to: await filed(p, "Lease", ["x"]) }),
  run: async (p, s) => p.docs.movePages(s.from.id, (await keysOf(p, s.from.id)).slice(0, 1), { docId: s.to.id, at: 1 }),
  // In both rather than in none.
  between: (now) => now.length === 2 && JSON.stringify(now.map((d) => d.pages)) === '[["x","a"],["a","b"]]',
});
scene("put two documents together", {
  before: async (p) => [(await filed(p, "One", ["a"])).id, (await filed(p, "Two", ["b"])).id],
  run: async (p, ids) => p.docs.merge(ids, { title: "Both", folder: await folderOf(p, "inbox"), keepOriginals: false }),
  between: (now) => now.some((d) => d.title === "Both") && now.length === 3 && now.every((d) => d.pages !== null),
});

/**
 * Every step of every scene takes minutes (about 3,500 times off and on again): normally a spread of them is
 * tried, all of them with CUTS=all. CUTS_ONLY takes the scenes whose name contains it.
 */
const all = process.env.CUTS === "all";
const only = process.env.CUTS_ONLY ?? "";
const told = (b: CutResult) => `after ${b.after} (${b.step}):\n  ${b.faults.join("\n  ")}`;

describe.each([
  ["the app is gone", "off", 8],
  ["there is no room any more", "full", 3],
  ["one step fails", "once", 3],
] as const)("nothing is lost, mixed up or left over when %s in the middle of it", (_what, how, atMost) => {
  it.each(Object.keys(scenes).filter((name) => name.includes(only)))("%s", { timeout: all ? 1_800_000 : 120_000 }, async (name) => {
    const { steps, bad } = await cutEverywhere(scenes[name]!, how, all ? {} : { atMost });
    expect(steps.length).toBeGreaterThan(5);
    expect(bad.map(told)).toEqual([]);
  });
});
