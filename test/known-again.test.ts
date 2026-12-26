/** Signed out and in again: the papers here and on the user's own server are the same ones (`lib/sync/known-again.ts`). */
import { createProvider, SyncEngine } from "@freedomscan/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveDocument, renameDocument, updateDocumentMeta } from "../src/lib/library/documents.ts";
import { libraryView, syncPass } from "../src/lib/sync/bridge.ts";
import { knownAgain, saysMore } from "../src/lib/sync/known-again.ts";
import { SqlSyncStore } from "../src/lib/sync/store.ts";
import { pdfOnly } from "../src/lib/sync/targets.ts";
import { parsePdf, pdfBytes } from "./helpers/docs.ts";
import { folder, scan } from "./helpers/histories.ts";
import { HomeServer } from "./helpers/home-server.ts";
import { faultsOf, newPhone, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

const sha = async (b: Uint8Array) => {
  let h = 2166136261;
  for (const x of b) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `fnv:${h.toString(16)}:${b.length}`;
};
const pagesOf = (b: Uint8Array) => JSON.stringify(parsePdf(b).pages);

let server: HomeServer;
let p: Phone;
let store: SqlSyncStore;
let engine: SyncEngine;
/** How many papers were compared page by page. */
let compared: number;

/** The first pass after signing in looks at every paper, as `SyncController` does it, and what it found is sent at once. */
async function signIn(): Promise<void> {
  await p.quiet();
  store = await new SqlSyncStore(p.sql, p.files, "t1", libraryView(p.rawRepo, p.files)).init();
  const readMeta = async (b: Uint8Array) => parsePdf(b).meta ?? null;
  const provider = createProvider({ kind: "self_hosted", rootPath: "/" }, { ...server.login }, { fetch: server.fetch as never });
  const samePages = async (path: string, pdf: Uint8Array) => (compared++, pagesOf(await p.files.read(path)) === pagesOf(pdf));
  engine = new SyncEngine({ provider: knownAgain(provider, { store, repo: p.rawRepo, readMeta, samePages }), local: store, root: "/", deviceName: "Pixel", readDocumentId: async (b) => parsePdf(b).meta?.id ?? null, hash: sha, importFilter: pdfOnly });
  await pass(true);
}
async function pass(adoptAll = false): Promise<void> {
  const readMeta = async (b: Uint8Array) => parsePdf(b).meta ?? null;
  const report = await syncPass({ store, repo: p.rawRepo, files: p.files, dirty: p.dirty, hash: sha, readMeta, region: "intl-us", deviceName: "Pixel", onReplaced: (id, sameAs) => p.docs.newPdf(id, sameAs), onUnfinished: p.docs.outdated }, engine, { adoptAll });
  expect(report.errors).toEqual([]);
  await p.quiet();
  if (store.owed.size > 0) await pass();
}
const signOut = () => store.clear();
const here = async () => (await p.rawRepo.listDocuments()).map((d) => `${d.folderPath}/${d.fileName}`).sort();
const there = () => [...server.docs.values()].map((d) => `${d.folder}/${server.now(d.id).meta.title}`).sort();
const versions = () => Object.fromEntries([...server.docs.values()].map((d) => [d.id, d.versions.length]));

beforeEach(async () => {
  [server, p, compared] = [new HomeServer(), await newPhone(), 0];
});
afterEach(async () => {
  await p.quiet();
  p.docs.close();
});

describe("signing in again", () => {
  it("knows every paper again, also those that were renamed or moved since they were sent", async () => {
    const [lease, bill, plain] = [await scan(p, "Lease", ["a", "b"]), await scan(p, "Bill", ["c"]), await scan(p, "Plain", ["d"])];
    await signIn();
    await renameDocument(lease.id, "Lease Main Street", "Lease Main Street", p.deps);
    await moveDocument(bill.id, await folder(p, "finance_receipts"), p.deps);
    await p.quiet();
    await pass();
    const [papers, shelf, sent] = [await here(), there(), versions()];
    expect(sent[lease.id]).toBeGreaterThan(1);

    signOut();
    server.asked.length = 0;
    await signIn();
    expect(await here()).toEqual(papers);
    expect(there()).toEqual(shelf);
    // Nothing goes there a second time.
    expect(versions()).toEqual(sent);
    expect(server.asked.filter((a) => !a.startsWith("GET"))).toEqual([]);
    expect((await store.all()).map((r) => [r.documentId, r.remoteId, r.dirty, r.syncState])).toEqual([lease, bill, plain].map((d) => [d.id, d.id, false, "synced"]));
    expect(await faultsOf(p)).toEqual([]);
  });

  it("compares the pages only of files that are not the same byte for byte", async () => {
    await scan(p, "Plain", ["a"]);
    await signIn();
    signOut();
    await signIn();
    expect(compared).toBe(0);
    expect(await here()).toEqual(["Inbox/Plain.pdf"]);
  });

  it("sends what was changed here while nobody was signed in, as a new version of the same paper", async () => {
    const { id } = await scan(p, "Lease", ["a"]);
    await signIn();
    const before = versions()[id]!;
    signOut();
    await updateDocumentMeta(id, { tags: ["home"], documentDate: "2026-12-01" }, p.deps);
    await p.quiet();
    await signIn();
    expect(await here()).toEqual(["Inbox/Lease.pdf"]);
    expect(there()).toEqual(["Inbox/Lease"]);
    expect(versions()[id]).toBe(before + 1);
    expect(server.now(id).meta).toMatchObject({ tags: ["home"], documentDate: "2026-12-01" });
    await pass();
    expect(versions()[id]).toBe(before + 1);
    expect(await faultsOf(p)).toEqual([]);
  });

  it("sends it also when the app was stopped before it got to that", async () => {
    const { id } = await scan(p, "Lease", ["a"]);
    await signIn();
    signOut();
    await updateDocumentMeta(id, { tags: ["home"] }, p.deps);
    await p.quiet();
    store = await new SqlSyncStore(p.sql, p.files, "t1", libraryView(p.rawRepo, p.files)).init();
    // The first pass ends, and with it the app: only what is written down is left.
    const rec = { documentId: id, path: "Inbox/Lease.pdf", contentHash: "x", versionNumber: 1, syncState: "synced" as const, updatedAt: "", dirty: false, remoteId: id };
    store.owed.add(id);
    await store.put(rec);
    expect((await store.get(id))!.dirty).toBe(true);
    // Without a counterpart over there it waits anyway, and is not called sent.
    await store.put({ ...rec, remoteId: undefined });
    expect((await store.get(id))!.dirty).toBe(false);
    store.owed.clear();
    await store.put(rec);
    expect((await store.get(id))!.dirty).toBe(false);
    await store.clear();
    await signIn();
    expect(server.now(id).meta.tags).toEqual(["home"]);
  });

  it("keeps both when the server says something new, or when its pages are others", async () => {
    const [bill, letter] = [await scan(p, "Bill", ["a"]), await scan(p, "Letter", ["b"])];
    await signIn();
    signOut();
    server.patch(bill.id, { tags: ["paid"] });
    server.addVersion(letter.id, { file: new TextDecoder().decode(pdfBytes({ ...parsePdf(server.now(letter.id).file), pages: ["b, signed"] })) });
    await signIn();
    const papers = await p.rawRepo.listDocuments();
    expect(papers).toHaveLength(4);
    expect(papers.map((d) => d.tags.join()).sort()).toEqual(["", "", "", "paid"]);
    const files = await Promise.all(papers.map(async (d) => parsePdf(await p.files.read(`${d.folderPath}/${d.fileName}`)).pages.join()));
    expect(files.sort()).toEqual(["a", "a", "b", "b, signed"]);
  });

  it("knows them by their place where the server could not read what the files say", async () => {
    server.illiterate = true;
    const { id } = await scan(p, "Lease", ["a"], undefined, { type: "lease", tags: ["home"] });
    await signIn();
    const [remote] = server.docs.keys();
    expect(remote).not.toBe(id);
    signOut();
    await signIn();
    expect(await here()).toEqual(["Inbox/Lease.pdf"]);
    expect(there()).toEqual(["Inbox/Lease"]);
    expect(await store.localIds([remote!])).toEqual(new Map([[remote, id]]));
    // The server was updated meanwhile: now it learns what it could not read then.
    signOut();
    server.illiterate = false;
    await signIn();
    expect(await here()).toEqual(["Inbox/Lease.pdf"]);
    expect(await p.rawRepo.getDocument(id)).toMatchObject({ title: "Lease", type: "lease", tags: ["home"] });
  });

  it("doesn't take another paper of the same name for one that is here", async () => {
    await scan(p, "Bill", ["mine"]);
    server.receive("Bill", ["theirs"], { folder: "Inbox" });
    await signIn();
    const files = await Promise.all((await p.rawRepo.listDocuments()).map(async (d) => parsePdf(await p.files.read(`${d.folderPath}/${d.fileName}`)).pages.join()));
    expect(files.sort()).toEqual(["mine", "theirs"]);
    expect(server.docs.size).toBe(2);
  });
});

describe("saysMore", () => {
  const plain = { type: "other" as const, documentDate: null, tags: [], fields: [], reminders: [], sensitivity: "normal" as const };
  const total = (value: string) => ({ key: "total" as const, value, confidence: 0.9 });
  it("asks for what somebody can have said, and not for what each side works out itself", () => {
    expect(saysMore(plain, plain)).toBe(false);
    expect(saysMore({ ...plain, type: "bill" }, plain)).toBe(true);
    expect(saysMore(plain, { ...plain, type: "bill" })).toBe(false);
    expect(saysMore({ ...plain, documentDate: "2026-12-01" }, plain)).toBe(true);
    expect(saysMore({ ...plain, sensitivity: "sensitive" }, plain)).toBe(true);
    expect(saysMore({ ...plain, fields: [total("12")] }, { ...plain, fields: [{ ...total("12"), confidence: 0.4 }] })).toBe(false);
    expect(saysMore({ ...plain, fields: [total("13")] }, { ...plain, fields: [total("12")] })).toBe(true);
    const day = { dueDate: "2027-01-01", leadTimes: [], enabled: true };
    expect(saysMore({ ...plain, reminders: [{ ...day, kind: "contract_expiry", fieldKey: "endDate" }] }, plain)).toBe(false);
    expect(saysMore({ ...plain, reminders: [{ ...day, kind: "custom", title: "Call Ann" }] }, plain)).toBe(true);
  });
});
