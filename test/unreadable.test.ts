/**
 * What is stored about a document is there, and can't be read right now or is damaged. That must never look like
 * "nothing is stored": the next edit would put a poorer document in its place.
 */
import type { Layer } from "@freedomscan/studio";
import { describe, expect, it, vi } from "vitest";
import { MemoryFileStore } from "../src/lib/library/files.ts";
import { ensureFolder } from "../src/lib/library/folders.ts";
import type { DocumentRecord } from "../src/lib/library/types.ts";
import { meta } from "./helpers/fixtures.ts";
import { namer, ocrOf } from "./helpers/docs.ts";
import { faultsOf, newPhone, shelves, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

const stamp: Layer = { id: "stamp", kind: "shape", shape: "rect", stroke: "#000000", strokeWidth: 2, fill: null, cx: 500, cy: 350, w: 300, h: 200, rotation: 0 };
const pagesOf = (d: DocumentRecord, name: string) => `/documents/Library/.freedomscan/pages/${d.id}/${name}`;
const historyOf = (d: DocumentRecord) => `/documents/Library/.freedomscan/versions/${d.id}/versions.json`;

/** Two pages from photos, a stamp on the first, a second version with a name. */
async function lease(p: Phone): Promise<DocumentRecord> {
  const { record } = await p.docs.create({
    meta: meta({ id: "01JREAD0000000000000000001", title: "Lease" }),
    fileName: "Lease",
    folder: await ensureFolder(p.repo, p.files, "inbox", namer, { year: 2026 }),
    pages: ["a", "b", "c"].map((n) => p.page(n, { ocr: ocrOf(n), photo: { uri: p.engine.put(`photo of ${n}`), width: 1000, height: 1414 } })),
    needsReview: false,
    mode: "document",
  });
  await p.quiet();
  const [first, , last] = (await p.docs.state(record.id)).pages.map((x) => x.key);
  await p.docs.setLayers(record.id, first!, { layers: [stamp], assets: {} });
  await p.quiet();
  await p.docs.beginEdit(record.id, { label: "Short" });
  await p.docs.removePages(record.id, [last!]);
  await p.docs.endEdit(record.id);
  await p.quiet();
  return (await p.rawRepo.getDocument(record.id))!;
}
const versions = async (p: Phone, id: string) => (await p.docs.versions(id)).map(({ number, label, pages }) => ({ number, label, pages }));

describe("a file that can't be read right now", () => {
  it("the pages: nothing is shown in their place, no edit goes through, and afterwards everything is there", async () => {
    const p = await newPhone();
    const d = await lease(p);
    const before = await p.docs.state(d.id);
    const known = await versions(p, d.id);
    const shelf = await shelves(p);

    p.disk.unreadable = pagesOf(d, "state.json");
    await expect(p.docs.state(d.id)).rejects.toThrow();
    await expect(p.docs.removePages(d.id, [before.pages[0]!.key])).rejects.toThrow();
    await expect(p.docs.undoLast(d.id)).rejects.toThrow();
    await expect(p.docs.restoreVersion(d.id, 1)).rejects.toThrow();
    await p.quiet();
    p.disk.unreadable = null;

    expect(await p.docs.state(d.id)).toEqual(before);
    expect(await versions(p, d.id)).toEqual(known);
    const next = await p.restart();
    await next.quiet();
    expect(await shelves(next)).toEqual(shelf);
    expect(await faultsOf(next)).toEqual([]);
  });

  it("the list of the versions: their names stay", async () => {
    const p = await newPhone();
    const d = await lease(p);
    const known = await versions(p, d.id);
    expect(known).toEqual([{ number: 3, label: "Short", pages: 2 }, { number: 2, label: undefined, pages: 3 }, { number: 1, label: undefined, pages: 3 }]);
    const key = (await p.docs.state(d.id)).pages[0]!.key;

    p.disk.unreadable = historyOf(d);
    await p.docs.rotatePages(d.id, [key], 90).catch(() => undefined);
    await p.quiet();
    p.disk.unreadable = null;
    await p.docs.rotatePages(d.id, [key], 90);
    await p.quiet();
    expect((await versions(p, d.id)).slice(-3)).toEqual(known);
    expect(await faultsOf(p)).toEqual([]);
  });

  it("an undo step: it is not skipped for an older one, and not thrown away", async () => {
    const p = await newPhone();
    const d = await lease(p);
    const steps = p.disk.tree(pagesOf(d, "").slice(0, -1)).filter((n) => /^u\d+\.json$/.test(n)).sort();
    expect(steps).toHaveLength(2);

    p.disk.unreadable = pagesOf(d, steps.at(-1)!);
    await expect(p.docs.undoLast(d.id)).rejects.toThrow();
    p.disk.unreadable = null;
    expect((await p.docs.undoLast(d.id))?.pages).toHaveLength(3);
    expect((await p.docs.state(d.id)).pages[0]!.layers).toHaveLength(1);
  });

  it("while the app starts: other documents are looked after all the same", async () => {
    const p = await newPhone();
    const d = await lease(p);
    const at = (await p.docs.state(d.id)).pages[0]!.key;
    await p.docs.beginEdit(d.id);
    await p.docs.rotatePages(d.id, [at], 90);
    const other = await p.docs.create({
      meta: meta({ id: "01JREAD0000000000000000002", title: "Bill" }),
      fileName: "Bill",
      folder: await ensureFolder(p.repo, p.files, "inbox", namer, { year: 2026 }),
      pages: [p.page("x")],
      needsReview: false,
      mode: "document",
    });
    p.disk.unreadable = pagesOf(d, "state.json");
    const next = await p.restart();
    await next.quiet();
    expect((await next.rawRepo.getDocument(other.record.id))?.fileStatus).toBe("ready");
    next.disk.unreadable = null;
    const later = await next.restart();
    await later.quiet();
    expect(await faultsOf(later)).toEqual([]);
    expect((await shelves(later)).map((s) => s.pages)).toEqual([["x"], ["turn(a+stamp,90)", "b"]]);
  });
});

/** The phone reads on another thread: also just when a file has stepped aside and the new one is not in its place yet. */
class TwoThreads extends MemoryFileStore {
  private readonly readers: (() => void)[] = [];
  private read1(p: string): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const now = () => (this.kind(p) === "file" ? resolve(this.bytes1(p)) : reject(new Error(`ENOENT: ${p}`)));
      this.readers.push(now);
      setTimeout(now, 20);
    });
  }
  private bytes1(p: string): Promise<Uint8Array> {
    return super.bytes(p);
  }
  protected override bytes(p: string): Promise<Uint8Array> {
    return this.read1(p);
  }
  protected override async text(p: string): Promise<string> {
    return new TextDecoder().decode(await this.read1(p));
  }
  protected override shift(from: string, to: string): void {
    super.shift(from, to);
    if (to.endsWith(".old")) for (const now of this.readers.splice(0)) now();
  }
}

it("a file that is just being replaced is read as it was or as it is now", async () => {
  const files = new TwoThreads();
  await files.write("a/state.json", "old");
  const [text, , bytes] = await Promise.all([files.readText("a/state.json"), files.write("a/state.json", "new"), files.read("a/state.json")]);
  expect(["old", "new"]).toContain(text);
  expect(["old", "new"]).toContain(new TextDecoder().decode(bytes));
});

describe("a file that is damaged", () => {
  it("the pages: they come from the last version, with their photos and layers", async () => {
    const p = await newPhone();
    const d = await lease(p);
    const before = await p.docs.state(d.id);
    p.disk.put(pagesOf(d, "state.json"), new Uint8Array(200), false);

    const next = await p.restart();
    await next.quiet();
    expect((await next.docs.state(d.id)).pages).toEqual(before.pages);
    await next.docs.removePages(d.id, [before.pages[1]!.key]);
    await next.quiet();
    expect((await next.docs.state(d.id)).pages).toEqual([before.pages[0]]);
    expect(await faultsOf(next)).toEqual([]);
  });
});
