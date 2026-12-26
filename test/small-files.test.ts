/** What the app keeps beside the library (settings, signatures, notes): whole, wherever it is cut off. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Cut, Disk } from "./helpers/expo-files.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
// The stores are read through their hooks: outside of a screen these only hand out what is there.
vi.mock("react", () => ({ useSyncExternalStore: (_: unknown, get: () => unknown) => get(), useMemo: (make: () => unknown) => make() }));
vi.mock("react-native", () => ({ Linking: {}, Platform: { OS: "android" }, AppState: { addEventListener: () => ({ remove: () => undefined }) } }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-camera", () => ({}));
vi.mock("expo-clipboard", () => ({}));
vi.mock("expo-intent-launcher", () => ({}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** The app is started on what lies on the disk: nothing in memory. */
async function start<T>(disk: Disk | null, load: () => Promise<T>): Promise<{ app: T; disk: Disk }> {
  vi.resetModules();
  // The one the stores get: a mock outlives the reset.
  const { phone, Disk: New } = (await import("expo-file-system")) as unknown as typeof import("./helpers/expo-files.ts");
  phone.disk = disk ?? new New();
  return { app: await load(), disk: phone.disk };
}

interface Store<T> {
  load(): Promise<T>;
  /** Something the user has. */
  before(app: T): Promise<unknown> | unknown;
  /** Something is added to it, or changed. */
  change(app: T): Promise<unknown> | unknown;
  /** What there is, in words. */
  shown(app: T): Promise<string[]> | string[];
  /** Before the change, and after it. */
  is: [string[], string[]];
  /** Starting it takes long: only every so many steps. */
  every?: number;
}

const picture = (disk: Disk, name: string) => {
  disk.files.set(`/cache/${name}`, new TextEncoder().encode(name));
  return `file:///cache/${name}`;
};
const there = (disk: Disk, uri: string) => new TextDecoder().decode(disk.files.get(decodeURIComponent(uri.replace("file://", ""))) ?? new Uint8Array());
let disk: Disk;

