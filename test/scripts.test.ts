/** Pages in scripts the app can't read by itself: they are read again when the reader has arrived. */
import type { DocPage } from "@freedomscan/ocr";
import type { Layer } from "@freedomscan/studio";
import { describe, expect, it, vi } from "vitest";
import { ensureFolder } from "../src/lib/library/folders.ts";
import { joinWords } from "../src/lib/library/page-geometry.ts";
import type { OcrApi, OcrRequest, PageOcr } from "../src/lib/library/pages.ts";
import { readWorkbook } from "../src/lib/office/read-xlsx.ts";
import { corrected, showText } from "../src/lib/read/page-text.ts";
import { bindDocs } from "../src/native/docs.ts";
import { pageMark, readPage } from "../src/native/office.ts";
import { meta } from "./helpers/fixtures.ts";
import { namer, testLibrary, type TestLibrary } from "./helpers/docs.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("../src/native/platform.ts", () => ({ deviceName: "test" }));

let serial = 0;
async function newDoc(l: TestLibrary, names: string[]): Promise<string> {
  const id = `01JSCR${String(++serial).padStart(20, "0")}`;
  await l.docs.create({ meta: meta({ id, title: "Doc", type: "contract", fields: [] }), fileName: "Doc", folder: await ensureFolder(l.repo, l.files, "inbox", namer, { year: 2026 }), pages: names.map((n) => l.page(n)), needsReview: false, mode: "document" });
  return id;
}

const line = (text: string, y: number) => ({ text, quad: [{ x: 100, y }, { x: 900, y }, { x: 900, y: y + 40 }, { x: 100, y: y + 40 }], bounds: [100, y, 900, y + 40], confidence: 0.97, vertical: false, spans: Array.from(text).flatMap((_, i, a) => [i / a.length, (i + 1) / a.length]), scores: Array.from(text).map(() => 0.97) });
const layoutOf = (texts: string[], wants?: string): DocPage =>
  ({
    page: 1, width: 1000, height: 1414, rotation: 0, vertical: false, languages: [], confidence: 0.97, lines: texts.map((t, i) => line(t, 100 + i * 80)), ...(wants ? { wants } : {}),
    blocks: texts.map((t, i) => ({ id: `p1b${i + 1}`, type: "text", role: "paragraph", box: [100, 100 + i * 80, 900, 140 + i * 80], confidence: 0.97, place: { band: 0, column: 0, columns: 1 }, text: t, lines: [i], align: "left", style: { size: 30, bold: false, family: "sans" }, lineHeight: 40, indent: { left: 0, right: 0, first: 0 } })),
  }) as unknown as DocPage;
const read = (texts: string[], wants?: string): PageOcr => ({ from: "ocr", text: texts.join("\n"), words: texts.map((t, i) => ({ text: t, box: [0.1, 0.1 + i * 0.4, 0.9, 0.2 + i * 0.4] })), layout: layoutOf(texts, wants) });

