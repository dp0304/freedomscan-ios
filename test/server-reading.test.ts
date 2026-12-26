/** Papers that came to the user's own server as photos: this phone reads them for it (`lib/server/reading.ts`). */
import { createProvider, SyncEngine } from "@freedomscan/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renameDocument, updateDocumentMeta } from "../src/lib/library/documents.ts";
import type { PageOcr } from "../src/lib/library/pages.ts";
import { ServerReading, whatWaits, type Waiting } from "../src/lib/server/reading.ts";
import { libraryView, syncPass } from "../src/lib/sync/bridge.ts";
import { SqlSyncStore } from "../src/lib/sync/store.ts";
import { pdfOnly } from "../src/lib/sync/targets.ts";
import { ocrOf, parsePdf } from "./helpers/docs.ts";
import { HomeServer } from "./helpers/home-server.ts";
import { newPhone, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

const INVOICE = "INVOICE\nExample Trading Ltd.\nInvoice number: 2026-0117\nInvoice date: November 3, 2026\nDue date: December 3, 2026\nSubtotal 1,150.00\nTax 100.00\nTotal due: $1,250.00";
/** What stands on the pretend photos; "blank" and everything else has nothing to read on it. */
const WRITTEN: Record<string, string> = { invoice: INVOICE, page2: "Terms and conditions", letter: "Dear Ann,\nsee you on Sunday.\nBob" };

const sha = async (b: Uint8Array) => {
  let h = 2166136261;
  for (const x of b) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `fnv:${h.toString(16)}:${b.length}`;
};
const metaIn = async (pdf: Uint8Array) => parsePdf(pdf).meta ?? null;

let server: HomeServer;
let p: Phone;
let store: SqlSyncStore;
let engine: SyncEngine;
let reading: ServerReading;
/** The phone was signed out. */
let signedOut: boolean;
/** The screen in front; null: another app is. */
let front: string | null;
/** Scripts there is a reader for. */
let scripts: string[];
/** The pages that were read, and how. */
let looked: string[];
let onPage: (what: string) => Promise<unknown>;
/** How long the reader rested, and what happened meanwhile. */
let rests: number[];
let resting: () => unknown;
let sent: number;

const pass = async () => {
  await syncPass(
    { store, repo: p.rawRepo, files: p.files, dirty: p.dirty, hash: sha, readMeta: metaIn, region: "intl-us", deviceName: "Pixel", samePages: async (path, other) => JSON.stringify(parsePdf(await p.files.read(path)).pages) === JSON.stringify(parsePdf(await p.files.read(other)).pages), onReplaced: (id, sameAs) => p.docs.newPdf(id, sameAs), onUnfinished: p.docs.outdated },
    engine,
    { adoptAll: false },
  );
  await p.quiet();
};
const startReading = () =>
  new ServerReading({
    fetch: server.fetch,
    login: async () => server.login,
    records: async () => (signedOut ? null : store),
    repo: p.repo,
    hashOf: async (path) => sha(await p.files.read(path)),
    docs: p.docs,
    engine: { compose: (job) => p.engine.compose(job), discard: (uri) => p.engine.discard(uri), papersIn: async (uri) => metaIn(await bytesAt(uri)), bytes: async (uri) => bytesAt(uri) },
    readers: () => scripts.join("+"),
    front: () => front,
    sent: () => void sent++,
    locale: "en",
    region: "intl-us",
    reason: "Text recognized",
    pause: async (ms) => {
      if (rests.push(ms) > 20) throw new Error("it never comes to an end");
      await resting();
    },
  });
const bytesAt = async (uri: string): Promise<Uint8Array> => p.disk.files.get(decodeURIComponent(uri.replace(/^file:\/\//, "")))!;
const waits = async (): Promise<Waiting | null> => JSON.parse((await store.getUnread()) ?? "null") as Waiting | null;
/** The one document of the phone. */
const paper = async () => {
  const docs = await p.repo.listDocuments();
  expect(docs).toHaveLength(1);
  return (await p.repo.getDocument(docs[0]!.id))!;
};
const kinds = (id: string) => server.docs.get(id)!.versions.map((v) => v.reason);

beforeEach(async () => {
  server = new HomeServer();
  p = await newPhone();
  store = await new SqlSyncStore(p.sql, p.files, "t1", libraryView(p.rawRepo, p.files)).init();
  engine = new SyncEngine({ provider: createProvider({ kind: "self_hosted", rootPath: "/" }, { ...server.login }, { fetch: server.fetch as never }), local: store, root: "/", deviceName: "Pixel", readDocumentId: async (b) => parsePdf(b).meta?.id ?? null, hash: sha, importFilter: pdfOnly });
  [signedOut, front, scripts, looked, rests, sent] = [false, "/", [], [], [], 0];
  onPage = async () => undefined;
  resting = () => undefined;
  p.docs.setOcr({
    page: async (uri, { urgent }) => {
      const what = /drawn\((.*?)\)/.exec(new TextDecoder().decode(await bytesAt(uri)))?.[1] ?? "";
      looked.push(`${what}${urgent ? " at once" : ""}`);
      await onPage(what);
      const wants = what === "korean" && !scripts.includes("kore") ? "kore" : undefined;
      return { ...ocrOf(what === "korean" ? (wants ? "02-123" : "안녕하세요") : (WRITTEN[what] ?? "")), ...(wants ? { layout: { wants } } : {}) } as PageOcr;
    },
  });
  reading = startReading();
});
afterEach(async () => {
  reading.stop();
  await p.quiet();
  p.docs.close();
});

describe("a paper that came by link as a photo", () => {
  it("is read on the phone and goes back as one version: text, kind, values and day, under the name it has", async () => {
    const id = server.receive("Bill - Ann", ["invoice", "page2"]);
    await pass();
    expect(await paper()).toMatchObject({ title: "Bill - Ann", folderPath: "Inbox/Ann", type: "other", text: "" });
    await reading.look();
    expect(looked).toEqual(["invoice", "page2"]);
    expect(sent).toBe(1);
    const { meta, text, file, pagesOf } = server.now(id);
    expect(kinds(id)).toEqual(["", "Text recognized"]);
    expect(meta).toMatchObject({ title: "Bill - Ann", type: "invoice", documentDate: "2026-11-03", language: "en" });
    expect(meta.typeConfidence).toBeGreaterThan(0.5);
    expect(meta.fields.find((f) => f.key === "invoiceNumber")?.value).toBe("2026-0117");
    expect(text).toEqual([{ page: 1, text: INVOICE }, { page: 2, text: "Terms and conditions" }]);
    // The words lie behind the pictures, and the pictures are the same.
    expect(parsePdf(file)).toMatchObject({ pages: ["invoice", "page2"], text: [INVOICE, "Terms and conditions"] });
    expect(pagesOf).toBe(2);
    expect(server.docs.get(id)!.needsReading).toBe(false);

    // It comes back the usual way, as the same document.
    await pass();
    expect(await paper()).toMatchObject({ title: "Bill - Ann", folderPath: "Inbox/Ann", type: "invoice", documentDate: "2026-11-03", syncState: "synced" });
    expect((await paper()).text).toContain("2026-0117");
    await reading.look();
    expect((await waits())!.papers).toEqual({});
    expect([looked.length, server.docs.get(id)!.versions.length]).toEqual([2, 2]);
  });

  it("isn't touched while somebody has it open", async () => {
    server.receive("Bill - Ann", ["invoice"]);
    await pass();
    front = `/document/${(await paper()).id}`;
    resting = () => {
      expect([looked, sent]).toEqual([[], 0]);
      if (rests.length === 3) front = "/";
    };
    await reading.look();
    expect(rests.slice(0, 3)).toEqual([20_000, 20_000, 20_000]);
    expect([looked, sent]).toEqual([["invoice"], 1]);
  });

  it("goes out when it is closed again, if somebody opened it while it was read; the phone finds it by its words before", async () => {
    server.receive("Bill - Ann", ["invoice"]);
    await pass();
    const { id } = await paper();
    onPage = async () => void (front = `/doc/${id}/text`);
    resting = async () => {
      if (rests.length < 3) expect([(await paper()).text, sent]).toEqual([INVOICE, 0]);
      else front = "/";
    };
    await reading.look();
    // Read once.
    expect([looked, sent]).toEqual([["invoice"], 1]);
  });

  it("isn't read again when a browser was faster", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    onPage = async () => server.addVersion(id, { file: new TextDecoder().decode(server.now(id).file), reason: "in a browser", text: JSON.stringify([{ page: 1, text: "INVOICE" }]) });
    await reading.look();
    expect(kinds(id)).toEqual(["", "in a browser"]);
    expect([sent, (await waits())!.papers]).toEqual([0, {}]);
  });

  it("gets no second version when a browser answers at the very same moment", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    server.before = { asks: "POST", then: () => server.addVersion(id, { file: new TextDecoder().decode(server.now(id).file), reason: "in a browser", text: JSON.stringify([{ page: 1, text: "INVOICE" }]) }) };
    await reading.look();
    expect(kinds(id)).toEqual(["", "in a browser"]);
    expect(sent).toBe(0);
  });

  it.each(["while it is read", "in the last moment"])("keeps the name, the tags and the kind that somebody gives it %s", async (when) => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    const say = () => server.patch(id, { title: "Roof repair", tags: ["house"], type: "receipt", reason: "in a browser" });
    if (when === "in the last moment") server.before = { asks: "POST", then: say };
    else onPage = async () => say();
    await reading.look();
    expect(kinds(id)).toEqual(["", "in a browser", "Text recognized"]);
    const { meta, text } = server.now(id);
    expect(meta).toMatchObject({ title: "Roof repair", tags: ["house"], type: "receipt", typeConfidence: 1 });
    expect(text).toHaveLength(1);
    // What stands on a paper of this kind is read as well.
    expect(meta.fields.length).toBeGreaterThan(0);
    await pass();
    expect(await paper()).toMatchObject({ title: "Roof repair", tags: ["house"], type: "receipt" });
  });

  it("keeps values that are there already", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    server.patch(id, { type: "receipt", fields: [{ key: "total", value: 12, confidence: 1, confirmed: true }] as never });
    await pass();
    await reading.look();
    expect(server.now(id).meta).toMatchObject({ type: "receipt", documentDate: null, fields: [{ key: "total", value: 12, confirmed: true }] });
    expect(server.now(id).text).toEqual([{ page: 1, text: INVOICE }]);
  });

  it("waits for the file when its pages were changed meanwhile", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    onPage = async () => void (onPage = async () => undefined, server.addVersion(id, { file: new TextDecoder().decode(server.now(id).file).replace('["invoice"]', '["letter"]'), reason: "another photo" }));
    await reading.look();
    expect([kinds(id), sent, server.asked.filter((r) => r.startsWith("POST"))]).toEqual([["", "another photo"], 0, [`POST /v1/documents/${id}/versions`]]);
    expect((await waits())!.papers[id]).toEqual({ pages: 1, version: 1 });
    await pass();
    await reading.look();
    expect(kinds(id)).toEqual(["", "another photo", "Text recognized"]);
    // A letter to Ann is of no kind the app knows. It has its text now, and that is all.
    expect(server.now(id)).toMatchObject({ meta: { type: "other", fields: [] }, text: [{ page: 1, text: WRITTEN.letter }] });
  });

  it("with nothing to read on it needs nobody else to look", async () => {
    const id = server.receive("Photo - Ann", ["dog"]);
    await pass();
    await reading.look();
    expect(server.docs.get(id)).toMatchObject({ needsReading: false, versions: [{ reason: "" }] });
    expect((await waits())!.papers).toEqual({});
  });

  it("waits for a reader when it is in a script nobody here can read", async () => {
    const id = server.receive("Letter - Ann", ["korean"]);
    await pass();
    await reading.look();
    await reading.look();
    expect([looked, server.docs.get(id)!.needsReading, sent]).toEqual([["korean"], true, 0]);
    scripts = ["kore"];
    await p.docs.readFor("kore");
    await p.quiet();
    await reading.look();
    expect(server.now(id).text).toEqual([{ page: 1, text: "안녕하세요" }]);
  });

  it("is only read where it is a picture: what is typed in the PDF says so itself", async () => {
    const id = server.receive("Bill - Ann", ["typed", "invoice"], { text: ["Cover letter", ""] });
    await pass();
    await reading.look();
    expect(looked).toEqual(["invoice"]);
    expect(server.now(id).text).toEqual([{ page: 1, text: "Cover letter" }, { page: 2, text: INVOICE }]);
    expect(parsePdf(server.now(id).file).words).toEqual(["", INVOICE]);
  });

  it("keeps its bytes when it is signed", async () => {
    const id = server.receive("Contract - Ann", ["invoice"], { signed: true });
    await pass();
    const { pages, attached, words } = parsePdf(server.now(id).file);
    await reading.look();
    const after = parsePdf(server.now(id).file);
    expect([after.pages, after.attached, after.words]).toEqual([pages, attached, words]);
    expect(server.now(id)).toMatchObject({ text: [{ page: 1, text: INVOICE }], meta: { title: "Contract - Ann", type: "invoice", documentDate: "2026-11-03" } });
  });
});

