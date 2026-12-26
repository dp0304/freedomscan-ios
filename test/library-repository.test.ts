import { readSentence } from "@freedomscan/core";
import { describe, expect, it } from "vitest";
import { MemoryLibraryRepository } from "../src/lib/library/memory.ts";
import { SqliteLibraryRepository, globPattern } from "../src/lib/library/sqlite.ts";
import type { DocumentRecord, LibraryRepository, ListedDocument, ReminderRecord } from "../src/lib/library/types.ts";
import { meta, record } from "./helpers/fixtures.ts";
import { openNodeSqlite } from "./helpers/node-sqlite.ts";

const impls: [string, () => Promise<LibraryRepository>][] = [
  ["memory", async () => new MemoryLibraryRepository()],
  [
    "sqlite",
    async () => {
      const repo = new SqliteLibraryRepository(openNodeSqlite());
      await repo.init();
      return repo;
    },
  ],
];

const folder = (id: string, path: string, parentId: string | null = null) => ({
  id,
  parentId,
  name: path.split("/").pop() as string,
  path,
  sensitive: false,
  systemKey: null,
  shared: false,
  createdAt: "2026-01-01T00:00:00Z",
});

describe.each(impls)("LibraryRepository contract (%s)", (_name, make) => {
  it("stores folders and rejects duplicate paths", async () => {
    const repo = await make();
    await repo.insertFolder({ ...folder("f1", "Finance"), systemKey: "finance" });
    await repo.insertFolder(folder("f2", "Finance/Receipts", "f1"));
    expect((await repo.findFolderByPath("Finance/Receipts"))?.id).toBe("f2");
    expect((await repo.findFolderByKey("finance"))?.id).toBe("f1");
    await expect(repo.insertFolder(folder("f3", "Finance"))).rejects.toThrow();
    expect((await repo.listFolders()).map((f) => f.path)).toEqual(["Finance", "Finance/Receipts"]);
  });

  it("lists by folder (with subfolders), sorts, filters and round-trips records", async () => {
    const repo = await make();
    await repo.upsertDocument(record({ id: "a", title: "b receipt", folderPath: "Finance/Receipts", documentDate: "2026-03-14", tags: ["tax"] }));
    await repo.upsertDocument(record({ id: "b", title: "A bill", folderPath: "Finance", documentDate: "2026-05-01", needsReview: true }));
    await repo.upsertDocument(record({ id: "c", title: "c other", folderPath: "Financial", documentDate: null, fileStatus: "pending_pdf" }));

    const doc = await repo.getDocument("a");
    expect(doc?.meta.fields[0]?.key).toBe("vendor");
    expect(doc?.tags).toEqual(["tax"]);

    const inFinance = await repo.listDocuments({ folderPath: "Finance", includeSubfolders: true });
    expect(inFinance.map((d) => d.id)).toEqual(["b", "a"]); // document date desc; "Financial" excluded
    expect((await repo.listDocuments({ folderPath: "Finance" })).map((d) => d.id)).toEqual(["b"]);
    expect((await repo.listDocuments({ sort: "title" })).map((d) => d.id)).toEqual(["b", "a", "c"]);
    expect((await repo.listDocuments({ needsReview: true })).map((d) => d.id)).toEqual(["b"]);
    expect((await repo.listDocuments({ tag: "tax" })).map((d) => d.id)).toEqual(["a"]);
    expect((await repo.listDocuments({ fileStatus: "pending_pdf" })).map((d) => d.id)).toEqual(["c"]);
    expect((await repo.listDocuments({ sort: "title", notType: "receipt" })).map((d) => d.id)).toEqual([]);
    expect(await repo.countDocuments()).toBe(3);
    expect(await repo.countDocuments({ needsReview: true })).toBe(1);
    expect(await repo.fileNamesInFolder("Finance")).toEqual(["A bill.pdf"]);
    expect(await repo.listTags()).toEqual([{ name: "tax", count: 1 }]);
  });

  it("lists documents without their text, and counts them by type", async () => {
    const repo = await make();
    await repo.upsertDocument(record({ id: "a", type: "receipt", sizeBytes: 10, text: "long" }));
    await repo.upsertDocument(record({ id: "b", type: "receipt", sizeBytes: 5 }));
    await repo.upsertDocument(record({ id: "c", type: "mistake", sizeBytes: 7 }));
    await repo.upsertDocument(record({ id: "d", type: "contract", sizeBytes: 90 }));
    await repo.trashDocument("d", "2026-06-01T00:00:00Z");
    const listed = await repo.listDocuments();
    expect(listed.every((d) => !("text" in d))).toBe(true);
    const { text, ...rest } = (await repo.getDocument("a"))!;
    expect(text).toBe("long");
    expect(listed.find((d) => d.id === "a")).toEqual(rest);
    expect(await repo.listDocuments({ notType: "mistake" })).toHaveLength(2);
    expect(await repo.countByType()).toEqual([
      { type: "receipt", count: 2, bytes: 15 },
      { type: "mistake", count: 1, bytes: 7 },
    ]);
  });

  it("searches title, text, tags and fields; wildcards are literal", async () => {
    const repo = await make();
    await repo.upsertDocument(record({ id: "a", title: "Costco receipt", text: "TOTAL 83.20" }));
    await repo.upsertDocument(record({ id: "b", title: "100% done", type: "other", meta: meta({ id: "b", type: "other", fields: [] }) }));
    expect((await repo.searchDocuments({ terms: ["costco"] })).map((d) => d.id)).toEqual(["a"]);
    expect((await repo.searchDocuments({ terms: ["83.20", "receipt"] })).map((d) => d.id)).toEqual(["a"]);
    expect((await repo.searchDocuments({ terms: ["100%"] })).map((d) => d.id)).toEqual(["b"]);
    expect((await repo.searchDocuments({ terms: ["%"], types: ["receipt"] })).map((d) => d.id)).toEqual([]);
    for (const odd of ["*", "?", "[", "]", "^", "[a-z]", "a*b", "'", '"']) expect((await repo.searchDocuments({ terms: [odd] })).map((d) => d.id), odd).toEqual([]);
    // What is in the details is found, but not the names the app gives them.
    await repo.upsertDocument(record({ id: "c", title: "x", type: "receipt", tags: ["Taxes 2026"], meta: meta({ id: "c", type: "receipt", fields: [{ key: "vendor", value: "Blue Bottle", confidence: 1 }, { key: "total", value: 12.5, confidence: 1 }] }) }));
    for (const [term, found] of [["bottle", ["c"]], ["12.5", ["c"]], ["taxes", ["c"]], ["vendor", []], ["confidence", []]] as const) expect((await repo.searchDocuments({ terms: [term] })).map((d) => d.id), term).toEqual(found);
  });

  it("finds documents by the name of their kind, without some words, and by what else is asked", async () => {
    const repo = await make();
    const add = (id: string, x: Partial<DocumentRecord>) => repo.upsertDocument(record({ meta: meta({ id, fields: [] }), ...x, id }));
    await add("lunch", { type: "receipt", title: "晨光麵包店", text: "合計 175", folderPath: "財務/收據", documentDate: "2026-11-14" });
    await add("note", { type: "notes", title: "待辦", text: "記得拿收據", documentDate: "2026-11-13" });
    await add("draft", { type: "receipt", title: "草稿", text: "合計 90", documentDate: "2026-11-12" });
    const ids = async (q: Parameters<LibraryRepository["searchDocuments"]>[0]) => (await repo.searchDocuments(q)).map((d) => d.id);
    expect(await ids({ terms: ["收據"] })).toEqual(["lunch", "note", "draft"]);
    expect(await ids({ terms: ["收据", "合計"] })).toEqual(["lunch", "draft"]);
    expect(await ids({ terms: ["receipts"], without: ["草稿"] })).toEqual(["lunch"]);
    expect(await ids({ terms: [], without: ["收據"] })).toEqual([]);
    expect(await ids({ terms: ["合計"], only: (d) => d.folderPath.startsWith("財務") })).toEqual(["lunch"]);
    expect((await repo.searchDocuments({ terms: ["合計"], only: (d) => d.id === "lunch" }))[0]?.text).toBe("合計 175");
  });

  it("answers a question in a sentence", async () => {
    const repo = await make();
    const add = (id: string, x: Partial<DocumentRecord>) => repo.upsertDocument(record({ meta: meta({ id, fields: [] }), ...x, id }));
    await add("bakery-nov", { type: "receipt", title: "晨光麵包店", text: "晨光麵包店\n吐司 55\n合計 175", documentDate: "2026-11-14" });
    await add("bakery-may", { type: "receipt", title: "晨光麵包店 5月", text: "合計 90", documentDate: "2026-05-02" });
    await add("lease", { type: "lease", title: "租約 中山路", text: "房屋租賃契約書\n中山路麵包店樓上，current tenant", documentDate: "2026-01-01" });
    await add("night", { type: "bill", title: "台電 電費", text: "電費通知單", documentDate: null, capturedAt: "2026-11-30T23:30:00+08:00" });
    await add("gone", { type: "receipt", title: "晨光麵包店", documentDate: "2026-11-15", trashedAt: "2026-11-16T00:00:00Z" });
    const ask = async (q: string, scope = {}) => (await repo.answerDocuments(readSentence(q, "2026-12-24"), scope)).map((x) => x.doc.id);
    expect(await ask("麵包店的收據")).toEqual(["bakery-nov", "bakery-may", "lease"]);
    expect(await ask("上個月麵包店的收據")).toEqual(["bakery-nov"]);
    expect(await ask("上個月的帳單")).toEqual(["night"]);
    expect(await ask("麵包店的收據", { types: ["lease"] })).toEqual(["lease"]);
    expect(await ask("麵包店的收據", { without: ["吐司"], only: (d: ListedDocument) => d.type === "receipt" })).toEqual(["bakery-may"]);
    expect(await ask("麵包店的收據", { limit: 1 })).toEqual(["bakery-nov"]);
    // A word is found where it begins: "rent" is no part of "current".
    expect(await ask("rent")).toEqual([]);
    expect(await ask("curr")).toEqual(["lease"]);
    const [best] = await repo.answerDocuments(readSentence("上個月麵包店的收據", "2026-12-24"));
    expect(best).toMatchObject({ matched: 2, typed: true, timely: true, doc: { id: "bakery-nov", text: "晨光麵包店\n吐司 55\n合計 175" } });
  });

  it("finds a word in either Chinese script, in any case, with or without accents", async () => {
    const repo = await make();
    const add = (id: string, title: string, text: string) => repo.upsertDocument(record({ id, title, text, meta: meta({ id, fields: [] }) }));
    await add("cn", "租赁合约", "甲方确认收到押金，凭发票报销。");
    await add("tw", "租賃合約", "甲方確認收到押金，憑發票報銷。");
    await add("fr", "CAFÉ de la Gare", "Total à payer : 12,50 € [table 4] ^*?-");
    const ids = async (...terms: string[]) => (await repo.searchDocuments({ terms })).map((d) => d.id).sort();
    expect(await ids("合約")).toEqual(["cn", "tw"]);
    expect(await ids("合约")).toEqual(["cn", "tw"]);
    expect(await ids("確認", "发票")).toEqual(["cn", "tw"]);
    expect(await ids("憑發票報銷")).toEqual(["cn", "tw"]);
    expect(await ids("cafe")).toEqual(["fr"]);
    expect(await ids("ＣＡＦÉ")).toEqual(["fr"]);
    expect(await ids("a payer")).toEqual(["fr"]);
    for (const odd of ["[table 4]", "^*?-", "]", "-", "^", "*?"]) expect(await ids(odd), odd).toEqual(["fr"]);
    expect(await ids("tab?e")).toEqual([]);
  });

  it("writes one class per character that has other forms", () => {
    expect(globPattern("確4")).toBe("*[确確]4*".replace("4", globPattern("4").slice(1, -1)));
    expect(globPattern("a*b]").startsWith("*[a")).toBe(true);
  });

  it("trash hides documents and their reminders; restore brings them back", async () => {
    const repo = await make();
    await repo.upsertDocument(record({ id: "a", title: "Passport" }));
    const r: ReminderRecord = {
      id: "a:passport_expiry:expiryDate",
      documentId: "a",
      kind: "passport_expiry",
      title: "Passport",
      fieldKey: "expiryDate",
      dueDate: "2027-09-02",
      leadTimes: [{ months: 9 }, { months: 6 }],
      enabled: true,
      nextFireAt: null,
    };
    await repo.replaceReminders("a", [r]);
    expect(await repo.listReminders()).toEqual([r]);
    await repo.trashDocument("a", "2026-12-21T10:00:00Z");
    expect(await repo.listDocuments()).toEqual([]);
    expect((await repo.listDocuments({ trashed: true })).map((d) => d.id)).toEqual(["a"]);
    expect(await repo.listReminders()).toEqual([]);
    expect(await repo.countDocuments()).toBe(0);
    await repo.restoreDocument("a");
    expect((await repo.listReminders()).map((x) => x.id)).toEqual([r.id]);
    await repo.deleteDocument("a");
    expect(await repo.getDocument("a")).toBeNull();
  });
});
