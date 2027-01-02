import type { Layer } from "@freedomscan/studio";
import { describe, expect, it } from "vitest";
import { deleteForever } from "../src/lib/library/documents.ts";
import { ensureFolder } from "../src/lib/library/folders.ts";
import { DocsError, pagePictureUri, pagesDir, statePath, type DocState, type NewPage, type PageRender } from "../src/lib/library/pages.ts";
import { filesOf, KEEP_VERSIONS } from "../src/lib/library/page-store.ts";
import type { FolderRecord } from "../src/lib/library/types.ts";
import { DEFAULT_SESSION_OPTIONS } from "../src/lib/session.ts";
import { meta, record } from "./helpers/fixtures.ts";
import { namer, ocrOf, pdfBytes, testLibrary, type TestLibrary } from "./helpers/docs.ts";

const inbox = (l: TestLibrary): Promise<FolderRecord> => ensureFolder(l.repo, l.files, "inbox", namer, { year: 2026 });
let serial = 0;

async function newDoc(l: TestLibrary, names: string[], over: { title?: string; folder?: FolderRecord } = {}): Promise<string> {
  const id = `01JDOC${String(++serial).padStart(20, "0")}`;
  const title = over.title ?? "Doc";
  const res = await l.docs.create({
    meta: meta({ id, title, type: "contract", fields: [] }),
    fileName: title,
    folder: over.folder ?? (await inbox(l)),
    pages: names.map((n) => l.page(n)),
    needsReview: false,
    mode: "document",
  });
  return res.record.id;
}

const shown = async (l: TestLibrary, s: DocState) => Promise.all(s.pages.map((p) => l.show(p.image)));
const keysOf = async (l: TestLibrary, id: string) => (await l.docs.state(id)).pages.map((p) => p.key);
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e instanceof DocsError ? e.code : String(e)));

const signature: Layer = { id: "sig", kind: "image", role: "signature", asset: "a", cx: 500, cy: 900, w: 200, h: 80, rotation: 0 };
/** Covers the upper half, where `ocrOf` puts its word. */
const redaction: Layer = { id: "black", kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 500, cy: 350, w: 1000, h: 700, rotation: 0 };

/** How the camera's pages are made. */
const madeFrom: PageRender = {
  mode: "document",
  options: DEFAULT_SESSION_OPTIONS,
  quad: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }],
  aspect: 0.75,
  captureId: "c1",
  part: null,
  filter: "auto",
  rotation: 0,
  autoFix: true,
  fixes: [],
  adjust: { brightness: 0, contrast: 0, sharpness: 0 },
  strokes: [],
  customsKind: "auto",
  found: null,
  variant: "main",
};

describe("the picture for a paper that stands large", () => {
  it("is the first page as it is now, and nothing where there is none", async () => {
    const l = await testLibrary();
    const id = await newDoc(l, ["a", "b"]);
    const now = async () => (await l.repo.getDocument(id))!;
    const first = async () => (await l.docs.state(id)).pages[0]!;
    expect(await pagePictureUri(l.files, await now())).toBe(l.files.uri((await first()).image));
    // Turned: another file, the old one is not shown again.
    const before = (await first()).image;
    await l.docs.rotatePages(id, [(await first()).key], 90);
    expect((await first()).image).not.toBe(before);
    expect(await pagePictureUri(l.files, await now())).toBe(l.files.uri((await first()).image));
    // Another device was ahead, the pages here are still the old ones.
    expect(await pagePictureUri(l.files, { ...(await now()), versionNumber: 99 })).toBeNull();
    await l.files.write(statePath(id), "{");
    expect(await pagePictureUri(l.files, await now())).toBeNull();
    expect(await pagePictureUri(l.files, { id: "gone", versionNumber: 1 })).toBeNull();
  });
});

