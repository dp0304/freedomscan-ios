/** Several papers of one name on the user's own server: there a paper has a title, here also a file, and no two files of a folder have one name. */
import { createProvider, SyncEngine } from "@freedomscan/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveDocument, renameDocument } from "../src/lib/library/documents.ts";
import { libraryView, syncPass } from "../src/lib/sync/bridge.ts";
import { knownAgain } from "../src/lib/sync/known-again.ts";
import { SqlSyncStore } from "../src/lib/sync/store.ts";
import { pdfOnly } from "../src/lib/sync/targets.ts";
import { parsePdf } from "./helpers/docs.ts";
import { folder, scan } from "./helpers/histories.ts";
import { HomeServer } from "./helpers/home-server.ts";
import { faultsOf, newPhone, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

const sha = async (b: Uint8Array) => {
  let h = 2166136261;
  for (const x of b) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `fnv:${h.toString(16)}:${b.length}`;
};
const readMeta = async (b: Uint8Array) => parsePdf(b).meta ?? null;
const pagesOf = (b: Uint8Array) => parsePdf(b).pages.join();

let server: HomeServer;
let p: Phone;
let store: SqlSyncStore;
let engine: SyncEngine;

async function signIn(): Promise<void> {
  await p.quiet();
  store = await new SqlSyncStore(p.sql, p.files, "t1", libraryView(p.rawRepo, p.files)).init();
  const provider = createProvider({ kind: "self_hosted", rootPath: "/" }, { ...server.login }, { fetch: server.fetch as never });
  const samePages = async (path: string, pdf: Uint8Array) => pagesOf(await p.files.read(path)) === pagesOf(pdf);
  engine = new SyncEngine({ provider: knownAgain(provider, { store, repo: p.rawRepo, readMeta, samePages }), local: store, root: "/", deviceName: "Pixel", readDocumentId: async (b) => parsePdf(b).meta?.id ?? null, hash: sha, importFilter: pdfOnly });
  await pass(true);
}
async function pass(adoptAll = false): Promise<void> {
  await p.quiet();
  const report = await syncPass({ store, repo: p.rawRepo, files: p.files, dirty: p.dirty, hash: sha, readMeta, region: "intl-us", deviceName: "Pixel", onReplaced: (id, sameAs) => p.docs.newPdf(id, sameAs), onUnfinished: p.docs.outdated }, engine, { adoptAll });
  expect(report.errors).toEqual([]);
  await p.quiet();
}
/** What was changed on either side has gone over, and what followed from that too. */
const passes = async () => {
  for (let i = 0; i < 3; i++) await pass();
};
/** The papers here: page, title and file. */
const here = async () => {
  await p.quiet();
  const docs = await p.rawRepo.listDocuments();
  return (await Promise.all(docs.map(async (d) => `${pagesOf(await p.files.read(`${d.folderPath}/${d.fileName}`))}: ${d.title} = ${d.folderPath}/${d.fileName}`))).sort();
};
/** The papers over there: page, folder and title. */
const there = () => [...server.docs.values()].map((d) => `${pagesOf(server.now(d.id).file)}: ${d.folder}/${server.now(d.id).meta.title}`).sort();
const versions = () => [...server.docs.values()].map((d) => d.versions.length);
/** Whatever was asked for that changes something over there, since the last time. */
const told = () => server.asked.splice(0).filter((a) => !a.startsWith("GET"));

beforeEach(async () => {
  [server, p] = [new HomeServer(), await newPhone()];
});
afterEach(async () => {
  await p.quiet();
  expect(await faultsOf(p)).toEqual([]);
  p.docs.close();
});

describe("several papers of one name", () => {
  it("are sent once, and keep their files here and their titles over there", async () => {
    for (const page of ["a", "b", "c"]) await scan(p, "Receipt", [page]);
    const papers = ["a: Receipt = Inbox/Receipt.pdf", "b: Receipt = Inbox/Receipt (2).pdf", "c: Receipt = Inbox/Receipt (3).pdf"];
    expect(await here()).toEqual(papers);
    await signIn();
    expect(there()).toEqual(["a: Inbox/Receipt", "b: Inbox/Receipt", "c: Inbox/Receipt"]);
    told();
    await passes();
    expect(told()).toEqual([]);
    expect(versions()).toEqual([1, 1, 1]);
    expect(await here()).toEqual(papers);

    // Signed out and in again they are the same three.
    store.clear();
    await signIn();
    await passes();
    expect(told()).toEqual([]);
    expect(await here()).toEqual(papers);
  });

  it("take a name that another one has already: the number stays in the file", async () => {
    await scan(p, "Receipt", ["a"]);
    const bill = await scan(p, "Bill", ["b"]);
    await signIn();
    await renameDocument(bill.id, "Receipt", "Receipt", p.deps);
    await passes();
    const papers = ["a: Receipt = Inbox/Receipt.pdf", "b: Receipt = Inbox/Receipt (2).pdf"];
    expect(await here()).toEqual(papers);
    expect(there()).toEqual(["a: Inbox/Receipt", "b: Inbox/Receipt"]);
    told();
    await passes();
    expect(told()).toEqual([]);
  });

  it("move here without another title over there", async () => {
    const finance = await folder(p, "finance_receipts");
    await scan(p, "Receipt", ["a"], finance);
    const b = await scan(p, "Receipt", ["b"]);
    await signIn();
    await moveDocument(b.id, finance, p.deps);
    await passes();
    expect(await here()).toEqual(["a: Receipt = Finance/Receipts/Receipt.pdf", "b: Receipt = Finance/Receipts/Receipt (2).pdf"]);
    expect(there()).toEqual(["a: Finance/Receipts/Receipt", "b: Finance/Receipts/Receipt"]);
    told();
    await passes();
    expect(told()).toEqual([]);
  });

  it("follow what is done with them in a browser", async () => {
    const [a, b, c] = [await scan(p, "Receipt", ["a"]), await scan(p, "Receipt", ["b"]), await scan(p, "Receipt", ["c"])];
    await folder(p, "finance_receipts");
    await signIn();
    server.patch(a.id, { title: "Baker" });
    server.patch(c.id, { title: "Baker" });
    server.patch(b.id, { folderId: "Finance/Receipts" });
    told();
    await passes();
    expect((await here()).map((x) => x.replace(/ \(2\)/, " (n)"))).toEqual(expect.arrayContaining([expect.stringMatching(/^a: Baker = Inbox\/Baker/), expect.stringMatching(/^b: Receipt = Finance\/Receipts\/Receipt/), expect.stringMatching(/^c: Baker = Inbox\/Baker/)]));
    expect(new Set((await here()).map((x) => x.split(" = ")[1])).size).toBe(3);
    expect(there()).toEqual(["a: Inbox/Baker", "b: Finance/Receipts/Receipt", "c: Inbox/Baker"]);
    expect(told()).toEqual([]);
  });

  it("two that came by link both come in", async () => {
    for (const page of ["a", "b"]) server.receive("Payslip", [page], { folder: "Inbox" });
    await scan(p, "Payslip", ["c"]);
    await signIn();
    await passes();
    expect((await here()).map((x) => x.split(" = ")[0])).toEqual(["a: Payslip", "b: Payslip", "c: Payslip"]);
    expect(there()).toEqual(["a: Inbox/Payslip", "b: Inbox/Payslip", "c: Inbox/Payslip"]);
    expect(server.docs.size).toBe(3);
  });
});

describe("a title that no file name can hold", () => {
  const long = `${"關於大樓外牆整修工程第二期費用分攤與施工期間住戶注意事項".repeat(5)}說明`;
  it("stays whole over there, also after a change here", async () => {
    const { id } = await scan(p, long, ["a"]);
    await scan(p, "A/B: notes", ["b"]);
    await signIn();
    expect(there()).toEqual([`a: Inbox/${long}`, "b: Inbox/A/B: notes"]);
    await p.docs.rotatePages(id, [(await p.docs.state(id)).pages[0]!.key], 90);
    await passes();
    expect(server.docs.get(id)!.versions.length).toBeGreaterThan(1);
    expect(server.now(id).meta.title).toBe(long);
    told();
    await passes();
    expect(told()).toEqual([]);
    expect((await p.rawRepo.getDocument(id))!.title).toBe(long);
  });

  it("comes here whole when it is given in a browser", async () => {
    const { id } = await scan(p, "Notice", ["a"]);
    await signIn();
    server.patch(id, { title: long });
    told();
    await passes();
    expect((await p.rawRepo.getDocument(id))!.title).toBe(long);
    expect(told()).toEqual([]);
    expect(server.now(id).meta.title).toBe(long);
  });
});
