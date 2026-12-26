/** The way from the scan into the library: what is on the screen is in the document, and nothing is said to be saved that isn't. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fullKey, NO_ADJUST } from "../src/lib/pipeline/page-edits.ts";
import { sessionStore, type CaptureSession, type PageStatus, type SessionPage } from "../src/lib/session.ts";
import { bindDocs } from "../src/native/docs.ts";
import { organizer } from "../src/native/organize.ts";
import { saveScan } from "../src/native/quick-save.ts";
import { unfinished } from "../src/native/unfinished.ts";
import type { AppContextValue } from "../src/state/app.tsx";
import { namer } from "./helpers/docs.ts";
import { newPhone, type Phone } from "./helpers/phone.ts";

const album = vi.hoisted(() => ({ copy: async (): Promise<boolean> => true }));
const engine = vi.hoisted(() => ({ call: async (_task: string, _input: unknown): Promise<unknown> => null }));
vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("expo/fetch", () => ({ fetch: () => Promise.reject(new Error("no network here")) }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) }, Platform: { OS: "android" } }));
vi.mock("react", () => ({ useSyncExternalStore: (_: unknown, get: () => unknown) => get() }));
vi.mock("../src/native/engine/index.ts", () => ({ engine: { call: (task: string, input: unknown) => engine.call(task, input) } }));
vi.mock("../src/native/inference.ts", () => ({ isAvailable: false }));
vi.mock("../src/native/country.ts", () => ({ defaultPaper: () => "A4" }));
vi.mock("../src/native/platform.ts", () => ({ deviceName: "test", saveToPhotos: () => album.copy() }));

let p: Phone;
let app: AppContextValue;
let stop = (): void => undefined;
/** Pages the engine can't work on: how often it fails. */
let bad: Record<string, number>;
/** The full pictures are not made before this is over. */
let slow: Promise<void>;

const page = (id: string, status: PageStatus = "ready"): SessionPage => ({
  id,
  captureId: id,
  part: null,
  sourceUri: p.engine.put(`photo ${id}`),
  sourceWidth: 1000,
  sourceHeight: 1414,
  fullUri: null,
  fullWidth: 0,
  fullHeight: 0,
  quad: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1414 }, { x: 0, y: 1414 }],
  aspect: 1000 / 1414,
  detected: true,
  filter: "original",
  rotation: 0,
  upright: "ok",
  autoFix: false,
  fixes: null,
  adjust: NO_ADJUST,
  strokes: [],
  customsKind: "auto",
  found: null,
  outputUri: status === "ready" ? p.engine.put(`preview ${id}`) : null,
  outputWidth: status === "ready" ? 1000 : 0,
  outputHeight: status === "ready" ? 1414 : 0,
  thumbUri: status === "ready" ? p.engine.put(`small ${id}`) : null,
  blankUri: null,
  blankThumbUri: null,
  full: null,
  status,
});
const begin = (pages: SessionPage[], more: Partial<Parameters<typeof sessionStore.start>[0]> = {}) => {
  sessionStore.start({ id: "scan", mode: "document", purpose: "library", source: "camera", startedAt: "2026-12-24T10:00:00", ...more });
  for (const x of pages) sessionStore.addPage(x);
};
/** The documents in the library, each as the pages it shows. */
const library = async (): Promise<string[][]> =>
  Promise.all(
    (await p.repo.listDocuments()).map(async (d) => Promise.all((await p.docs.state(d.id)).pages.map(async (x) => new TextDecoder().decode(await p.files.read(x.image))))),
  ).then((all) => all.sort((a, b) => a.join().localeCompare(b.join())));