describe("a new document", () => {
  it("is there at once, its PDF follows", async () => {
    const l = testLibrary({ quietMs: 200 });
    const folder = await inbox(l);
    const res = await l.docs.create({
      meta: meta({ title: "Passport", type: "passport", fields: [{ key: "expiryDate", value: "2099-09-02", confidence: 1 }] }),
      fileName: "Passport",
      folder,
      pages: [l.page("a", { ocr: ocrOf("HELLO") }), l.page("b")],
      needsReview: false,
      mode: "passport",
    });
    expect(res.pdfPath).toBe("Inbox/Passport.pdf");
    expect(res.record).toMatchObject({ pages: 2, versionNumber: 1, fileStatus: "pending_pdf", text: "HELLO" });
    expect(res.reminders[0]?.kind).toBe("passport_expiry");
    expect(await l.repo.getDocument(res.record.id)).not.toBeNull();
    expect(await l.files.exists("Inbox/Passport.pdf")).toBe(false);
    expect(await l.show(`.freedomscan/thumbnails/${res.record.id}/thumb.jpg`)).toBe("small(a)");

    const file = await l.docs.ensurePdf(res.record.id);
    expect(file).toMatchObject({ name: "Passport.pdf" });
    const pdf = await l.pdf(res.record.id);
    expect(pdf.pages).toEqual(["a", "b"]);
    expect(pdf.words).toEqual(["HELLO", ""]);
    expect(pdf.meta?.id).toBe(res.record.id);
    expect(await l.repo.getDocument(res.record.id)).toMatchObject({ fileStatus: "ready", sizeBytes: file.bytes, text: "HELLO" });

    // The same name again never overwrites a file, not even one that is still to come.
    const [x, y] = await Promise.all([newDoc(l, ["x"], { title: "Passport" }), newDoc(l, ["y"], { title: "Passport" })]);
    const names = [(await l.repo.getDocument(x))!.fileName, (await l.repo.getDocument(y))!.fileName, "Passport.pdf"];
    expect(new Set(names).size).toBe(3);
  });

  it("imports PDFs, pictures and text; a locked PDF asks until the password is right", async () => {
    const l = testLibrary();
    const file = (name: string, content: string | Uint8Array) => ({ uri: l.engine.put(content, name.split(".").pop()), name });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, ...new TextEncoder().encode("photo")]);
    const asked: boolean[] = [];
    const errors: string[] = [];
    const docs = await l.docs.importFiles(
      [
        file("Report.pdf", pdfBytes({ pages: ["r1", "r2"], text: ["first page", ""] })),
        file("Locked.pdf", pdfBytes({ pages: ["secret"], password: "1234" })),
        file("photo.jpg", jpeg),
        file("notes.txt", "one\ftwo"),
        file("music.mp3", "ID3"),
        file("Cut.pdf", "%PDF-"),
      ],
      { password: async (_f, retry) => (asked.push(retry), retry ? "1234" : "0000"), onError: (f, e) => errors.push(`${f.name}: ${e.code}`) },
    );
    expect(docs.map((d) => [d.title, d.pages])).toEqual([["Report", 2], ["Locked", 1], ["photo", 1], ["notes", 2]]);
    expect(asked).toEqual([false, true]);
    expect(errors).toEqual(["music.mp3: unsupported", "Cut.pdf: failed"]);
    await l.quiet();
    expect(await l.pdf(docs[0]!.id)).toMatchObject({ pages: ["r1", "r2"], words: ["", ""] });
    expect((await l.repo.getDocument(docs[0]!.id))!.text).toBe("first page");
    expect((await l.pdf(docs[1]!.id)).pages).toEqual(["secret"]);
    expect((await l.repo.getDocument(docs[3]!.id))!.text).toBe("one\n\ntwo");
    expect((await l.repo.getDocument(docs[0]!.id))!.meta.source).toMatchObject({ kind: "import" });
    expect(await l.files.list(".freedomscan/tmp")).toEqual([]);
    expect(l.engine.count("compose")).toBe(4);

    // Shared before its text was read: the index gets the text, the file is not built again for it.
    let go!: () => void;
    l.engine.gate = new Promise((r) => (go = r));
    const [now] = await l.docs.importFiles([file("Now.pdf", pdfBytes({ pages: ["n"], text: ["read later"] }))]);
    const shared = l.docs.ensurePdf(now!.id);
    while (!(await l.repo.getDocument(now!.id))!.text) await new Promise((r) => setTimeout(r, 2));
    go();
    await shared;
    await l.quiet();
    expect((await l.repo.getDocument(now!.id))!).toMatchObject({ text: "read later", fileStatus: "ready" });
    expect(l.engine.count("compose")).toBe(5);

    // Several files as one document: the PDF's pages stay PDF pages.
    const [one] = await l.docs.importFiles([file("a.jpg", jpeg), file("b.pdf", pdfBytes({ pages: ["b1", "b2"] }))], { asOne: true, title: "Both" });
    await l.quiet();
    expect((await l.pdf(one!.id)).pages.slice(1)).toEqual(["b1", "b2"]);
    expect((await l.docs.state(one!.id)).backing).toBe("pdf");
  });
});