/** Reads Korean pictures ("ko…") only once the reader for it is there. */
function phone() {
  const here = new Set<string>();
  const asked: OcrRequest[] = [];
  const ocr: OcrApi = {
    async page(uri, req) {
      asked.push(req);
      const name = decodeURIComponent(uri);
      if (!/ko\d/.test(texts.get(uri) ?? name)) return read(["Hello"]);
      return here.has("kore") || req.script === "kore" ? read(["안녕하세요", "02-123"]) : read(["02-123"], "kore");
    },
  };
  const texts = new Map<string, string>();
  const l = testLibrary({ ocr });
  // The pretend pictures are texts: what stands in the file says which page it is.
  const page = ocr.page.bind(ocr);
  l.docs.setOcr({ page: async (uri, req) => (texts.set(uri, await l.show(uri.slice(l.files.rootUri.length).replace(/^\//, "")).catch(() => uri)), page(uri, req)) });
  return { l, here, asked };
}

describe("a page in a script nobody here can read", () => {
  it("keeps what could be read, and is read again when the reader arrives", async () => {
    const { l, here, asked } = phone();
    const ko = await newDoc(l, ["ko1", "en1"]);
    const en = await newDoc(l, ["en2"]);
    await l.quiet();
    const [first, second] = (await l.docs.state(ko)).pages.map((p) => p.key);
    expect((await l.docs.pageText(ko, first!)).layout?.wants).toBe("kore");
    expect(await l.docs.unknownScripts()).toEqual({ kore: 1 });
    expect((await l.repo.getDocument(ko))!.text).toBe("02-123\n\nHello");

    here.add("kore");
    const before = asked.length;
    await l.docs.readFor("kore");
    await l.quiet();
    // Only the page that asked for it.
    expect(asked.length).toBe(before + 1);
    expect((await l.docs.pageText(ko, first!)).text).toBe("안녕하세요\n02-123");
    expect((await l.docs.pageText(ko, second!)).text).toBe("Hello");
    expect((await l.docs.pageText(en, (await l.docs.state(en)).pages[0]!.key)).text).toBe("Hello");
    // The index and the PDF have the words, too.
    expect((await l.repo.getDocument(ko))!.text).toContain("안녕하세요");
    expect((await l.pdf(ko)).words?.join(" ")).toContain("안녕하세요");
    expect(await l.docs.unknownScripts()).toEqual({});
  });

  it("is not forgotten when the app was closed in between", async () => {
    const { l } = phone();
    const id = await newDoc(l, ["ko1"]);
    await l.quiet();
    const again = l.restart();
    expect(await again.docs.unknownScripts()).toEqual({ kore: 1 });
    const seen: string[] = [];
    again.docs.setOcr({ page: async (uri) => (seen.push(uri), read(["안녕하세요"])) });
    await again.docs.readFor("kore");
    await again.quiet();
    expect(seen).toHaveLength(1);
    expect((await again.docs.pageText(id, (await again.docs.state(id)).pages[0]!.key)).text).toBe("안녕하세요");
  });

  it("tells the converter which reading a preview was made from", async () => {
    const { l, here } = phone();
    const id = await newDoc(l, ["ko1"]);
    await l.quiet();
    bindDocs(l.docs);
    const state = async () => (await l.docs.state(id)).pages[0]!;
    const { key } = await state();
    const old = await readPage(id, key);
    expect(old).toMatchObject({ mark: pageMark(await state()), wants: "kore" });

    // The reader arrives while the preview is open: what was drawn from the old reading must not pass for the new one.
    here.add("kore");
    await l.docs.readFor("kore", id);
    await l.quiet();
    expect(old.mark).not.toBe(pageMark(await state()));
    const fresh = await readPage(id, key);
    expect(fresh.mark).toBe(pageMark(await state()));
    expect(fresh.wants).toBeUndefined();
    bindDocs(null);
  });

  it("is left alone once somebody corrected its text", async () => {
    const { l, asked } = phone();
    const id = await newDoc(l, ["ko1"]);
    await l.quiet();
    const key = (await l.docs.state(id)).pages[0]!.key;
    const ocr = await l.docs.pageText(id, key);
    const shown = showText(ocr, "flow")!;
    await l.docs.setPageText(id, key, corrected(ocr, shown, "02-1234"));
    const before = asked.length;
    await l.docs.readFor("kore");
    await l.quiet();
    expect(asked.length).toBe(before);
    expect((await l.docs.pageText(id, key)).text).toBe("02-1234");
  });
});

describe("reading a page again", () => {
  const redaction: Layer = { id: "black", kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 500, cy: 200, w: 1000, h: 200, rotation: 0 };

  it("does not double words after something was blackened", async () => {
    const words = [{ text: "secret", box: [0.1, 0.1, 0.5, 0.2] as [number, number, number, number] }, { text: "open", box: [0.1, 0.8, 0.5, 0.9] as [number, number, number, number] }];
    const l = testLibrary({ ocr: { page: async () => ({ from: "ocr", text: "secret\nopen", words }) } });
    const id = await newDoc(l, ["a"]);
    await l.quiet();
    const key = (await l.docs.state(id)).pages[0]!.key;
    await l.docs.setLayers(id, key, { layers: [redaction], assets: {} });
    await l.docs.readPageAgain(id, key);
    expect((await l.docs.pageText(id, key)).words.map((w) => w.text)).toEqual(["open"]);
    await l.docs.setLayers(id, key, { layers: [], assets: {} });
    expect((await l.docs.pageText(id, key)).words.map((w) => w.text)).toEqual(["secret", "open"]);
  });

  it("passes on the script somebody chose, and can be taken back", async () => {
    const { l, asked } = phone();
    const id = await newDoc(l, ["ko1"]);
    await l.quiet();
    const key = (await l.docs.state(id)).pages[0]!.key;
    await l.docs.readPageAgain(id, key, { script: "kore" });
    expect(asked.at(-1)).toMatchObject({ script: "kore", urgent: true });
    expect((await l.docs.pageText(id, key)).text).toBe("안녕하세요\n02-123");
    await l.docs.undoLast(id);
    expect((await l.docs.pageText(id, key)).text).toBe("02-123");
  });
});

describe("words put together again", () => {
  it("keeps Korean words apart and Chinese characters together", () => {
    const row = (...texts: string[]) => texts.map((text, i) => ({ text, box: [i * 0.2, 0.1, i * 0.2 + 0.18, 0.14] as [number, number, number, number] }));
    expect(joinWords(row("새해", "복", "많이", "받으세요"))).toBe("새해 복 많이 받으세요");
    expect(joinWords(row("範", "例", "公司", "Ltd."))).toBe("範例公司 Ltd.");
  });
});

describe("the preview of an Excel sheet", () => {
  it("knows an Arabic one, which opens from the right", () => {
    const bytes = (xml: string) => new TextEncoder().encode(xml);
    const sheet = (view: string) => bytes(`<worksheet><sheetViews><sheetView${view} workbookViewId="0"/></sheetViews><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>الوقت</t></is></c></row></sheetData></worksheet>`);
    const files = { "xl/workbook.xml": bytes('<sheet name="1" sheetId="1"/><sheet name="2" sheetId="2"/>'), "xl/worksheets/sheet1.xml": sheet(' rightToLeft="1"'), "xl/worksheets/sheet2.xml": sheet("") };
    expect(readWorkbook(files, { rows: 9, columns: 9 }).map((s) => [s.fromRight, s.rows[0]![0]!.text])).toEqual([[true, "الوقت"], [undefined, "الوقت"]]);
  });
});