beforeEach(async () => {
  p = await newPhone();
  bad = {};
  slow = Promise.resolve();
  engine.call = async (task, input) => {
    if (task === "capture.forget") return null;
    const { pages } = input as { pages: SessionPage[] };
    for (const x of pages) if ((bad[x.id] ?? 0) > 0 && bad[x.id]!-- > 0) throw new Error("the engine stopped");
    if (task === "capture.preview") return pages.map((x) => ({ ...page(x.id), full: null }));
    if (task === "capture.full") {
      await slow;
      const { mode, options } = input as Pick<CaptureSession, "mode" | "options">;
      const full = (x: SessionPage) => ({ uri: p.engine.put(x.id), width: 1000, height: 1414, blank: mode === "exam_paper" ? { uri: p.engine.put(`${x.id} blank`), width: 1000, height: 1414 } : null, dpi: 200, key: fullKey(x, mode, options) });
      return { pages: pages.map((x) => ({ ...x, full: full(x) })), steps: {} };
    }
    throw new Error(`not expected: ${task}`);
  };
  bindDocs(p.docs);
  app = {
    library: { repo: p.repo, files: p.files, rootName: "Library" },
    deps: p.deps,
    namer,
    locale: "en",
    region: "intl-us",
    i18n: { t: (k: string) => k, storage: () => "Phone" },
    settings: { onboarding: { step: "done", storage: null } },
    update: () => undefined,
    onboard: () => undefined,
    refresh: () => undefined,
    syncReminders: async () => undefined,
  } as unknown as AppContextValue;
  stop = organizer.start(app);
});
afterEach(async () => {
  stop();
  sessionStore.clear();
  for (const x of unfinished.list()) unfinished.throwAway(x.id);
  await p.quiet();
  p.docs.close();
  bindDocs(null);
});

