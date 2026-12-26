/** Scans that are neither saved nor thrown away: written down, put aside, brought back. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionStore, type CaptureSession, type SessionPage } from "../src/lib/session.ts";
import { picturesOf, UnfinishedScans, type ScanShelf } from "../src/lib/unfinished.ts";

const page = (id: string, over: Partial<SessionPage> = {}): SessionPage => ({
  id,
  captureId: id,
  part: null,
  sourceUri: `cache/${id}-src.jpg`,
  sourceWidth: 1200,
  sourceHeight: 1600,
  fullUri: `cache/${id}.jpg`,
  fullWidth: 3000,
  fullHeight: 4000,
  quad: [
    { x: 0, y: 0 },
    { x: 1200, y: 0 },
    { x: 1200, y: 1600 },
    { x: 0, y: 1600 },
  ],
  aspect: 0.75,
  detected: true,
  filter: "auto",
  rotation: 0,
  autoFix: true,
  fixes: null,
  adjust: { brightness: 0, contrast: 0, sharpness: 0 },
  strokes: [],
  customsKind: "auto",
  found: null,
  outputUri: `cache/${id}-p.jpg`,
  outputWidth: 900,
  outputHeight: 1200,
  thumbUri: `cache/${id}-t.jpg`,
  blankUri: null,
  blankThumbUri: null,
  full: null,
  status: "ready",
  ...over,
});

/** A phone's storage: files by address, notes by scan. */
class Phone implements ScanShelf {
  files = new Set<string>();
  notes = new Map<string, string>();
  writes = 0;
  take(...pages: SessionPage[]): SessionPage[] {
    for (const uri of picturesOf({ pages })) this.files.add(uri);
    return pages;
  }
  read(): CaptureSession[] {
    return [...this.notes.values()].map((s) => JSON.parse(s) as CaptureSession);
  }
  write(s: CaptureSession): void {
    this.writes++;
    this.notes.set(s.id, JSON.stringify(s));
  }
  drop(id: string): void {
    this.notes.delete(id);
  }
  clear(id: string): void {
    for (const f of [...this.files]) if (f.startsWith(`scans/${id}/`)) this.files.delete(f);
  }
  keep(id: string, uri: string): string | null {
    const at = `scans/${id}/${uri.split("/").pop()}`;
    if (this.files.has(uri) && uri !== at) {
      this.files.delete(uri);
      this.files.add(at);
    }
    return this.files.has(at) ? at : null;
  }
}

let phone: Phone;
/** The app is started: a new store and nothing in memory. */
const run = () => {
  const store = new SessionStore();
  const scans = new UnfinishedScans(store, phone);
  scans.open();
  return { store, scans };
};
let minute = 0;
const start = (store: SessionStore, id: string, over: Partial<CaptureSession> = {}) =>
  store.start({ id, mode: "document", purpose: "library", source: "camera", startedAt: `2026-12-23T10:${String(minute++).padStart(2, "0")}:00+08:00`, ...over });

beforeEach(() => {
  vi.useFakeTimers();
  phone = new Phone();
  minute = 0;
});
afterEach(() => vi.useRealTimers());

describe("the running scan is written down", () => {
  it("once it has pages, a moment after they change", () => {
    const { store, scans } = run();
    start(store, "a");
    vi.advanceTimersByTime(1000);
    expect(phone.notes.size).toBe(0);
    expect(scans.list()).toHaveLength(0);

    for (const p of phone.take(page("1"), page("2"))) store.addPage(p);
    expect(phone.notes.size).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(phone.writes).toBe(1);
    expect(phone.read()[0]!.pages.map((p) => p.id)).toEqual(["1", "2"]);
    expect(scans.list().map((s) => s.id)).toEqual(["a"]);
  });

  it("at once when the app goes to the background", () => {
    const { store, scans } = run();
    start(store, "a");
    store.addPage(phone.take(page("1"))[0]!);
    scans.flush();
    expect(phone.read()[0]!.pages).toHaveLength(1);
    scans.flush();
    vi.advanceTimersByTime(1000);
    expect(phone.writes).toBe(1);
  });

  it("and forgotten with its last page, when it is saved and when it is thrown away", () => {
    const { store, scans } = run();
    start(store, "a");
    store.addPage(phone.take(page("1"))[0]!);
    vi.advanceTimersByTime(1000);
    store.removePage("1");
    expect(phone.notes.size).toBe(0);
    store.addPage(page("1"));
    vi.advanceTimersByTime(1000);
    expect(phone.notes.size).toBe(1);
    store.clear();
    vi.advanceTimersByTime(1000);
    expect(phone.notes.size).toBe(0);
    expect(scans.list()).toHaveLength(0);
  });

  it("but not the pages a tool asked the camera for", () => {
    const { store, scans } = run();
    start(store, "a", { purpose: "id_card_tool" });
    store.addPage(phone.take(page("1"))[0]!);
    vi.advanceTimersByTime(1000);
    expect(phone.notes.size).toBe(0);
    expect(scans.list()).toHaveLength(0);
  });
});

