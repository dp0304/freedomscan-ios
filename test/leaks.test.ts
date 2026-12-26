/** What the user blackened leaves the phone nowhere: not as words, and not as details that were read there before. */
import type { Layer } from "@freedomscan/studio";
import type { DocumentMeta } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { ensureFolder } from "../src/lib/library/folders.ts";
import { jpegInfo, sharedJpeg, turnJpeg } from "../src/lib/library/jpeg-turn.ts";
import type { PageOcr, PageState } from "../src/lib/library/pages.ts";
import { shownMeta } from "../src/lib/library/shown-meta.ts";
import { meta } from "./helpers/fixtures.ts";
import { namer, pdfBytes, testLibrary, type TestLibrary } from "./helpers/docs.ts";

/** Words as lines of an ID: each is as wide as its text, and the lines stand under one another. */
const page = (lines: string[]): PageOcr => ({
  from: "ocr",
  text: lines.join("\n"),
  words: lines.flatMap((line, y) => {
    let x = 0.05;
    return line.split(" ").map((text) => {
      const box: [number, number, number, number] = [x, 0.05 + y * 0.1, x + text.length * 0.025, 0.1 + y * 0.1];
      x = box[2] + 0.02;
      return { text, box };
    });
  }),
});
const line = (y: number): [number, number, number, number] => [0.05, 0.05 + y * 0.1, 0.9, 0.1 + y * 0.1];
/** Black over the line `y` of a page of 1000 × 1414. */
const over = (y: number, more: Partial<Extract<Layer, { kind: "shape" }>> = {}): Layer => ({ id: `black${y}`, kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 500, cy: 1414 * (0.075 + y * 0.1), w: 1000, h: 80, rotation: 0, ...more }) as Layer;

const LINES = ["REPUBLIC OF EXAMPLE", "WANG XIAOMING", "Passport No. X1234567", "Date of birth 05 MAR 1988", "Date of expiry 02 JAN 2033", "Fee 1,234.50"];
const FIELDS: DocumentMeta["fields"] = [
  { key: "name", value: "Wang, Xiao-Ming", confidence: 1, page: 1, box: line(1) },
  { key: "passportNumber", value: "X1234567", confidence: 1, page: 1, box: line(2) },
  { key: "birthDate", value: "1988-03-05", confidence: 1 },
  { key: "expiryDate", value: "2033-01-02", confidence: 1, page: 1, box: line(4) },
  { key: "fee", value: 1234.5, confidence: 1 },
];
const keys = (m: DocumentMeta | undefined) => m?.fields.map((f) => f.key);

async function passport(l: TestLibrary, more: Partial<DocumentMeta> = {}): Promise<string> {
  const res = await l.docs.create({
    meta: meta({ id: "01JLEAK0000000000000000001", title: "Passport", type: "passport", fields: FIELDS, contentHash: "a".repeat(64), ...more }),
    fileName: "Passport",
    folder: await ensureFolder(l.repo, l.files, "ids", namer, { year: 2026 }),
    pages: [l.page("a", { ocr: page(LINES) }), l.page("b", { ocr: page(["Visas"]) })],
    needsReview: false,
    mode: "passport",
  });
  await l.quiet();
  return res.record.id;
}
const blacken = async (l: TestLibrary, id: string, ...layers: Layer[]) => {
  await l.docs.setLayers(id, (await l.docs.state(id)).pages[0]!.key, { layers, assets: {} });
  await l.quiet();
};