describe("edits", () => {
  it("several in a row are one version and one build", async () => {
    const l = testLibrary({ quietMs: 60 });
    const id = await newDoc(l, ["a", "b", "c", "d"]);
    await l.quiet();
    expect(l.engine.count("compose")).toBe(1);
    const [a, b, c, d] = await keysOf(l, id);
    await l.docs.orderPages(id, [d!, a!]);
    await l.docs.removePages(id, [b!]);
    await l.docs.rotatePages(id, [c!], 90);
    const s = await l.docs.insertPages(id, 1, [l.page("new")]);
    expect(await shown(l, s)).toEqual(["d", "new", "a", "turn(c,90)"]);
    expect(s.pages[3]).toMatchObject({ key: c, width: 1414, height: 1000 });
    expect(await l.repo.getDocument(id)).toMatchObject({ pages: 4, versionNumber: 2, fileStatus: "pending_pdf" });
    expect((await l.pdf(id)).pages).toEqual(["a", "b", "c", "d"]);
    await l.quiet();
    expect(l.engine.count("compose")).toBe(2);
    expect((await l.pdf(id)).pages).toEqual(["d", "new", "a", "turn(c,90)"]);
    expect((await l.docs.versions(id)).map((v) => [v.number, v.pages, v.current])).toEqual([[2, 4, true], [1, 4, false]]);
    expect(await l.show(`.freedomscan/thumbnails/${id}/thumb.jpg`)).toBe("small(d)");
    expect(await code(l.docs.removePages(id, await keysOf(l, id)))).toBe("last_page");
  });

  it("can be taken back one by one, and older versions come back as new ones", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a", "b"]);
    await l.quiet();
    const [a] = await keysOf(l, id);
    await l.docs.removePages(id, [a!]);
    await l.docs.insertPages(id, 0, [l.page("x")]);
    expect(await shown(l, (await l.docs.undoLast(id))!)).toEqual(["b"]);
    expect(await shown(l, (await l.docs.undoLast(id))!)).toEqual(["a", "b"]);
    expect(await l.docs.canUndo(id)).toBe(false);
    expect(await l.docs.undoLast(id)).toBeNull();

    await l.docs.removePages(id, [a!]);
    await l.quiet();
    const back = await l.docs.restoreVersion(id, 1);
    expect(await shown(l, back)).toEqual(["a", "b"]);
    await l.quiet();
    expect((await l.pdf(id)).pages).toEqual(["a", "b"]);
    expect((await l.repo.getDocument(id))!.meta.version.reason).toBe("restore:1");
    expect(await shown(l, (await l.docs.versionState(id, 1))!)).toEqual(["a", "b"]);
  });

  it("while the PDF is built make that build worthless; the old file stays until the new one is right", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a", "b"]);
    await l.quiet();
    let go!: () => void;
    l.engine.gate = new Promise((r) => (go = r));
    const [a] = await keysOf(l, id);
    await l.docs.rotatePages(id, [a!], 180);
    while (l.docs.status(id).pdf !== "building") await new Promise((r) => setTimeout(r, 2));
    await l.docs.insertPages(id, 2, [l.page("late")]);
    expect((await l.pdf(id)).pages).toEqual(["a", "b"]);
    const ready = l.docs.ensurePdf(id);
    l.engine.gate = null;
    go();
    await ready;
    expect((await l.pdf(id)).pages).toEqual(["turn(a,180)", "b", "late"]);
    expect(l.docs.status(id).pdf).toBe("ready");
  });

  it("between beginEdit and endEdit wait with the build and carry the note", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a", "b"]);
    await l.docs.beginEdit(id, { label: "blank", reason: "all" });
    for (const k of await keysOf(l, id)) await l.docs.replaceImage(id, k, { uri: l.engine.put(`clean-${k.length}`), width: 1000, height: 1414 });
    await l.quiet();
    expect((await l.repo.getDocument(id))!.fileStatus).toBe("pending_pdf");
    await l.docs.endEdit(id);
    await l.quiet();
    const [now, first] = await l.docs.versions(id);
    expect(now).toMatchObject({ number: 2, label: "blank", reason: "all", current: true });
    expect(first).toMatchObject({ number: 1 });
    expect(await shown(l, (await l.docs.versionState(id, 1))!)).toEqual(["a", "b"]);
  });

  it("between beginEdit and endEdit are taken back together, and the edit before them is not", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a", "b", "c"]);
    const keys = await keysOf(l, id);
    const paint = (i: number, name: string) => l.docs.replaceImage(id, keys[i]!, { uri: l.engine.put(name), width: 1000, height: 1414 });
    await paint(2, "C");
    await l.docs.beginEdit(id, { reason: "words" });
    await paint(0, "A");
    await paint(1, "B");
    await l.docs.endEdit(id);
    expect(await shown(l, (await l.docs.undoLast(id))!)).toEqual(["a", "b", "C"]);
    // Taken back while the edit goes on: what follows is a step of its own.
    await l.docs.beginEdit(id);
    await paint(0, "A2");
    expect(await shown(l, (await l.docs.undoLast(id))!)).toEqual(["a", "b", "C"]);
    await paint(1, "B2");
    await l.docs.endEdit(id);
    expect(await shown(l, (await l.docs.undoLast(id))!)).toEqual(["a", "b", "C"]);
    expect(await shown(l, (await l.docs.undoLast(id))!)).toEqual(["a", "b", "c"]);
    expect(await l.docs.undoLast(id)).toBeNull();
  });

  it("of all pages at once are a named version; listeners hear of the pages, then of the file", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["paper 1", "paper 2"]);
    const heard: string[] = [];
    const stop = l.docs.onChange(id, (e) => heard.push(e.kind));
    await l.docs.replacePages(id, [l.page("blank 1"), l.page("blank 2")], { label: "blank" });
    await l.docs.settle();
    expect((await l.pdf(id)).pages).toEqual(["blank 1", "blank 2"]);
    expect((await l.repo.getDocument(id))!.fileStatus).toBe("ready");
    expect((await l.docs.versions(id)).map((v) => [v.number, v.label])).toEqual([[2, "blank"], [1, undefined]]);
    expect(await shown(l, (await l.docs.versionState(id, 1))!)).toEqual(["paper 1", "paper 2"]);
    await l.quiet();
    expect([heard.indexOf("pages") >= 0, heard.lastIndexOf("file") > heard.lastIndexOf("pages")]).toEqual([true, true]);
    stop();
    const before = heard.length;
    await l.docs.removePages(id, [(await keysOf(l, id))[0]!]);
    expect(heard).toHaveLength(before);
  });

  it("keep every file a kept version, an undo step or the page itself needs, and no other", async () => {
    const l = testLibrary({ quietMs: 0 });
    const id = await newDoc(l, ["a", "b"]);
    await l.quiet();
    const [, b] = await keysOf(l, id);
    for (let i = 0; i < KEEP_VERSIONS + 6; i++) {
      await l.docs.replaceImage(id, b!, { uri: l.engine.put(`b${i}`), width: 1000, height: 1414 });
      await l.docs.ensurePdf(id);
    }
    await l.quiet();
    const versions = (await l.docs.versions(id)).map((v) => v.number);
    expect(versions[versions.length - 1]).toBe(1);
    expect(versions.length).toBeLessThanOrEqual(KEEP_VERSIONS + 1);
    const used = new Set(["state.json"]);
    for (const n of versions) for (const f of filesOf((await l.docs.versionState(id, n))!)) {
      expect(await l.files.exists(f)).toBe(true);
      used.add(f.split("/").pop()!);
    }
    expect(await shown(l, (await l.docs.versionState(id, 1))!)).toEqual(["a", "b"]);
    const pictures = (await l.files.list(pagesDir(id))).map((e) => e.name).filter((n) => n.endsWith(".jpg"));
    // Two files per edit (page and thumbnail) for the kept ones; the first edits' files are gone.
    expect(pictures.length).toBeLessThanOrEqual(used.size + 4);
    expect((await Promise.all(pictures.map((n) => l.show(`${pagesDir(id)}/${n}`)))).includes("b0")).toBe(false);
    for (let i = 0; i < 5; i++) expect(await l.docs.undoLast(id)).not.toBeNull();
  });
});