describe("what is left alone", () => {
  it("a paper that was changed on the phone and not sent yet", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    const { id: here } = await paper();
    await updateDocumentMeta(here, { tags: ["house"] }, p.deps);
    await p.quiet();
    await reading.look();
    expect([looked, sent]).toEqual([[], 0]);
    // Changed just when it was about to go out.
    await pass();
    await pass();
    onPage = async () => void (await updateDocumentMeta(here, { tags: ["house", "roof"] }, p.deps));
    await reading.look();
    await p.quiet();
    expect([looked, sent]).toEqual([["invoice"], 0]);
    // The same with another name.
    await pass();
    await pass();
    onPage = async () => undefined;
    server.before = { asks: `GET /v1/documents/${id}`, then: () => renameDocument(here, "Roof", "Roof", p.deps) };
    await reading.look();
    await p.quiet();
    expect(sent).toBe(0);
    await pass();
    await pass();
    await reading.look();
    await pass();
    // Nothing of it is lost, and there is still one document.
    expect(server.now(id).meta).toMatchObject({ title: "Roof", tags: ["house", "roof"], type: "invoice" });
    expect(await paper()).toMatchObject({ title: "Roof", tags: ["house", "roof"], type: "invoice" });
    expect([looked, sent, server.docs.size]).toEqual([["invoice"], 1, 1]);
  });

  it("long scans, papers that are not here, and what has been read", async () => {
    server.receive("Book - Ann", Array.from({ length: 41 }, (_, i) => `p${i}`));
    const read = server.receive("Bill - Ann", ["invoice"]);
    server.docs.get(read)!.needsReading = false;
    await pass();
    const later = server.receive("Bill - Bob", ["invoice"]);
    await reading.look();
    expect(looked).toEqual([]);
    expect(Object.keys((await waits())!.papers)).toEqual([later]);
    await pass();
    await reading.look();
    expect(kinds(later)).toEqual(["", "Text recognized"]);
  });

  it("everything of a server from before, which marks nothing", async () => {
    server.old = true;
    server.receive("Bill - Ann", ["invoice"]);
    await pass();
    await reading.look();
    expect([looked, sent, await waits()]).toEqual([[], 0, null]);
  });
});