describe("saving a scan", () => {
  it("takes a page along whose picture could not be drawn at first", async () => {
    begin([page("one"), page("two", "error"), page("three")]);
    await saveScan(app);
    expect(await library()).toEqual([["one", "two", "three"]]);
  });

  it("waits for a page that is just being turned", async () => {
    begin([page("one"), page("two", "processing"), page("three")]);
    setTimeout(() => sessionStore.replacePage("two", page("two")), 20);
    await saveScan(app);
    expect(await library()).toEqual([["one", "two", "three"]]);
  });

  it("is not done, and says which page it is, when one can't be drawn at all", async () => {
    begin([page("one"), page("two", "error"), page("three")]);
    bad.two = 99;
    await expect(saveScan(app)).rejects.toMatchObject({ page: 2 });
    expect(await library()).toEqual([]);
    expect(sessionStore.get()?.pages.map((x) => x.id)).toEqual(["one", "two", "three"]);
    // It works again, or the page was deleted.
    bad.two = 0;
    await saveScan(app);
    expect(await library()).toEqual([["one", "two", "three"]]);
    expect(sessionStore.get()).toBeNull();
  });

  it("goes on where it stopped when a pile of separate documents was cut off, and each of them gets its name", async () => {
    begin([page("one"), page("two"), page("three")], { options: { separate: true } });
    const create = p.docs.create.bind(p.docs);
    let left = 2;
    p.docs.create = (input) => (left-- > 0 ? create(input) : Promise.reject(new Error("ENOSPC: no space left on device")));
    await expect(saveScan(app)).rejects.toThrow("ENOSPC");
    // Those that are saved are looked at like all others: a passport among them has to be found out.
    for (const d of await p.repo.listDocuments()) expect(organizer.pending(d.id)).toBe(true);
    expect(await library()).toEqual([["one"], ["two"]]);
    p.docs.create = create;
    const out = await saveScan(app);
    expect(await library()).toEqual([["one"], ["three"], ["two"]]);
    expect(out.outcome?.docIds).toHaveLength(3);
    for (const d of await p.repo.listDocuments()) expect(organizer.pending(d.id)).toBe(true);
  });

  it("keeps the order the pages were put in, also when it parts the two halves of a spread", async () => {
    // A magazine that was photographed open: its back is to the left of the front.
    const half = (id: string, photo: string, part: "left" | "right"): SessionPage => ({ ...page(id), captureId: photo, part });
    begin([half("back", "cover", "left"), half("front", "cover", "right"), page("inside")]);
    sessionStore.orderPages(["front", "inside", "back"]);
    await saveScan(app);
    expect(await library()).toEqual([["front", "inside", "back"]]);
  });

  it("makes the blank paper of an exam that was cut off before it", async () => {
    begin([page("sum")], { mode: "exam_paper", options: { handwriting: "all" } });
    const replace = p.docs.replacePages.bind(p.docs);
    p.docs.replacePages = () => Promise.reject(new Error("ENOSPC: no space left on device"));
    await expect(saveScan(app)).rejects.toThrow("ENOSPC");
    expect(await library()).toEqual([["sum"]]);
    p.docs.replacePages = replace;
    await saveScan(app);
    expect(await library()).toEqual([["sum blank"]]);
    expect((await p.repo.listDocuments())[0]?.versionNumber).toBe(2);
  });

  it("puts both sides of a card on the copy, also when the small picture of one could not be drawn", async () => {
    begin([page("front"), page("back", "error")], { mode: "id_card" });
    sessionStore.setOptions({ copies: { ...sessionStore.get()!.options.copies, enabled: true } });
    const usual = engine.call;
    let sides = 0;
    engine.call = async (task, input) => {
      if (task === "capture.preview") throw new Error("the engine stopped");
      if (task !== "copies.pages") return usual(task, input);
      sides = (input as { sides: unknown[] }).sides.length;
      return { pages: [{ uri: p.engine.put("copy"), width: 2480, height: 3508 }], dpi: 300, density: [300, 300], scale: 1 };
    };
    await saveScan(app);
    expect(sides).toBe(2);
    expect(await library()).toEqual([["copy", "front", "back"]]);
  });

  it("leaves another scan alone that was begun while a long one was still being saved", async () => {
    unfinished.open();
    begin([page("one"), page("two")]);
    let go = (): void => undefined;
    slow = new Promise((r) => (go = r));
    const saving = saveScan(app);
    await new Promise((r) => setTimeout(r, 5));
    // The tile in the quick settings leads into the camera.
    begin([page("new")], { id: "next" });
    go();
    await saving;
    expect(await library()).toEqual([["one", "two"]]);
    expect(sessionStore.get()?.pages.map((x) => x.id)).toEqual(["new"]);
    // And the one that is saved doesn't wait to be saved again.
    expect(unfinished.list().map((x) => x.id)).toEqual(["next"]);
  });

  it("lets a scan wait that could not be saved while another one was begun, with its pictures in a safe place", async () => {
    unfinished.open();
    begin([page("one"), page("two")]);
    let go = (): void => undefined;
    slow = new Promise((r) => (go = r));
    bad.two = 99;
    const saving = saveScan(app);
    await new Promise((r) => setTimeout(r, 5));
    begin([page("new")], { id: "next" });
    go();
    await expect(saving).rejects.toMatchObject({ page: 2 });
    expect(await library()).toEqual([]);
    const left = unfinished.list().find((x) => x.id === "scan");
    expect(left?.pages.map((x) => x.sourceUri.includes("/scans/scan/"))).toEqual([true, true]);
    bad.two = 0;
    unfinished.takeUp("scan");
    await saveScan(app);
    expect(await library()).toEqual([["one", "two"]]);
    expect(unfinished.list().map((x) => x.id)).toEqual(["next"]);
  });

  it("is over as soon as it is in the library: nobody is asked to save it again when the app ends while the photos are copied", async () => {
    unfinished.open();
    begin([page("one")]);
    unfinished.putAside();
    unfinished.takeUp("scan");
    const noted = () => p.disk.files.has("/documents/scans/scan.json");
    expect(noted()).toBe(true);
    let still: boolean | null = null;
    album.copy = async () => {
      // The system asks whether the app may do that: it goes into the background, where it writes down what is open.
      sessionStore.updatePage("one", { upright: "ok" });
      unfinished.flush();
      still = noted();
      return true;
    };
    const out = await saveScan(app, { copyToPhotos: true });
    expect(still).toBe(false);
    expect(out.outcome?.photos).toBe("saved");
    expect(unfinished.list()).toEqual([]);
    expect(noted()).toBe(false);
  });
});
