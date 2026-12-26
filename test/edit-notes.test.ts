/** Edits that were cut off (`lib/edit-note.ts`, `native/edit-notes.ts`): found again as they were, however the phone was ended. */
import type { Layer } from "@freedomscan/studio/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fromTheStart, markOf, marksOf, noteOf, resumed, stillFits, type EditNote } from "../src/lib/edit-note.ts";
import { change, changedKeys, drawn, putLayer, repaint, startEdit, undo, type PageDraft } from "../src/lib/editor.ts";
import type { PageState } from "../src/lib/library/pages.ts";
import type { Cut, Disk } from "./helpers/expo-files.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("react", () => ({ useSyncExternalStore: (_: unknown, get: () => unknown) => get() }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) } }));

const text = (id: string, words: string): Layer => ({ id, kind: "text", text: words }) as unknown as Layer;
const sign = (id: string, asset: string): Layer => ({ id, kind: "image", asset, role: "signature" }) as unknown as Layer;
const stored = (key: string, over: Partial<PageState> = {}): PageState => ({ key, image: `pages/${key}.jpg`, thumb: "", width: 1000, height: 1400, dpi: 150, photo: null, render: null, base: null, layers: [], assets: {}, ocr: null, ...over });
const draft = (key: string, uri = `file:///documents/lib/${key}.jpg`): PageDraft => ({ key, image: { uri, width: 1000, height: 1400 }, layers: [], assets: {} });
const about = { docId: "doc", kind: "edit" as const, at: "2026-12-25T02:00:00.000Z", page: "b" };

describe("what is kept of an edit", () => {
  const state = { pages: [stored("a"), stored("b"), stored("c")] };
  const marks = marksOf(state);
  const start = startEdit(["a", "b", "c"].map((k) => draft(k)));

  it("is what differs, and comes back as one step", () => {
    expect(noteOf(start, marks, about)).toBeNull();
    let s = change(start, "a", ["a"], (p) => putLayer(p, text("t1", "Chen")));
    s = change(s, "b", ["b"], (p) => putLayer(p, sign("s1", "ink"), { key: "ink", uri: "file:///documents/ink/x.png" }));
    s = repaint(s, "b", draft("b").image.uri, { uri: "file:///cache/engine/clean.jpg", width: 1000, height: 1400 }, null);
    const note = noteOf(s, marks, about)!;
    expect(note.pages.map((p) => [p.key, p.layers.length, p.image?.uri])).toEqual([["a", 1, undefined], ["b", 1, "file:///cache/engine/clean.jpg"]]);

    const again = resumed(start, JSON.parse(JSON.stringify(note)) as EditNote, marks, "b");
    expect(again.draft).toEqual(s.draft);
    expect(changedKeys(again)).toEqual(["a", "b"]);
    expect(undo(again)).toMatchObject({ page: "b", state: { draft: start.draft, past: [] } });
    // The same is noted once more.
    expect(noteOf(again, marks, about)).toEqual(note);
  });

  it("is nothing any more once everything was taken back", () => {
    const s = change(start, "a", ["a"], (p) => putLayer(p, text("t1", "Chen")));
    expect(noteOf(undo(s)!.state, marks, about)).toBeNull();
  });

  it("goes only onto pages that are still the same", () => {
    const s = change(start, "a", ["a", "b"], (p) => putLayer(p, text(`t-${p.key}`, "Chen")));
    const note = noteOf(s, marks, about)!;
    // Page a was cleaned with another tool, page b turned up at another place.
    const later = marksOf({ pages: [stored("b"), stored("a", { image: "pages/a2.jpg" })] });
    expect(stillFits(note, later)).toBe(true);
    expect(changedKeys(resumed(start, note, later, "a"))).toEqual(["b"]);
    expect(stillFits(note, marksOf({ pages: [stored("c")] }))).toBe(false);
    // What was saved is not offered a second time.
    expect(stillFits(note, marksOf({ pages: ["a", "b"].map((k) => stored(k, { layers: s.draft[k]!.layers, base: `pages/${k}.jpg`, image: `pages/${k}-1.jpg` })) }))).toBe(false);
  });

  it("knows a page of a PDF before and after it was drawn", () => {
    const pdf = stored("p", { image: "", pdfPage: 3 });
    expect(markOf({ ...pdf, image: "pages/p.jpg", thumb: "pages/p-t.jpg", width: 1654, height: 2339 })).toBe(markOf(pdf));
    expect(markOf({ ...pdf, pdfRotate: 90 })).not.toBe(markOf(pdf));
    // Its picture comes after the edit was taken up again: it is no change.
    const marks = marksOf({ pages: [pdf] });
    const empty = startEdit([draft("p", "")]);
    const note = noteOf(change(empty, "p", ["p"], (p) => putLayer(p, text("t", "Lin"))), marks, about)!;
    const s = drawn(resumed(empty, note, marks, "p"), "p", { uri: "file:///x.jpg", width: 1654, height: 2339 });
    expect(noteOf(s, marks, about)).toEqual(note);
    expect(s.start.p!.layers).toEqual([]);
  });

  it("can be taken off with everything that came after it", () => {
    const note = noteOf(change(start, "a", ["a"], (p) => putLayer(p, text("t1", "Chen"))), marks, about)!;
    const s = change(resumed(start, note, marks, "a"), "c", ["c"], (p) => putLayer(p, text("t2", "Lin")));
    expect(fromTheStart(s)!.state.draft).toEqual(start.draft);
    expect(fromTheStart(s)!.state.future).toHaveLength(2);
    expect(fromTheStart(start)).toBeNull();
  });
});