describe("the app stops in the middle", () => {
  it("of a build: the next start finishes it", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a"]);
    await l.quiet();
    l.engine.gate = new Promise(() => undefined);
    await l.docs.insertPages(id, 1, [l.page("b")]);
    while (l.docs.status(id).pdf !== "building") await new Promise((r) => setTimeout(r, 2));
    const next = l.restart();
    expect(await next.docs.resume()).toBe(1);
    await next.quiet();
    expect((await next.pdf(id)).pages).toEqual(["a", "b"]);
    expect((await next.repo.getDocument(id))!.fileStatus).toBe("ready");
  });

  it("between the pages and the index: the pages win", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a", "b"]);
    await l.quiet();
    const upsert = l.repo.upsertDocument.bind(l.repo);
    let n = 0;
    // 1st write: "the PDF is no longer right". 2nd: the new page count, which can't be written.
    l.repo.upsertDocument = async (d) => (++n > 1 ? Promise.reject(new Error("disk full")) : upsert(d));
    // The page is saved: an error would make people add it twice.
    expect((await l.docs.insertPages(id, 2, [l.page("c")])).pages).toHaveLength(3);
    l.repo.upsertDocument = upsert;
    expect((await l.repo.getDocument(id))!.pages).toBe(2);
    const next = l.restart();
    await next.docs.resume();
    await next.quiet();
    expect(await next.repo.getDocument(id)).toMatchObject({ pages: 3, versionNumber: 2, fileStatus: "ready" });
    expect((await next.pdf(id)).pages).toEqual(["a", "b", "c"]);
  });

  it("a failed build is told, and tried again when the file is asked for", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a"]);
    l.engine.fail = new DocsError("failed", "disk full");
    await l.quiet();
    expect(l.docs.status(id)).toMatchObject({ pdf: "failed", error: "disk full" });
    expect(await code(l.docs.ensurePdf(id))).toBe("failed");
    l.engine.fail = null;
    await l.docs.ensurePdf(id);
    expect((await l.pdf(id)).pages).toEqual(["a"]);
  });
});

