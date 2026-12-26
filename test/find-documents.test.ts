/** The search of the phone: words as they stand, conditions, and questions in a sentence. */
import type { Field } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { MemoryLibraryRepository } from "../src/lib/library/memory.ts";
import { SqliteLibraryRepository } from "../src/lib/library/sqlite.ts";
import type { DocumentRecord, LibraryRepository } from "../src/lib/library/types.ts";
import { findDocuments, markHits, type Asked } from "../src/lib/search.ts";
import { meta, record } from "./helpers/fixtures.ts";
import { openNodeSqlite } from "./helpers/node-sqlite.ts";

const NOW = new Date(2026, 11, 25, 10);
const value = (key: string, v: Field["value"]): Field => ({ key, value: v, confidence: 1 }) as Field;

async function library(repo: LibraryRepository) {
  await repo.init();
  const add = (id: string, x: Partial<DocumentRecord>, fields: Field[] = []) => repo.upsertDocument(record({ tags: [], capturedAt: "2026-08-01T09:00:00+08:00", meta: meta({ id, fields }), ...x, id }));
  await add("bakery", { type: "receipt", title: "晨光麵包店", text: "晨光麵包店\n合計 175", folderPath: "財務/收據", documentDate: "2026-11-14" }, [value("total", 175)]);
  await add("supermarket", { type: "receipt", title: "全聯", text: "全聯福利中心\n合計 1,250", folderPath: "財務/收據", documentDate: "2026-12-20", tags: ["旅行"] }, [value("total", 1250)]);
  await add("lease", { type: "lease", title: "租約 中山路", text: "房屋租賃契約書\n中山路麵包店樓上\n自 2026年3月1日 起", folderPath: "住家", documentDate: "2026-02-20" });
  await add("power", { type: "bill", title: "台電 電費", text: "台灣電力公司 電費通知單 2026年3月", folderPath: "財務/帳單", documentDate: "2026-04-02" });
  await add("march", { type: "invoice", title: "印刷費", text: "印刷", folderPath: "財務", documentDate: "2026-03-09" });
  return repo;
}

describe.each<[string, () => LibraryRepository]>([
  ["memory", () => new MemoryLibraryRepository()],
  ["sqlite", () => new SqliteLibraryRepository(openNodeSqlite())],
])("findDocuments (%s)", (_name, make) => {
  const ask = async (q: string, o: Partial<Asked> = {}) => {
    const f = await findDocuments(await library(make()), q, { now: NOW, ...o });
    return { ...f, ids: f.docs.map((d) => d.id) };
  };

  it("keeps to the words when documents have all of them", async () => {
    expect(await ask("麵包店")).toMatchObject({ ids: ["bakery", "lease"], meant: null, marks: ["麵包店"] });
    expect((await ask("收據 合計")).ids).toEqual(["supermarket", "bakery"]);
    expect((await ask("麵包店", { types: ["lease"] })).ids).toEqual(["lease"]);
  });

  it("understands conditions as the web app does", async () => {
    expect((await ask("類型:收據")).ids).toEqual(["supermarket", "bakery"]);
    expect((await ask("金額>1000")).ids).toEqual(["supermarket"]);
    expect((await ask("合計 金額<1000")).ids).toEqual(["bakery"]);
    // A German writes 1.000 for a thousand, an American for one.
    expect((await ask("betrag>1.000", { locale: "de" })).ids).toEqual(["supermarket"]);
    expect((await ask("amount>1.000", { locale: "en" })).ids).toEqual(["supermarket", "bakery"]);
    expect((await ask("#旅行")).ids).toEqual(["supermarket"]);
    expect((await ask("資料夾:財務 -收據")).ids).toEqual(["power", "march"]);
    expect((await ask("日期:2026-03")).ids).toEqual(["march"]);
    expect((await ask("麵包店", { period: "month" })).ids).toEqual([]);
    expect((await ask("", { period: "month" })).ids).toEqual(["supermarket"]);
  });

  it("answers a question", async () => {
    const f = await ask("上個月麵包店的收據在哪裡");
    expect(f).toMatchObject({ ids: ["bakery"], late: false, meant: { types: ["receipt"], dates: { start: "2026-11-01", end: "2026-11-30" } } });
    expect(markHits("晨光麵包店", f.marks)).toEqual([{ text: "晨光", hit: false }, { text: "麵包店", hit: true }]);
    // Asked for receipts only: the lease above a bakery stays out.
    expect((await ask("我要找麵包店的收據", { types: ["receipt"] })).ids).toEqual(["bakery"]);
  });

  it("puts what has the words themselves before what is from that time", async () => {
    expect(await ask("2026年3月")).toMatchObject({ ids: ["power", "lease", "march"], late: false });
  });

  it("says when nothing is from then, and shows some of the words rather than nothing", async () => {
    expect(await ask("去年麵包店的收據")).toMatchObject({ ids: ["bakery", "lease"], late: true });
    expect(await ask("印刷 電費")).toMatchObject({ ids: ["power", "march"], meant: { types: [], words: ["印刷", "电费"] } });
    expect(await ask("飛機票")).toMatchObject({ ids: [], meant: null });
  });
});