const ink: Store<typeof import("../src/native/ink-store.ts")> = {
  load: () => import("../src/native/ink-store.ts"),
  before: (s) => s.keepInk("signature", { uri: picture(disk, "mine"), width: 10, height: 5 }),
  change: (s) => s.keepInk("signature", { uri: picture(disk, "second"), width: 10, height: 5 }),
  shown: (s) => s.useInk("signature").map((i) => there(disk, s.inkUri(i))),
  is: [["mine"], ["second", "mine"]],
};
const counts: Store<typeof import("../src/native/count-list.ts")> = {
  load: () => import("../src/native/count-list.ts"),
  before: (s) => s.noteCount({ id: "c1", at: "2026-12-24T10:00:00", note: "first", kinds: [], width: 1, height: 1 } as never, picture(disk, "one")),
  change: (s) => s.noteCount({ id: "c2", at: "2026-12-24T11:00:00", note: "next", kinds: [], width: 1, height: 1 } as never, picture(disk, "two")),
  shown: (s) => s.useCounts().map((e) => `${e.note}: ${there(disk, s.countedUri(e))}`),
  is: [["first: one"], ["next: two", "first: one"]],
};
const codes: Store<typeof import("../src/native/codes.ts")> = {
  load: () => import("../src/native/codes.ts"),
  before: (s) => s.rememberCode({ type: "qr", text: "https://example.org/a" }),
  change: (s) => s.rememberCode({ type: "qr", text: "https://example.org/b" }),
  shown: (s) => s.useCodeHistory().map((r) => r.text.slice(-1)),
  is: [["a"], ["b", "a"]],
  every: 5,
};
const finance: Store<typeof import("../src/native/finance-notes.ts")> = {
  load: () => import("../src/native/finance-notes.ts"),
  before: (s) => s.noteInvoice("doc/1", { total: "12.00" } as never),
  change: (s) => s.noteInvoice("doc/2", { total: "15.00" } as never),
  shown: (s) => Object.entries(s.useFinanceNotes().invoices).map(([id, e]) => `${id} ${(e as { total: string }).total}`),
  is: [["doc/1 12.00"], ["doc/1 12.00", "doc/2 15.00"]],
};
const draft = (id: string) => ({ id, template: "resume-classic", lang: "en", values: { name: id }, updatedAt: "2026-12-24T10:00:00" }) as never;
const drafts: Store<typeof import("../src/native/drafts.ts")> = {
  load: () => import("../src/native/drafts.ts"),
  before: (s) => (s.putDraft(draft("first")), s.flushDrafts()),
  change: (s) => (s.putDraft(draft("second")), s.flushDrafts()),
  shown: (s) => s.drafts("resume").map((d) => d.id),
  is: [["first"], ["second", "first"]],
  every: 5,
};
const beside: Store<typeof import("../src/native/beside.ts")> = {
  load: () => import("../src/native/beside.ts"),
  before: (s) => (s.keepBeside("translate", "doc", { page1: "eins" }), vi.runAllTimers()),
  change: (s) => (s.keepBeside("translate", "doc", { page1: "eins", page2: "zwei" }), vi.runAllTimers()),
  shown: async (s) => Object.values((await s.readBeside<Record<string, string>>("translate", "doc")) ?? {}),
  is: [["eins"], ["eins", "zwei"]],
};
const marks: Store<typeof import("../src/native/grade-notes.ts")> = {
  load: () => import("../src/native/grade-notes.ts"),
  before: (s) => (s.keepGradeNotes("doc", { ai: new Map(), hand: [], added: new Set(["q1"]) }), vi.runAllTimers()),
  change: (s) => (s.keepGradeNotes("doc", { ai: new Map(), hand: [], added: new Set(["q1", "q2"]) }), vi.runAllTimers()),
  shown: async (s) => [...(await s.gradeNotes("doc")).added],
  is: [["q1"], ["q1", "q2"]],
};
const settings: Store<typeof import("../src/native/settings-file.ts")> = {
  load: () => import("../src/native/settings-file.ts"),
  before: (s) => s.writeSettingsJson({ appLock: true, theme: "light" }),
  change: (s) => s.writeSettingsJson({ appLock: true, theme: "dark" }),
  shown: async (s) => {
    const v = (await s.readSettingsJson()) as { appLock: boolean; theme: string } | null;
    return v ? [v.theme, `locked: ${v.appLock}`] : [];
  },
  is: [["light", "locked: true"], ["dark", "locked: true"]],
};

const STORES = { settings, signatures: ink, counts, codes, "invoices and statements": finance, "letters being written": drafts, "translations and formulas": beside, "marks on papers": marks };

describe("the folder of the library", () => {
  it("is found again without the settings, in whatever language it was made", async () => {
    const { app, disk } = await start(null, settings.load);
    const names = ["Freedomscan", "自由掃描", "自由扫描"];
    expect(app.libraryThere(names)).toBeNull();
    // A folder of that name alone is not a library.
    for (const dir of ["/documents/Freedomscan", "/documents/自由掃描", "/documents/自由掃描/.freedomscan"]) disk.dirs.add(dir);
    expect(app.libraryThere(names)).toBe("自由掃描");
  });
});

describe.each(Object.entries(STORES) as [string, Store<unknown>][])("%s", (_, store) => {
  it.each(["off", "full", "once"] as Cut["how"][])("are never half written (%s)", async (how) => {
    const run = async (cut: Cut | null, from = 0) => {
      const first = await start(null, store.load);
      disk = first.disk;
      await store.before(first.app);
      const at = disk.steps.length;
      if (cut) disk.cut = { how, after: at + from };
      await (async () => store.change(first.app))().catch(() => undefined);
      const steps = disk.steps.slice(at);
      disk.restart();
      const next = await start(disk, store.load);
      return { steps, shown: await store.shown(next.app) };
    };
    const whole = await run(null);
    expect(whole.shown).toEqual(store.is[1]);
    const lost: string[] = [];
    for (let i = 0; i < whole.steps.length; i += store.every ?? 1) {
      const { shown } = await run({ how, after: 0 }, i);
      if (!store.is.some((x) => JSON.stringify(x) === JSON.stringify(shown))) lost.push(`${whole.steps[i]}: ${JSON.stringify(shown)}`);
    }
    expect(lost).toEqual([]);
  });
});