describe("documents from before", () => {
  async function old(l: TestLibrary): Promise<string> {
    const id = "01JOLD00000000000000000001";
    const folder = await inbox(l);
    await l.files.write("Inbox/Old.pdf", pdfBytes({ pages: ["o1", "o2", "o3"], text: ["alpha", "beta", "gamma"] }));
    await l.repo.upsertDocument(record({ id, title: "Old", fileName: "Old.pdf", folderId: folder.id, folderPath: folder.path, pages: 3, meta: meta({ id, title: "Old", pages: 3, fields: [] }) }));
    return id;
  }

  it("have pages without anything being written; the first edit keeps the user's file as version 1", async () => {
    const l = testLibrary();
    const id = await old(l);
    const s = await l.docs.state(id);
    expect(s.pages.map((p) => p.pdfPage)).toEqual([0, 1, 2]);
    expect(await l.files.exists(`${pagesDir(id)}/state.json`)).toBe(false);
    expect(await l.show((await l.docs.state(id)).source!)).toContain("o1");
    const pic = await l.docs.ensurePageImage(id, s.pages[1]!.key);
    expect(pic).toMatchObject({ width: 1697, height: 2400 });

    await l.docs.removePages(id, [s.pages[0]!.key]);
    await l.docs.rotatePages(id, [s.pages[2]!.key], 90);
    await l.quiet();
    // Still pages of the PDF, not pictures of them.
    expect((await l.pdf(id)).pages).toEqual(["o2", "o3 turned 90"]);
    const v1 = (await l.docs.versionState(id, 1))!;
    expect(v1.pages.length).toBe(3);
    expect(v1.source).toMatch(/^\.freedomscan\/pages\//);
    await l.docs.restoreVersion(id, 1);
    await l.quiet();
    expect((await l.pdf(id)).pages).toEqual(["o1", "o2", "o3"]);
  });

  it("sync puts another PDF in the place of an edited document: its pages count, the old ones stay a version", async () => {
    const l = testLibrary();
    const id = await newDoc(l, ["a", "b"]);
    await l.quiet();
    const doc = (await l.repo.getDocument(id))!;
    await l.files.write("Inbox/Doc.pdf", pdfBytes({ pages: ["n1"], text: ["from the other phone"] }));
    await l.repo.upsertDocument({ ...doc, versionNumber: 2, pages: 0, meta: { ...doc.meta, version: { ...doc.meta.version, number: 2 } } });
    await l.docs.replacedByPdf(id);
    await l.quiet();
    expect((await l.docs.state(id)).pages.map((p) => p.pdfPage)).toEqual([0]);
    expect(await l.repo.getDocument(id)).toMatchObject({ pages: 1, text: "from the other phone", fileStatus: "ready" });
    expect(await l.show(`.freedomscan/thumbnails/${id}/thumb.jpg`)).toBe("small(drawn(n1))");
    expect(await shown(l, (await l.docs.versionState(id, 1))!)).toEqual(["a", "b"]);
    // Nothing was written into the file: the phones would send each other new versions for ever.
    expect(l.engine.count("compose")).toBe(1);
  });
});

describe("layers", () => {
  it("stamp a PDF page; a redaction makes it a picture and takes its text out; without layers it is the page again", async () => {
    const l = testLibrary();
    const [doc] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes({ pages: ["p1", "p2"], text: ["iban 123", "rest"] }), "pdf"), name: "In.pdf" }]);
    const id = doc!.id;
    await l.quiet();
    const [k1] = await keysOf(l, id);
    const sig = l.engine.put("ink", "png");
    let s = await l.docs.setLayers(id, k1!, { layers: [signature], assets: { a: sig } });
    expect(await l.show(s.pages[0]!.image)).toBe("drawn(p1)+sig");
    await l.quiet();
    expect((await l.pdf(id)).pages).toEqual(["p1 with sig", "p2"]);

    // The asset is known by now: the screen gives back the uri it got.
    s = await l.docs.setLayers(id, k1!, { layers: [signature, redaction], assets: { a: l.docs.uri(s.pages[0]!.assets.a!) } });
    expect((await l.docs.pageText(id, k1!))!.text).toBe("");
    await l.quiet();
    expect((await l.pdf(id)).pages).toEqual(["drawn(p1)+sig+black", "p2"]);
    expect((await l.repo.getDocument(id))!.text).toBe("rest");

    // What the box doesn't cover can still be searched and copied, though the page is a picture now.
    await l.docs.setLayers(id, k1!, { layers: [{ ...redaction, cy: 1300, h: 200 } as Layer], assets: {} });
    await l.quiet();
    expect(await l.pdf(id)).toMatchObject({ pages: ["drawn(p1)+black", "p2"], words: ["iban 123", ""] });

    s = await l.docs.setLayers(id, k1!, { layers: [], assets: {} });
    expect(await l.show(s.pages[0]!.image)).toBe("drawn(p1)");
    await l.quiet();
    expect((await l.pdf(id)).pages).toEqual(["p1", "p2"]);
    expect((await l.repo.getDocument(id))!.text).toBe("iban 123\n\nrest");
  });

  it("a page that can't be drawn as it is stays the page of its PDF: a picture would lack what is missing", async () => {
    const l = testLibrary();
    const [doc] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes({ pages: ["p1", "p2 unreadable"], text: ["", ""] }), "pdf"), name: "In.pdf" }]);
    const id = doc!.id;
    await l.quiet();
    const [k1, k2] = await keysOf(l, id);
    await expect(l.docs.setLayers(id, k2!, { layers: [redaction], assets: {} })).rejects.toMatchObject({ code: "undrawn", detail: "2" });
    await expect(l.docs.replaceImage(id, k2!, { uri: l.engine.put("cleaned"), width: 1697, height: 2400 })).rejects.toMatchObject({ code: "undrawn", detail: "2" });
    // Something laid on it leaves the page below as it is; and the page before is another matter.
    await l.docs.setLayers(id, k2!, { layers: [signature], assets: { a: l.engine.put("ink", "png") } });
    await l.docs.setLayers(id, k1!, { layers: [redaction], assets: {} });
    await l.quiet();
    expect((await l.pdf(id)).pages).toEqual(["drawn(p1)+black", "p2 unreadable with sig"]);
    // Asked once: afterwards it is a picture anyway.
    expect(l.engine.count("whole")).toBe(3);
    await l.docs.setLayers(id, k1!, { layers: [{ ...redaction, cy: 1300, h: 200 } as Layer], assets: {} });
    expect(l.engine.count("whole")).toBe(3);
  });

  it("stay on the page when its picture is worked on or made again from the photo", async () => {
    const l = testLibrary();
    const photo = l.engine.put("photo");
    const res = await l.docs.create({
      meta: meta({ id: "01JLAYER000000000000000001", type: "contract", fields: [] }),
      fileName: "Layers",
      folder: await inbox(l),
      pages: [l.page("a", { photo: { uri: photo, width: 3000, height: 4000 } }), l.page("b")],
      needsReview: false,
      mode: "document",
    });
    const id = res.record.id;
    const [a, b] = await keysOf(l, id);
    let s = await l.docs.setLayers(id, a!, { layers: [signature], assets: { a: l.engine.put("ink", "png") } });
    s = await l.docs.replaceImage(id, a!, { uri: l.engine.put("erased"), width: 1000, height: 1414, keepLayers: true });
    expect([await l.show(s.pages[0]!.image), await l.show(s.pages[0]!.base!)]).toEqual(["erased+sig", "erased"]);

    const session = (await l.docs.sessionPage(id, a!))!;
    expect(session.page).toMatchObject({ fullUri: l.docs.uri(s.pages[0]!.photo!.file), fullWidth: 3000 });
    s = await l.docs.applySessionPage(id, a!, { ...session, page: { ...session.page, filter: "bw" } });
    expect(await l.show(s.pages[0]!.image)).toBe("page of photo, bw+sig");
    expect(s.pages[0]).toMatchObject({ key: a, width: 1500, height: 2000, dpi: 180, touched: false, render: { filter: "bw" } });

    // An older version still knows its photo when the pages now don't.
    const before = (await l.docs.versions(id)).find((v) => v.current)!.number;
    await l.docs.replacePages(id, [l.page("blank a"), l.page("b")], { label: "blank" });
    expect((await l.docs.sessionPage(id, a!, before))!.page.fullUri).toBe(l.docs.uri(s.pages[0]!.photo!.file));
    expect(await l.docs.sessionPage(id, a!, 99)).toBeNull();
    s = await l.docs.restoreVersion(id, before);

    // A page without a photo is cut from its own picture.
    const plain = (await l.docs.sessionPage(id, b!))!;
    s = await l.docs.applySessionPage(id, b!, plain);
    expect(await l.show(s.pages[1]!.image)).toBe("page of b, original");
    expect(await l.show(s.pages[1]!.photo!.file)).toBe("b");
  });
});

