import type { Layer } from "@freedomscan/studio";
import { describe, expect, it } from "vitest";
import { DocsError, type DocState } from "../src/lib/library/pages.ts";
import { ocrOf, pdfBytes, testLibrary, type TestLibrary } from "./helpers/docs.ts";

const FORM = { pages: ["form", "terms"], text: ["Name", "Terms"], fields: { name: { page: 0, value: "" }, agreed: { page: 1, value: false }, sum: { page: 0, value: "" } } };
const signature: Layer = { id: "sig", kind: "image", role: "signature", asset: "a", cx: 500, cy: 900, w: 200, h: 80, rotation: 0 };

async function imported(l: TestLibrary, pdf = FORM as Parameters<typeof pdfBytes>[0]): Promise<string> {
  const [doc] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes(pdf), "pdf"), name: "Form.pdf" }]);
  await l.quiet();
  return doc!.id;
}
const shown = async (l: TestLibrary, s: DocState) => Promise.all(s.pages.map((p) => l.show(p.image)));

describe("the fields of a PDF", () => {
  it("are written into the file, which stays a form; its pages show and say what was filled in", async () => {
    const l = testLibrary();
    const id = await imported(l);
    for (const p of (await l.docs.state(id)).pages) await l.docs.ensurePageImage(id, p.key);
    const before = await l.docs.state(id);
    const after = await l.docs.fillForm(id, { values: { name: "Anna Miller" }, pages: [0] });
    expect(await shown(l, after)).toEqual(["drawn(form|Anna Miller)", "drawn(terms)"]);
    // Pages without an answer keep their picture and their text.
    expect(after.pages[1]).toEqual(before.pages[1]);
    expect((await l.docs.pageText(id, after.pages[0]!.key)).text).toBe("Name\nAnna Miller");
    await l.quiet();
    const pdf = await l.pdf(id);
    expect(pdf.pages).toEqual(["form|Anna Miller", "terms"]);
    expect(pdf.fields).toMatchObject({ name: { value: "Anna Miller" }, agreed: { value: false } });
    const doc = (await l.repo.getDocument(id))!;
    expect(doc.text).toContain("Anna Miller");
    expect(doc.versionNumber).toBe(2);

    // The empty form is still there.
    const back = await l.docs.undoLast(id);
    expect(back?.source).toBe(before.source);
    await l.quiet();
    expect((await l.pdf(id)).pages).toEqual(["form", "terms"]);
    expect((await l.repo.getDocument(id))!.text).not.toContain("Anna");
  });

  it("their labels are the words of the file, also for somebody who opens it right after the import", async () => {
    const l = testLibrary({ ocr: { page: async () => ocrOf("L ast name") } });
    // The library has not come to it yet.
    const own = l.engine.pdfText.bind(l.engine);
    let begin = () => {};
    let calls = 0;
    l.engine.pdfText = async (uri, pages) => {
      if (++calls === 1) await new Promise<void>((ok) => (begin = ok));
      return own(uri, pages);
    };
    const [doc] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes({ pages: ["form", "scan"], text: ["Last name", ""] }), "pdf"), name: "Form.pdf" }]);
    const [form, scan] = (await l.docs.state(doc!.id)).pages;
    expect(await l.docs.pageText(doc!.id, form!.key)).toMatchObject({ from: "pdf", text: "Last name" });
    // A page that is only a picture has to be read.
    expect((await l.docs.pageText(doc!.id, scan!.key)).text).toBe("L ast name");
    begin();
    await l.quiet();
    expect((await l.repo.getDocument(doc!.id))!.text).toContain("Last name");
  });

  it("words of the file are never read from its picture, not even when the file comes in while the app starts", async () => {
    const l = testLibrary();
    // The reader is ready at the moment the new document is put on the list of what is to be read.
    const write = l.files.write.bind(l.files);
    l.files.write = async (path, data) => {
      await write(path, data);
      if (path.endsWith("unread.json")) l.docs.setOcr({ page: async () => ocrOf("L ast name") });
    };
    const [doc] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes({ pages: ["form", "scan"], text: ["Last name", ""] }), "pdf"), name: "Form.pdf" }]);
    await l.quiet();
    const read = await Promise.all((await l.docs.state(doc!.id)).pages.map((p) => l.docs.pageText(doc!.id, p.key)));
    expect(read.map((o) => [o.from, o.text])).toEqual([["pdf", "Last name"], ["ocr", "L ast name"]]);
  });

  it("nor when the page is drawn for somebody who looks at it while the file is still being read", async () => {
    const l = testLibrary({ ocr: { page: async () => ocrOf("L ast name") } });
    const own = l.engine.pdfText.bind(l.engine);
    let begin = () => {};
    const looked = new Promise<void>((ok) => (begin = ok));
    l.engine.pdfText = async (uri, pages) => {
      const read = await own(uri, pages);
      await looked;
      return read;
    };
    const [doc] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes({ pages: ["form", "terms"], text: ["Last name", "Terms"] }), "pdf"), name: "Form.pdf" }]);
    const [form] = (await l.docs.state(doc!.id)).pages;
    await l.docs.ensurePageImage(doc!.id, form!.key);
    begin();
    await l.quiet();
    const read = await Promise.all((await l.docs.state(doc!.id)).pages.map((p) => l.docs.pageText(doc!.id, p.key)));
    expect(read.map((o) => [o.from, o.text])).toEqual([["pdf", "Last name"], ["pdf", "Terms"]]);
  });

  it("a signature stays on the page, and both together are one version", async () => {
    const l = testLibrary();
    const id = await imported(l);
    const key = (await l.docs.state(id)).pages[0]!.key;
    await l.docs.setLayers(id, key, { layers: [signature], assets: { a: l.engine.put("ink", "png") } });
    await l.quiet();
    await l.docs.beginEdit(id, { reason: "edited" });
    await l.docs.fillForm(id, { values: { name: "Anna", sum: "12" }, pages: [0] });
    const s = await l.docs.setLayers(id, key, { layers: [{ ...signature, cx: 300 } as Layer], assets: { a: l.docs.uri((await l.docs.state(id)).pages[0]!.assets.a!) } });
    await l.docs.endEdit(id);
    expect(await shown(l, s)).toEqual(["drawn(form|Anna|12)+sig", expect.any(String)]);
    await l.quiet();
    expect((await l.pdf(id)).pages[0]).toBe("form|Anna|12 with sig");
    expect((await l.repo.getDocument(id))!.versionNumber).toBe(3);
  });

  it("a scan with fields on it is read again from its new picture", async () => {
    const seen: string[] = [];
    const l: TestLibrary = testLibrary({ ocr: { page: async (uri) => (seen.push(await l.show(uri.slice(l.files.rootUri.length + 1))), ocrOf(`read ${seen.length}`)) } });
    const id = await imported(l, { ...FORM, pages: ["scan"], text: [""], fields: { name: { page: 0, value: "" } } });
    await l.docs.fillForm(id, { values: { name: "Anna" }, pages: [0] });
    await l.quiet();
    expect(seen).toEqual(["drawn(scan)", "drawn(scan|Anna)"]);
    expect((await l.repo.getDocument(id))!.text).toBe("read 2");
  });

  it("a page that was turned is drawn turned; flat answers leave no form behind", async () => {
    const l = testLibrary();
    const id = await imported(l);
    const key = (await l.docs.state(id)).pages[0]!.key;
    await l.docs.ensurePageImage(id, key);
    await l.docs.rotatePages(id, [key], 90);
    const s = await l.docs.fillForm(id, { values: { name: "Anna" }, pages: [0], flat: true });
    expect((await shown(l, s))[0]).toBe("drawn(form|Anna,90)");
    expect(s.pages[0]).toMatchObject({ width: 2400, height: 1697, ocrTurn: 90, pdfRotate: 90 });
    await l.quiet();
    const pdf = await l.pdf(id);
    expect(pdf.fields).toBeUndefined();
    expect(pdf.pages[0]).toBe("form|Anna turned 90");
  });

  it("are noticed at the import", async () => {
    const l = testLibrary();
    const { fields: _none, ...paper } = FORM;
    expect((await l.repo.getDocument(await imported(l)))!.mode).toBe("form");
    expect((await l.repo.getDocument(await imported(l, paper)))!.mode).toBeNull();
  });

  it("photos have none", async () => {
    const l = testLibrary();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1]);
    const [doc] = await l.docs.importFiles([{ uri: l.engine.put(jpeg), name: "a.jpg" }]);
    const code = await l.docs.fillForm(doc!.id, { values: { name: "Anna" }, pages: [0] }).then(() => "ok", (e: unknown) => (e instanceof DocsError ? e.code : String(e)));
    expect(code).toBe("unsupported");
  });
});