describe("a blackened spot", () => {
  it("takes what was read there out of the file's data; the phone keeps it, and it is there again without the black", async () => {
    const l = testLibrary();
    const id = await passport(l);
    expect(keys((await l.pdf(id)).meta)).toEqual(["name", "passportNumber", "birthDate", "expiryDate", "fee"]);

    await blacken(l, id, over(2));
    const pdf = await l.pdf(id);
    expect(keys(pdf.meta)).toEqual(["name", "birthDate", "expiryDate", "fee"]);
    expect(JSON.stringify(pdf)).not.toMatch(/X1234567/);
    // A hash of the whole text would tell somebody who tries all numbers when they have the right one.
    expect(pdf.meta?.contentHash).toBeUndefined();
    expect(keys((await l.repo.getDocument(id))!.meta)).toContain("passportNumber");

    await l.docs.undoLast(id);
    await l.quiet();
    expect(keys((await l.pdf(id)).meta)).toContain("passportNumber");
  });

  it("is found by its place, by its words, and in the way dates and amounts are printed", async () => {
    const shown = async (...layers: Layer[]) => {
      const p = { key: "k", image: "a", thumb: "a", width: 1000, height: 1414, dpi: 100, photo: null, render: null, base: null, layers, assets: {}, ocr: "a.json" } satisfies PageState;
      return keys(await shownMeta(meta({ type: "passport", fields: FIELDS }), [p], async () => page(LINES)));
    };
    expect(await shown()).toHaveLength(5);
    // The words are written in another way than the value.
    expect(await shown(over(1))).toEqual(["passportNumber", "birthDate", "expiryDate", "fee"]);
    expect(await shown(over(3))).toEqual(["name", "passportNumber", "expiryDate", "fee"]);
    expect(await shown(over(5))).toEqual(["name", "passportNumber", "birthDate", "expiryDate"]);
    // Only half of the name: the value would tell the other half.
    expect(await shown(over(1, { cx: 250, w: 100 }))).toEqual(["passportNumber", "birthDate", "expiryDate", "fee"]);
    // Pixels hide as well as black does.
    expect(await shown(over(2, { shape: "mosaic" }))).not.toContain("passportNumber");
    // Something else on the page hides nothing.
    expect(await shown(over(8))).toHaveLength(5);
    expect(await shown(over(2, { shape: "rect" } as never))).toHaveLength(5);
  });

  it("takes the reminder and the date of the document with it", async () => {
    const l = testLibrary({ now: () => new Date("2026-03-14T10:00:00Z") });
    const id = await passport(l, { documentDate: "1988-03-05" });
    expect((await l.pdf(id)).meta?.reminders.map((r) => r.fieldKey)).toContain("expiryDate");
    await blacken(l, id, over(4), over(3));
    const text = JSON.stringify(await l.pdf(id));
    expect(text).not.toMatch(/2033|1988/);
    // It still rings here.
    expect((await l.repo.listReminders({ enabledOnly: true })).length).toBeGreaterThan(0);
  });

  it("leaves what can be read somewhere else on the pages", async () => {
    const l = testLibrary();
    const res = await l.docs.create({
      meta: meta({ id: "01JLEAK0000000000000000002", title: "Lease", type: "lease", fields: [{ key: "landlord", value: "Erika Beispiel", confidence: 1, page: 1, box: line(0) }] }),
      fileName: "Lease",
      folder: await ensureFolder(l.repo, l.files, "inbox", namer, { year: 2026 }),
      pages: [l.page("a", { ocr: page(["Erika Beispiel", "Flat 4"]) }), l.page("b", { ocr: page(["signed Erika Beispiel"]) })],
      needsReview: false,
      mode: "document",
    });
    await l.quiet();
    await blacken(l, res.record.id, over(0));
    expect(keys((await l.pdf(res.record.id)).meta)).toEqual(["landlord"]);
  });

  it("keeps details of a page nobody has read out of the file until it is read", async () => {
    const p = { key: "k", image: "a", thumb: "a", width: 1000, height: 1414, dpi: 100, photo: null, render: null, base: null, layers: [over(2)], assets: {}, ocr: null } satisfies PageState;
    const fields: DocumentMeta["fields"] = [{ key: "passportNumber", value: "X1234567", confidence: 1, page: 1 }, { key: "name", value: "Wang", confidence: 1, page: 1, box: line(1) }];
    expect(keys(await shownMeta(meta({ type: "passport", fields, documentDate: "2026-03-14" }), [p], async () => null))).toEqual(["name"]);
  });

  it("stays on the place of a value when the page is turned afterwards, or before", async () => {
    const l = testLibrary();
    const id = await passport(l);
    const key = (await l.docs.state(id)).pages[0]!.key;
    await l.docs.rotatePages(id, [key], 90);
    await l.quiet();
    // The line stands upright at the right now.
    const [x0, , x1] = [1 - 0.3, 0, 1 - 0.25];
    expect((await l.repo.getDocument(id))!.meta.fields[1]!.box!.map((v) => Math.round(v * 100) / 100)).toEqual([x0, 0.05, x1, 0.9]);
    await l.docs.setLayers(id, key, { layers: [{ id: "b", kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 725, cy: 354, w: 60, h: 700, rotation: 0 }], assets: {} });
    await l.quiet();
    expect(keys((await l.pdf(id)).meta)).toEqual(["name", "birthDate", "expiryDate", "fee"]);
    await l.docs.rotatePages(id, [key], 270);
    await l.quiet();
    expect(keys((await l.pdf(id)).meta)).toEqual(["name", "birthDate", "expiryDate", "fee"]);
  });

  it("is not in the search index, also while the words of other pages are still missing", async () => {
    const l = testLibrary();
    const res = await l.docs.create({
      meta: meta({ id: "01JLEAK0000000000000000003", title: "Two", type: "other", fields: [] }),
      fileName: "Two",
      folder: await ensureFolder(l.repo, l.files, "inbox", namer, { year: 2026 }),
      // The second page has not been read.
      pages: [l.page("a", { ocr: page(LINES), layers: [over(2)] }), l.page("b")],
      needsReview: false,
      mode: "document",
    });
    expect(res.record.text).toContain("XIAOMING");
    expect(res.record.text).not.toContain("X1234567");
    await l.quiet();
    await blacken(l, res.record.id, over(1));
    expect((await l.repo.getDocument(res.record.id))!.text).not.toContain("XIAOMING");
  });
});