describe("pages between documents", () => {
  it("copies have their own files, and PDF pages stay PDF pages wherever they go", async () => {
    const l = testLibrary();
    const folder = await inbox(l);
    const [p] = await l.docs.importFiles([{ uri: l.engine.put(pdfBytes({ pages: ["p1", "p2", "p3"] }), "pdf"), name: "P.pdf" }]);
    const scan = await newDoc(l, ["a", "b"], { title: "Scan" });
    await l.quiet();
    const [p1, p2, p3] = await keysOf(l, p!.id);

    const mixed = await l.docs.merge([p!.id, scan], { title: "Mixed", folder, keepOriginals: true });
    await l.docs.copyPages(p!.id, [p3!], { docId: scan, at: 1 });
    const parts = await l.docs.split(p!.id, [[p1!], [p3!, p2!]], { titles: ["One"] });
    const twin = await l.docs.duplicate(mixed.id, { title: "Twin" });
    await l.quiet();
    expect((await l.pdf(mixed.id)).pages).toEqual(["p1", "p2", "p3", "a", "b"]);
    expect((await l.pdf(scan)).pages).toEqual(["a", "p3", "b"]);
    expect(parts.map((d) => d.title)).toEqual(["One", "P 2"]);
    expect((await l.pdf(parts[1]!.id)).pages).toEqual(["p3", "p2"]);
    expect(twin).toMatchObject({ title: "Twin", versionNumber: 1, pages: 5 });

    // The originals go: nothing of the copies is touched.
    for (const id of [p!.id, scan, mixed.id]) await deleteForever(id, { repo: l.repo, files: l.files, docs: l.docs });
    await l.docs.orderPages(twin.id, (await keysOf(l, twin.id)).reverse());
    await l.quiet();
    expect((await l.pdf(twin.id)).pages).toEqual(["b", "a", "p3", "p2", "p1"]);
    expect(await l.files.exists(pagesDir(mixed.id))).toBe(false);
  });

  it("moving all pages away leaves no empty document", async () => {
    const l = testLibrary();
    const from = await newDoc(l, ["a", "b"], { title: "From" });
    const to = await newDoc(l, ["x"], { title: "To" });
    await l.quiet();
    const [a, b] = await keysOf(l, from);
    await l.docs.movePages(from, [b!], { docId: from, at: 0 });
    expect(await keysOf(l, from)).toEqual([b, a]);
    await l.docs.movePages(from, [a!], { docId: to, at: 0 });
    expect(await shown(l, await l.docs.state(from))).toEqual(["b"]);
    await l.docs.movePages(from, [b!], { docId: to, at: 9 });
    expect(await shown(l, await l.docs.state(to))).toEqual(["a", "x", "b"]);
    expect((await l.repo.getDocument(from))!.trashedAt).not.toBeNull();
  });
});

