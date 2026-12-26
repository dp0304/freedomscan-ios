/**
 * Filing in the background while the document is in use: what somebody decides about it, before the reading is done or
 * while it is looked at, stays.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocPage } from "@freedomscan/ocr";
import { moveDocument, renameDocument, updateDocumentMeta } from "../src/lib/library/documents.ts";
import type { DocChange, PageOcr } from "../src/lib/library/pages.ts";
import { bindDocs } from "../src/native/docs.ts";
import { organizer } from "../src/native/organize.ts";
import { namer, ocrOf } from "./helpers/docs.ts";
import { folder, scan } from "./helpers/histories.ts";
import { newPhone, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("../src/native/platform.ts", () => ({ deviceName: "test" }));

const INVOICE = "INVOICE\nExample Trading Ltd.\nInvoice number: 2026-0117\nInvoice date: November 3, 2026\nDue date: December 3, 2026\nSubtotal 1,150.00\nTax 100.00\nTotal due: $1,250.00";
const LIST = "Library/.freedomscan/organize.json";

const page = (lines: string[]): DocPage => ({ page: 1, width: 1000, height: 1414, rotation: 0, vertical: false, languages: [], confidence: 0.9, lines: [], blocks: lines.map((text, i) => ({ id: `p1b${i}`, type: "text", role: "paragraph", box: [100, 100 + 60 * i, 900, 140 + 60 * i], text, lines: [] })) }) as unknown as DocPage;

let p: Phone;
let id: string;
let stop = (): void => undefined;
/** Lets the organizer go on, which waits for the text of the first page. */
let go = (): void => undefined;
let asked: Promise<void>;

async function begin(): Promise<void> {
  p = await newPhone();
  id = (await scan(p, "2026-12-24 Document", ["one", "two"], await folder(p))).id;
  let reached = (): void => undefined;
  asked = new Promise((r) => (reached = r));
  const wait = new Promise<void>((r) => (go = r));
  bindDocs(Object.create(p.docs, { pageText: { value: async () => (reached(), await wait, ocrOf(INVOICE)) } }) as Phone["docs"]);
  stop = organizer.start({ library: { repo: p.repo, files: p.files } as never, deps: p.deps, locale: "en", region: "intl-us", namer, refresh: () => undefined, syncReminders: async () => undefined } as never);
}
const filed = async () => {
  go();
  await vi.waitFor(() => expect(organizer.pending(id)).toBe(false), 5000);
  return (await p.repo.getDocument(id))!;
};
const add = () => organizer.add(id, { mode: "document", title: false, folder: false, type: false });

beforeEach(begin);
afterEach(async () => {
  go();
  stop();
  await p.quiet();
  p.docs.close();
  bindDocs(null);
});

describe("filing by what was read", () => {
  it("gives a document nobody touched its kind, name, date and folder", async () => {
    await add();
    const doc = await filed();
    expect(doc).toMatchObject({ type: "invoice", documentDate: "2026-11-03" });
    expect(doc.title).not.toBe("2026-12-24 Document");
    expect(doc.folderPath).not.toBe("Inbox");
    expect(organizer.result(id)).toMatchObject({ type: "invoice", title: doc.title });
  });

  it("leaves the name the user gave it while it was read", async () => {
    await add();
    await asked;
    organizer.decided(id, { title: true });
    await renameDocument(id, "Roof repair", "Roof repair", p.deps);
    expect(await filed()).toMatchObject({ title: "Roof repair", fileName: "Roof repair.pdf", type: "invoice" });
  });

  it("leaves it in the folder it was moved to meanwhile", async () => {
    await add();
    await asked;
    await moveDocument(id, await folder(p, "ids"), p.deps);
    expect(await filed()).toMatchObject({ folderPath: "IDs", type: "invoice" });
  });

  it("leaves the date and the values that were corrected by hand", async () => {
    await add();
    await asked;
    await updateDocumentMeta(id, { documentDate: "2025-01-31", fields: [{ key: "invoiceNumber", value: "mine", confidence: 1, confirmed: true }] }, p.deps);
    const doc = await filed();
    expect(doc.documentDate).toBe("2025-01-31");
    expect(doc.meta.fields.find((f) => f.key === "invoiceNumber")).toMatchObject({ value: "mine", confirmed: true });
  });

  it("never takes a document for harmless that is sensitive", async () => {
    await updateDocumentMeta(id, { sensitivity: "sensitive" }, p.deps);
    await add();
    expect((await filed()).sensitivity).toBe("sensitive");
  });

  it("doesn't take a letter it can't read for a business card, and files it when the reader has arrived", async () => {
    // Korean, without the reader for it: a telephone number and an address are all there is.
    const left: PageOcr = { ...ocrOf("(02) 0000-1234 hello@example.com"), layout: { ...page(["(02) 0000-1234 hello@example.com"]), wants: "kore" } };
    let text = left;
    const docs = Object.create(p.docs, { pageText: { value: async () => text } }) as Phone["docs"];
    const heard: ((e: DocChange) => void)[] = [];
    docs.onChange = (_id, fn) => (heard.push(fn), () => undefined);
    stop();
    bindDocs(docs);
    stop = organizer.start({ library: { repo: p.repo, files: p.files } as never, deps: p.deps, locale: "en", region: "intl-us", namer, refresh: () => undefined, syncReminders: async () => undefined } as never);
    await p.quiet();
    const { type } = (await p.repo.getDocument(id))!;
    await add();
    heard.forEach((fn) => fn({ docId: id, kind: "text", state: null }));
    await new Promise((r) => setTimeout(r, 60));
    expect(organizer.pending(id)).toBe(true);
    expect(await p.repo.getDocument(id)).toMatchObject({ type, title: "2026-12-24 Document" });

    text = ocrOf(INVOICE);
    heard.forEach((fn) => fn({ docId: id, kind: "text", state: null }));
    expect(await filed()).toMatchObject({ type: "invoice" });
  });

  it("doesn't forget the others when their list can't be read for a moment", async () => {
    stop();
    await add();
    await vi.waitFor(async () => expect(await p.files.readText(".freedomscan/organize.json")).toContain(id));
    // The app starts again, and the list can't be read.
    const text = p.files.readText.bind(p.files);
    p.files.readText = (path) => (path.endsWith("organize.json") ? Promise.reject(new Error("EIO")) : text(path));
    stop = organizer.start({ library: { repo: p.repo, files: p.files } as never, deps: p.deps, locale: "en", region: "intl-us", namer, refresh: () => undefined, syncReminders: async () => undefined } as never);
    const other = (await scan(p, "Another", ["three"], await folder(p))).id;
    await organizer.add(other, { mode: "document", title: true, folder: true, type: true });
    p.files.readText = text;
    expect(await p.files.readText(".freedomscan/organize.json")).toContain(id);
  });
});