/** An e-invoice says everything a second time in a file attached to it. */
describe("what a PDF carries beside its pages", () => {
  const BILL = { pages: ["bill", "terms", "thanks"], text: ["IBAN DE12", "terms", "thanks"], attached: ["invoice.xml with IBAN DE12"] };
  const importBill = async (l: TestLibrary) => {
    const [doc] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes(BILL), "pdf"), name: "Bill.pdf" }]);
    await l.quiet();
    return doc!.id;
  };
  const attached = async (l: TestLibrary, id: string) => (await l.pdf(id)).attached;

  it("stays while the pages are only looked at, signed or arranged", async () => {
    const l = testLibrary();
    const id = await importBill(l);
    const keysOf = async () => (await l.docs.state(id)).pages.map((p) => p.key);
    expect(await attached(l, id)).toEqual(BILL.attached);
    await l.docs.orderPages(id, [(await keysOf())[2]!]);
    await l.docs.setLayers(id, (await keysOf())[0]!, { layers: [{ id: "sign", kind: "text" } as never], assets: {} });
    await l.quiet();
    expect(await attached(l, id)).toEqual(BILL.attached);
    // A copy of the whole document is the whole document.
    const copy = await l.docs.duplicate(id);
    await l.quiet();
    expect(await attached(l, copy.id)).toEqual(BILL.attached);
  });

  it("goes as soon as something is blackened, and is back without the black", async () => {
    const l = testLibrary();
    const id = await importBill(l);
    await blacken(l, id, over(0));
    expect(await attached(l, id)).toBeUndefined();
    expect(JSON.stringify(await l.pdf(id))).not.toContain("DE12");
    await l.docs.undoLast(id);
    await l.quiet();
    expect(await attached(l, id)).toEqual(BILL.attached);
  });

  it("doesn't follow single pages into another document, also when nothing else is left there", async () => {
    const l = testLibrary();
    const id = await importBill(l);
    const pages = (await l.docs.state(id)).pages.map((p) => p.key);
    const folder = await ensureFolder(l.repo, l.files, "inbox", namer, { year: 2026 });
    const parts = await l.docs.split(id, [[pages[0]!], [pages[1]!, pages[2]!]]);
    const one = await l.docs.copyPages(id, [pages[1]!], { newTitle: "Terms", folder });
    const other = await l.docs.create({ meta: meta({ id: "01JLEAK0000000000000000009" }), fileName: "Photo", folder, pages: [l.page("photo")], needsReview: false, mode: null });
    await l.docs.copyPages(id, [pages[2]!], { docId: other.record.id, at: 1 });
    await l.quiet();
    for (const d of [...parts, one, other.record]) expect([d.title, await attached(l, d.id)]).toEqual([d.title, undefined]);
    // Its photo goes: what is left is a page of the bill, still without the rest of it.
    await l.docs.removePages(other.record.id, [(await l.docs.state(other.record.id)).pages[0]!.key]);
    await l.quiet();
    expect(await l.pdf(other.record.id)).toMatchObject({ pages: ["thanks"] });
    expect(await attached(l, other.record.id)).toBeUndefined();
    // And a copy of a part is no more than the part.
    const again = await l.docs.duplicate(one.id);
    await l.quiet();
    expect(await attached(l, again.id)).toBeUndefined();
    expect(await attached(l, id)).toEqual(BILL.attached);
  });
});