describe("reading", () => {
  it("happens behind the save, one build carries the words, and goes on after a restart", async () => {
    let open!: () => void;
    const wait = new Promise<void>((r) => (open = r));
    const read: string[] = [];
    let l!: TestLibrary;
    const ocr = {
      page: async (uri: string) => {
        const what = await l.show(uri.slice(l.files.rootUri.length + 1));
        read.push(what);
        if (what === "b") await wait;
        return ocrOf(`words of ${what}`);
      },
    };
    l = testLibrary({ ocr });
    const id = await newDoc(l, ["a", "b", "c"]);
    while (!read.includes("b")) await new Promise((r) => setTimeout(r, 2));
    expect(l.docs.status(id).reading).toBeGreaterThan(0);
    l = l.restart();
    open();
    await l.docs.resume();
    await l.quiet();
    expect(read.filter((x) => x === "a")).toHaveLength(1);
    expect((await l.pdf(id)).words).toEqual(["words of a", "words of b", "words of c"]);
    expect((await l.repo.getDocument(id))!.text).toBe("words of a\n\nwords of b\n\nwords of c");
    expect(l.engine.count("compose")).toBeLessThanOrEqual(2);
    // Read once, whatever happens to the page: a turned page keeps its words.
    const [a] = await keysOf(l, id);
    await l.docs.rotatePages(id, [a!], 90);
    expect((await l.docs.pageText(id, a!))!.words[0]!.box.map((v) => Math.round(v * 100) / 100)).toEqual([0.6, 0.1, 0.9, 0.9]);
    expect(read).toHaveLength(4);
  });

  it("reads a photographed page from a gentle copy, but nothing that was taken off comes back", async () => {
    const read: string[] = [];
    let l!: TestLibrary;
    const what = async (uri: string) => new TextDecoder().decode(l.files.outside.get(uri) ?? (await l.files.read(uri.slice(l.files.rootUri.length + 1))));
    l = testLibrary({
      ocr: {
        page: async (uri) => {
          read.push(await what(uri));
          return ocrOf(read.at(-1)!);
        },
      },
    });
    const photo = (name: string) => ({ photo: { uri: l.engine.put(`photo ${name}`), width: 3000, height: 4000 } });
    const seen = async (name: string, more: Partial<NewPage> = {}, look: Partial<PageRender> = {}): Promise<string> => {
      const id = `01JDOC${String(++serial).padStart(20, "0")}`;
      const from = { ...photo(name), width: 1500, height: 2000, ...more };
      await l.docs.create({
        meta: meta({ id, title: name, type: "contract", fields: [] }),
        fileName: name,
        folder: await inbox(l),
        pages: [l.page(name, { ...from, render: { ...madeFrom, ...look } })],
        needsReview: false,
        mode: "document",
      });
      await l.quiet();
      return (await l.docs.pageText(id, (await keysOf(l, id))[0]!))!.text;
    };
    expect(await seen("a")).toBe("page of photo a, to read");
    expect(await seen("b", {}, { filter: "bw_stamp" })).toBe("page of photo b, to read");
    // What shows through from the back isn't read either; light and sharpness are left alone.
    expect(await seen("i", {}, { fixes: ["shadows", "show_through", "sharpen"] })).toBe("page of photo i, to read + show_through");
    // Nothing is lost in the photo's own colours, unless somebody turned the sliders.
    expect(await seen("c", {}, { filter: "original" })).toBe("c");
    expect(await seen("d", {}, { filter: "original", adjust: { brightness: 40, contrast: 0, sharpness: 0 } })).toBe("page of photo d, to read");
    // What was taken off, on purpose: the reader sees what everybody sees.
    expect(await seen("e", {}, { filter: "no_handwriting" })).toBe("e");
    expect(await seen("f", {}, { variant: "blank" })).toBe("f");
    // Cut in another way: its words would lie in the wrong place.
    expect(await seen("g", { width: 1000, height: 1414 })).toBe("g");
    expect(await seen("h", { photo: null })).toBe("h");
    // The copies are gone.
    expect([...l.files.outside.keys()].filter((u) => new TextDecoder().decode(l.files.outside.get(u)).startsWith("page of"))).toEqual([]);

    // Edited pixels are read as they are now.
    const id = await newDoc(l, ["x"]);
    const [x] = await keysOf(l, id);
    await l.docs.replaceImage(id, x!, { uri: l.engine.put("made"), width: 1500, height: 2000, render: madeFrom });
    await l.docs.replaceImage(id, x!, { uri: l.engine.put("erased"), width: 1500, height: 2000 });
    await l.quiet();
    expect((await l.docs.pageText(id, x!))!.text).toBe("erased");
  });

  it("a corrected text belongs to the page as it lies now; search, the PDF and undo follow", async () => {
    const l = testLibrary({ ocr: { page: async () => ocrOf("WR0NG") } });
    const id = await newDoc(l, ["a", "b"]);
    await l.quiet();
    const [a] = await keysOf(l, id);
    await l.docs.rotatePages(id, [a!], 90);
    const read = (await l.docs.pageText(id, a!))!;
    const s = await l.docs.setPageText(id, a!, { ...read, text: "RIGHT", words: read.words.map((w) => ({ ...w, text: "RIGHT" })) });
    expect(await shown(l, s)).toEqual(["turn(a,90)", "b"]);
    expect(await l.docs.pageText(id, a!)).toMatchObject({ text: "RIGHT", words: [{ text: "RIGHT", box: read.words[0]!.box }] });
    await l.quiet();
    expect((await l.pdf(id)).words).toEqual(["RIGHT", "WR0NG"]);
    expect((await l.repo.getDocument(id))!.text).toBe("RIGHT\n\nWR0NG");
    await l.docs.undoLast(id);
    expect((await l.docs.pageText(id, a!))!.text).toBe("WR0NG");
  });

  it("correcting a page with a redaction neither shows nor loses what is under it", async () => {
    const words = [{ text: "secret", box: [0.1, 0.1, 0.5, 0.2] as [number, number, number, number] }, { text: "0pen", box: [0.1, 0.8, 0.5, 0.9] as [number, number, number, number] }];
    const l = testLibrary({ ocr: { page: async () => ({ from: "ocr", text: "secret\n0pen", words }) } });
    const id = await newDoc(l, ["a"]);
    await l.quiet();
    const [a] = await keysOf(l, id);
    await l.docs.setLayers(id, a!, { layers: [redaction], assets: {} });
    const read = (await l.docs.pageText(id, a!))!;
    expect(read.text).toBe("0pen");
    await l.docs.setPageText(id, a!, { ...read, text: "open", words: [{ ...read.words[0]!, text: "open" }] });
    expect((await l.docs.pageText(id, a!))!.text).toBe("open");
    await l.quiet();
    expect((await l.repo.getDocument(id))!.text).toBe("open");
    await l.docs.setLayers(id, a!, { layers: [], assets: {} });
    expect((await l.docs.pageText(id, a!))!.text).toBe("secret\nopen");
  });
});