describe("when something goes wrong", () => {
  it("a paper that can't be read is tried twice, also after a new start of the app, and not again", async () => {
    server.receive("Bill - Ann", ["invoice"]);
    await pass();
    onPage = () => Promise.reject(new Error("out of memory"));
    await reading.look();
    expect(looked).toHaveLength(2);
    reading = startReading();
    await reading.look();
    expect(looked).toHaveLength(2);
    // Another paper is no worse for it.
    onPage = async () => undefined;
    const next = server.receive("Bill - Bob", ["invoice"]);
    await pass();
    await reading.look();
    expect(kinds(next)).toEqual(["", "Text recognized"]);
  });

  it("counts a try before it begins: the app may go down with it", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    onPage = async () => expect((await waits())!.papers[id]).toMatchObject({ tries: 1 });
    await reading.look();
    expect(sent).toBe(1);
  });

  it("a server that is away is no try", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    for (let i = 0; i < 3; i++) {
      server.before = {
        asks: "/versions",
        then: () => {
          throw new TypeError("Network request failed");
        },
      };
      await reading.look();
      expect((await waits())!.papers[id]).toEqual({ pages: 1, version: 1 });
    }
    server.away = true;
    await reading.look();
    expect(sent).toBe(0);
    server.away = false;
    await reading.look();
    expect(kinds(id)).toEqual(["", "Text recognized"]);
    // The page was read once: its words were kept.
    expect([looked, sent]).toEqual([["invoice"], 1]);
  });

  it("stops when the phone is signed out, and leaves nothing behind", async () => {
    const id = server.receive("Bill - Ann", ["invoice"]);
    await pass();
    await reading.look();
    server.receive("Bill - Bob", ["invoice"]);
    await pass();
    onPage = async () => {
      signedOut = true;
      reading.stop();
      await store.clear();
    };
    await reading.look();
    expect(sent).toBe(1);
    expect(kinds(id)).toHaveLength(2);
    for (const table of ["sync_records", "sync_cursors", "sync_unread"]) expect(await p.sql.getAllAsync(`SELECT * FROM ${table}`, []), table).toEqual([]);
    const { length } = server.asked;
    await reading.look();
    expect(server.asked).toHaveLength(length);
  });

  it("rests while the app is not in front", async () => {
    const id = server.receive("Bill - Ann", ["invoice", "page2"]);
    await pass();
    front = null;
    await reading.look();
    expect(server.asked.filter((r) => r.includes("/documents/changes"))).toEqual([]);
    front = "/";
    onPage = async () => void (front = null);
    await reading.look();
    expect([looked, sent]).toEqual([["invoice"], 0]);
    front = "/";
    onPage = async () => undefined;
    await reading.look();
    expect([looked, sent]).toEqual([["invoice", "page2"], 1]);
    expect(kinds(id)).toHaveLength(2);
  });
});