describe("on the phone's disk", () => {
  beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-25T02:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  /** The app starts on what lies on the disk. */
  async function start(disk: Disk | null = null) {
    vi.resetModules();
    const { phone, Disk: New } = (await import("expo-file-system")) as unknown as typeof import("./helpers/expo-files.ts");
    phone.disk = disk ?? new New();
    phone.disk.dirs.add("/cache/engine").add("/documents/ink");
    const notes = await import("../src/native/edit-notes.ts");
    return { disk: phone.disk, ...notes };
  }
  type App = Awaited<ReturnType<typeof start>>;
  const put = (d: Disk, at: string, shows: string) => {
    d.files.set(at, new TextEncoder().encode(shows));
    return `file://${at}`;
  };
  const of = { docId: "doc", kind: "edit" as const };
  const at = () => new Date().toISOString();
  const noted = (d: Disk, words: string, picture?: string): EditNote => ({
    v: 1,
    ...of,
    at: at(),
    page: "a",
    pages: [
      { key: "a", from: "m-a", layers: [text("t", words)], assets: {} },
      ...(picture ? [{ key: "b", from: "m-b", layers: [], assets: {}, image: { uri: put(d, `/cache/engine/${picture}.jpg`, picture), width: 10, height: 10 }, text: null }] : []),
    ],
  });
  /** What the note says, with what its pictures show. */
  const seen = (app: App): string | null => {
    const n = app.leftEdit(of);
    return n && n.pages.map((p) => (p.image ? new TextDecoder().decode(app.disk.files.get(p.image.uri.replace("file://", ""))) : p.layers.map((l) => (l as { text: string }).text).join())).join(" + ");
  };

  it("is written soon after a change, at once when the app is left, and found by the next start", async () => {
    const app = await start();
    app.noteEdit(of, () => noted(app.disk, "Che"));
    app.noteEdit(of, () => noted(app.disk, "Chen", "cleaned"));
    expect(app.disk.tree("/documents/edits")).toEqual([]);
    vi.advanceTimersByTime(1000);
    app.disk.files.delete("/cache/engine/cleaned.jpg");
    const next = await start(app.disk);
    expect(seen(next)).toBe("Chen + cleaned");
    expect(next.useLeftEdits()).toHaveLength(1);
    // Addresses are written without the app's folder, which changes with every update on iOS.
    expect(new TextDecoder().decode(next.disk.files.get("/documents/edits/doc.edit.json"))).not.toContain("file://");
  });

  it("goes when the edit is over, and can be brought back for a minute", async () => {
    const app = await start();
    app.noteEdit(of, () => noted(app.disk, "Chen", "cleaned"));
    app.flushEdits();
    const back = app.dropEdit(of);
    expect(app.useLeftEdits()).toEqual([]);
    expect(app.disk.tree("/documents/edits").filter((f) => f.endsWith(".json"))).toEqual([]);
    vi.advanceTimersByTime(30_000);
    back();
    vi.advanceTimersByTime(61_000);
    expect(seen(app)).toBe("Chen + cleaned");
    app.dropEdit(of);
    vi.advanceTimersByTime(61_000);
    expect(app.disk.tree("/documents/edits")).toEqual([]);
  });

  it("says when it was changed, not when somebody looked at it again, and stays as long as somebody comes back", async () => {
    const app = await start();
    app.noteEdit(of, () => noted(app.disk, "Chen", "cleaned"));
    app.flushEdits();
    const changed = at();
    vi.setSystemTime(Date.parse("2027-02-20T00:00:00Z"));
    const next = await start(app.disk);
    // The editor opens, puts it on the pages again and writes it down as it stands.
    const note = next.leftEdit(of)!;
    next.noteEdit(of, () => ({ ...note, at: at(), page: "b" }));
    next.flushEdits();
    expect(next.useLeftEdits()).toMatchObject([{ at: changed, page: "b" }]);
    // More than two months after the change, nine days after the look.
    vi.setSystemTime(Date.parse("2027-03-01T00:00:00Z"));
    const later = await start(next.disk);
    expect(later.useLeftEdits()).toMatchObject([{ at: changed }]);
    later.noteEdit(of, () => noted(later.disk, "Chen Da"));
    later.flushEdits();
    expect(later.useLeftEdits()).toMatchObject([{ at: at() }]);
  });

  it("leaves out what is gone meanwhile, and goes by itself after two months", async () => {
    const app = await start();
    const ink = put(app.disk, "/documents/ink/s.png", "signature");
    app.noteEdit(of, () => ({ ...noted(app.disk, "Chen", "cleaned"), pages: [...noted(app.disk, "Chen", "cleaned").pages, { key: "c", from: "m", layers: [sign("s", "k"), text("t2", "Lin")], assets: { k: ink } }] }));
    app.flushEdits();
    app.disk.files.delete("/documents/ink/s.png");
    for (const f of app.disk.tree("/documents/edits")) if (f.endsWith(".jpg")) app.disk.files.delete(`/documents/edits/${f}`);
    expect(seen(await start(app.disk))).toBe("Chen + Lin");
    vi.setSystemTime(Date.parse("2027-03-01T00:00:00Z"));
    const later = await start(app.disk);
    expect(later.useLeftEdits()).toEqual([]);
    expect(later.disk.tree("/documents/edits")).toEqual([]);
  });

  it("survives a phone that is switched off, or full, at any step", async () => {
    const before = async () => {
      const app = await start();
      app.noteEdit(of, () => noted(app.disk, "Che", "first"));
      app.flushEdits();
      return app;
    };
    const whole = await before();
    const from = whole.disk.steps.length;
    const go = (app: App) => {
      app.noteEdit(of, () => noted(app.disk, "Chen", "second"));
      app.flushEdits();
    };
    go(whole);
    const steps = whole.disk.steps.slice(from);
    expect(steps.length).toBeGreaterThan(5);
    const bad: string[] = [];
    for (const how of ["off", "full", "once"] as Cut["how"][])
      for (let i = 0; i < steps.length; i++) {
        const app = await before();
        app.disk.cut = { how, after: app.disk.steps.length + i };
        try {
          go(app);
        } catch {
          // the phone is off
        }
        app.disk.restart();
        const shown = seen(await start(app.disk));
        if (shown !== "Che + first" && shown !== "Chen + second") bad.push(`${how} at ${steps[i]}: ${shown}`);
      }
    expect(bad).toEqual([]);
  });
});