describe("a scan is never lost", () => {
  it("waits when another one is started over it", () => {
    const { store, scans } = run();
    start(store, "a");
    for (const p of phone.take(page("1"), page("2", { sourceUri: "cache/1-src.jpg", fullUri: "cache/1.jpg", part: "right" }))) store.addPage(p);
    start(store, "b");
    expect(scans.list().map((s) => s.id)).toEqual(["a"]);
    store.addPage(phone.take(page("3"))[0]!);
    expect(scans.list().map((s) => s.id)).toEqual(["b", "a"]);
    // Its pictures are out of the cache; two pages of one photo share it.
    const waits = scans.list()[1]!;
    expect(picturesOf(waits).every((u) => u.startsWith("scans/a/") && phone.files.has(u))).toBe(true);
    expect(waits.pages.map((p) => p.sourceUri)).toEqual(["scans/a/1-src.jpg", "scans/a/1-src.jpg"]);
  });

  it("comes back after the app was ended, without the pages whose photo is gone", () => {
    const first = run();
    start(first.store, "a", { title: "Contract", folder: "Work" });
    for (const p of phone.take(page("1"), page("2"), page("3"), page("4", { status: "processing", outputUri: null, thumbUri: null }))) first.store.addPage(p);
    vi.advanceTimersByTime(1000);
    phone.files.delete("cache/2-src.jpg");
    phone.files.delete("cache/3-p.jpg");

    const { store, scans } = run();
    expect(store.get()).toBeNull();
    const [s] = scans.list();
    expect(s).toMatchObject({ id: "a", title: "Contract", folder: "Work" });
    expect(s!.pages.map((p) => [p.id, p.status])).toEqual([
      ["1", "ready"],
      ["3", "processing"],
      ["4", "processing"],
    ]);
    expect(scans.takeUp("a")).toEqual(["3", "4"]);
    expect(store.get()?.pages).toHaveLength(3);
    expect(scans.list().map((x) => x.id)).toEqual(["a"]);
  });

  it("is found again when the app ended between moving the pictures and writing that down", () => {
    const first = run();
    start(first.store, "a");
    first.store.addPage(phone.take(page("1"))[0]!);
    vi.advanceTimersByTime(1000);
    for (const uri of picturesOf(first.store.get())) phone.keep("a", uri);
    expect(run().scans.list()[0]!.pages[0]).toMatchObject({ sourceUri: "scans/a/1-src.jpg", outputUri: "scans/a/1-p.jpg", status: "ready" });
  });

  it("is not offered when none of its photos is left", () => {
    const first = run();
    start(first.store, "a");
    first.store.addPage(page("1"));
    vi.advanceTimersByTime(1000);
    expect(run().scans.list()).toHaveLength(0);
    expect(phone.notes.size).toBe(0);
  });

  it("changes places with the one that is open", () => {
    const { store, scans } = run();
    start(store, "a", { addTo: { docId: "gone", at: 1 } });
    store.addPage(phone.take(page("1"))[0]!);
    start(store, "b");
    store.addPage(phone.take(page("2"))[0]!);
    scans.takeUp("a", { addTo: null });
    expect(store.get()).toMatchObject({ id: "a", addTo: null });
    expect(scans.list().map((s) => s.id)).toEqual(["a", "b"]);
    vi.advanceTimersByTime(1000);
    expect([...phone.notes.keys()].sort()).toEqual(["a", "b"]);
    // Saving one leaves the other.
    store.clear();
    expect(scans.list().map((s) => s.id)).toEqual(["b"]);
    expect([...phone.notes.keys()]).toEqual(["b"]);
  });

  it("can be put aside from the camera", () => {
    const { store, scans } = run();
    start(store, "a");
    store.addPage(phone.take(page("1"))[0]!);
    scans.putAside();
    expect(store.get()).toBeNull();
    expect(scans.list().map((s) => s.id)).toEqual(["a"]);
    vi.advanceTimersByTime(120_000);
    expect(phone.files.size).toBe(4);
    expect(phone.notes.size).toBe(1);
  });
});

describe("throwing away", () => {
  it("can be undone for a minute; then the pictures go, too", () => {
    const { store, scans } = run();
    start(store, "a");
    store.addPage(phone.take(page("1"))[0]!);
    scans.putAside();
    const undo = scans.throwAway("a");
    expect(scans.list()).toHaveLength(0);
    // Nothing comes back when the app ends now.
    expect(phone.notes.size).toBe(0);
    vi.advanceTimersByTime(4000);
    undo();
    expect(scans.list().map((s) => s.id)).toEqual(["a"]);
    vi.advanceTimersByTime(120_000);
    expect(phone.files.size).toBe(4);

    const late = scans.throwAway("a");
    vi.advanceTimersByTime(61_000);
    expect(phone.files.size).toBe(0);
    late();
    expect(scans.list()).toHaveLength(0);
  });

  it("works for the scan that is open behind the home screen", () => {
    const { store, scans } = run();
    start(store, "a");
    store.addPage(phone.take(page("1"))[0]!);
    const undo = scans.throwAway("a");
    expect(store.get()).toBeNull();
    undo();
    expect(scans.list()[0]!.pages[0]!.sourceUri).toBe("scans/a/1-src.jpg");
  });
});

it("tells those who show it only when it would look different", () => {
  const { store, scans } = run();
  start(store, "a");
  store.addPage(phone.take(page("1"))[0]!);
  const heard = vi.fn();
  scans.subscribe(heard);
  const before = scans.list();
  store.updatePage("1", { rotation: 90 });
  expect(scans.list()).toBe(before);
  expect(heard).not.toHaveBeenCalled();
  store.updatePage("1", { thumbUri: "cache/1-t2.jpg" });
  expect(heard).toHaveBeenCalledTimes(1);
});