describe("a page that leaves as a picture", () => {
  const seg = (marker: number, body: string | number[]) => {
    const b = typeof body === "string" ? Array.from(body, (c) => c.charCodeAt(0)) : body;
    return [0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 255, ...b];
  };
  const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
  const latin = (b: Uint8Array) => String.fromCharCode(...b);
  const PICTURE = [...seg(0xdb, new Array(65).fill(1)), ...seg(0xc0, [8, 0, 40, 0, 30, 1, 1, 0x11, 0]), ...seg(0xc4, new Array(20).fill(0)), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 0xff, 0, 3, 0xff, 0xd9];
  const JFIF = seg(0xe0, [...text("JFIF"), 0, 1, 1, 1, 0, 72, 0, 72, 0, 0]);
  /** As a phone writes it: turned, with the place, the owner and a short film behind it. */
  const photo = (turn: number) =>
    new Uint8Array([0xff, 0xd8, ...JFIF, ...seg(0xe1, [...text("Exif"), 0, 0, ...text("MM"), 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0, ...text("GPS 25.0330 N OWNER")]), ...seg(0xe1, "http://ns.adobe.com/xap/1.0/ XMP-PLACE"), ...PICTURE, ...text("MOTION-FILM")]);

  it("says nothing about where and by whom it was taken, and still stands upright", () => {
    for (const turn of [1, 6, 3]) {
      const out = sharedJpeg(photo(turn));
      expect(latin(out)).not.toMatch(/GPS|OWNER|XMP|MOTION/);
      expect(jpegInfo(out)).toEqual({ width: 30, height: 40, orientation: turn, components: 1 });
      expect(latin(out).endsWith(latin(new Uint8Array(PICTURE)))).toBe(true);
      // Doing it twice changes nothing more.
      expect(sharedJpeg(out)).toEqual(out);
    }
  });

  it("goes as it is when there is nothing to take out: also one that was turned here", () => {
    const plain = new Uint8Array([0xff, 0xd8, ...JFIF, ...PICTURE]);
    expect(sharedJpeg(plain)).toEqual(plain);
    const turned = turnJpeg(plain, 90)!;
    expect(jpegInfo(sharedJpeg(turned))).toMatchObject({ orientation: 6 });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(sharedJpeg(png)).toBe(png);
  });
});

describe("a PDF with a password", () => {
  it("leaves no open copy outside of the library when it was imported", async () => {
    const l = testLibrary();
    const locked = l.engine.put(pdfBytes({ pages: ["salary"], password: "right" }), "pdf");
    const photo = l.engine.put("\xff\xd8photo");
    const before = l.files.outside.size;
    const tried: string[] = [];
    const [doc] = await l.docs.importFiles([{ uri: locked, name: "Salary.pdf" }], { password: async (_f, retry) => (tried.push(retry ? "again" : "first"), retry ? "right" : "wrong") });
    await l.docs.importFiles([{ uri: photo, name: "photo.jpg" }]);
    await l.docs.importFiles([{ uri: l.engine.put(pdfBytes({ pages: ["x"], password: "p" }), "pdf"), name: "Never.pdf" }], { password: async () => null }).catch(() => undefined);
    await l.quiet();
    expect(tried).toEqual(["first", "again"]);
    expect((await l.pdf(doc!.id)).pages).toEqual(["salary"]);
    // What was picked is the picker's; everything the engine made on the way is gone.
    expect(l.files.outside.size).toBe(before + 1);
  });
});