describe("what waits on the server", () => {
  const ask = (last: Waiting | null) => whatWaits(server.fetch, server.login, last);
  it("is asked for once, and from then on only what changed", async () => {
    const [a, b, c] = ["A", "B", "C"].map((t) => server.receive(t, ["invoice"]));
    const first = await ask(null);
    expect(Object.keys(first!.papers)).toEqual([a, b, c]);
    server.asked.length = 0;
    server.docs.get(a!)!.gone = true;
    server.patch(a!, {});
    server.patch(b!, { needsReading: false });
    server.patch(c!, { title: "C renamed" });
    const known = { ...first!, papers: { ...first!.papers, [c!]: { pages: 1, version: 1, tries: 2 } } };
    expect((await ask(known))!.papers).toEqual({ [c!]: { pages: 1, version: 2 } });
    expect(server.asked).toEqual([`GET /v1/documents/changes?cursor=${first!.cursor}`]);
  });

  it("is asked for anew when the server doesn't know where to go on", async () => {
    const id = server.receive("A", ["invoice"]);
    const last = { cursor: "of another server", papers: { gone: { pages: 1, version: 1 }, [id]: { pages: 1, version: 1, tries: 1, readers: "" } } };
    // What was tried is still known.
    expect((await ask(last))!.papers).toEqual({ [id]: { pages: 1, version: 1, tries: 1, readers: "" } });
  });
});
