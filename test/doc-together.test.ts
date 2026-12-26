/** Several things at once: somebody works on a document while the app builds, syncs or saves another one. */
import { describe, expect, it, vi } from "vitest";
import { deleteForever, moveToTrash, renameDocument, restoreFromTrash } from "../src/lib/library/documents.ts";
import type { DocumentRecord, FolderRecord } from "../src/lib/library/types.ts";
import { WorkQueue } from "../src/lib/library/work-queue.ts";
import { meta } from "./helpers/fixtures.ts";
import { black, dice, folder, keysOf, Pages, scan, user } from "./helpers/histories.ts";
import { faultsOf, newPhone, shelves, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

async function filed(p: Phone, title: string, pages: string[], in_?: FolderRecord, more?: Parameters<typeof meta>[0]): Promise<DocumentRecord> {
  const d = await scan(p, title, pages, in_, more);
  await p.quiet();
  return (await p.rawRepo.getDocument(d.id))!;
}
const looks = async (p: Phone, id: string) => Promise.all((await p.docs.state(id)).pages.map(async (x) => new TextDecoder().decode(await p.files.read(x.image))));

describe("a document in the trash", () => {
  it("takes no pages: they would go with it after 30 days", async () => {
    const p = await newPhone();
    const from = await filed(p, "Stack", ["a", "b"]);
    const to = await filed(p, "Lease", ["x"]);
    await moveToTrash(to.id, p.deps);
    const [first] = await keysOf(p, from.id);
    const target = { docId: to.id, at: 1 };
    await expect(p.docs.movePages(from.id, [first!], target)).rejects.toMatchObject({ code: "not_found" });
    await expect(p.docs.copyPages(from.id, [first!], target)).rejects.toMatchObject({ code: "not_found" });
    await expect(p.docs.insertPages(to.id, 0, [p.page("new")])).rejects.toMatchObject({ code: "not_found" });
    await p.quiet();
    expect(await looks(p, from.id)).toEqual(["a", "b"]);
    expect(await looks(p, to.id)).toEqual(["x"]);
    expect(await faultsOf(p)).toEqual([]);
  });

  it("that was put there while pages were on their way to it leaves them where they were", async () => {
    const p = await newPhone();
    const from = await filed(p, "Stack", ["a", "b"]);
    const to = await filed(p, "Lease", ["x"]);
    const [first] = await keysOf(p, from.id);
    const move = p.docs.movePages(from.id, [first!], { docId: to.id, at: 1 });
    await moveToTrash(to.id, p.deps);
    await expect(move).rejects.toMatchObject({ code: "not_found" });
    await p.quiet();
    expect(await looks(p, from.id)).toEqual(["a", "b"]);
    expect(await faultsOf(p)).toEqual([]);
  });

  it("is not edited by a screen that is still open: what was done would be lost without a word", async () => {
    const p = await newPhone();
    const d = await filed(p, "Lease", ["a", "b"]);
    const [first] = await keysOf(p, d.id);
    await moveToTrash(d.id, p.deps);
    await expect(p.docs.setLayers(d.id, first!, { layers: [black], assets: {} })).rejects.toMatchObject({ code: "not_found" });
    await expect(p.docs.undoLast(d.id)).resolves.toBeNull();
    const back = await restoreFromTrash(d.id, p.deps);
    expect(back?.trashedAt).toBeNull();
    expect(await looks(p, d.id)).toEqual(["a", "b"]);
  });

  it("while its PDF is made leaves nothing of that behind", async () => {
    const p = await newPhone();
    const d = await filed(p, "Lease", ["a", "b"]);
    let open = () => undefined as void;
    p.engine.gate = new Promise((r) => (open = r));
    await p.docs.rotatePages(d.id, (await keysOf(p, d.id)).slice(0, 1), 90);
    await vi.waitFor(() => expect(p.engine.count("compose")).toBe(2));
    await moveToTrash(d.id, p.deps);
    open();
    await p.quiet();
    expect([...p.disk.files.keys()].filter((f) => f.startsWith("/cache/") && f.endsWith(".pdf"))).toEqual([]);
  });
});

describe("one step that fails", () => {
  type Act = (p: Phone, id: string, other: string, keys: string[]) => Promise<unknown>;
  const acts: [string, Act][] = [
    ["a page is turned", (p, id, _, keys) => p.docs.rotatePages(id, [keys[0]!], 90)],
    ["a page is taken out", (p, id, _, keys) => p.docs.removePages(id, [keys[1]!])],
    ["a page is blackened", (p, id, _, keys) => p.docs.setLayers(id, keys[0]!, { layers: [black], assets: {} })],
    ["a page is added", (p, id) => p.docs.insertPages(id, 1, [p.page("new")])],
    ["the last edit is taken back", (p, id) => p.docs.undoLast(id)],
    ["an earlier version comes back", (p, id) => p.docs.restoreVersion(id, 1)],
    ["a page goes to another document", (p, id, other, keys) => p.docs.movePages(id, [keys[0]!], { docId: other, at: 0 })],
    ["the document is copied", (p, id) => p.docs.duplicate(id)],
    ["two become one", async (p, id, other) => p.docs.merge([id, other], { title: "Both", folder: await folder(p), keepOriginals: false })],
    ["the document is renamed", (p, id) => renameDocument(id, "Contract", "Contract", p.deps)],
    ["the document goes to the trash and comes back", async (p, id) => (await moveToTrash(id, p.deps), restoreFromTrash(id, p.deps))],
  ];
  it.each(acts)("%s: nothing is damaged, and nothing waits for the next start", async (_, act) => {
    const once = async (failAt?: number) => {
      const p = await newPhone();
      const d = await filed(p, "Lease", ["a", "b", "c"]);
      const other = await filed(p, "Stack", ["x"]);
      // Something to take back, and an earlier version.
      await p.docs.orderPages(d.id, (await keysOf(p, d.id)).reverse());
      await p.quiet();
      const keys = await keysOf(p, d.id);
      const from = p.disk.steps.length;
      if (failAt !== undefined) p.disk.cut = { after: from + failAt, how: "once" };
      const done = await act(p, d.id, other.id, keys).then(() => true, () => false);
      const steps = p.disk.steps.slice(from);
      await p.quiet();
      return { p, ids: [d.id, other.id], done, steps };
    };
    const { steps, done } = await once();
    expect(done).toBe(true);
    const bad: string[] = [];
    let refused = 0;
    for (let i = 0; i < steps.length; i++) {
      const { p, ids, done } = await once(i);
      if (!done) refused++;
      // Without a start in between: sync leaves out a document whose PDF is still to be made.
      for (const id of ids) if ((await p.rawRepo.getDocument(id))!.fileStatus !== "ready") bad.push(`${steps[i]}: the PDF is still to be made`);
      bad.push(...(await faultsOf(p)).map((f) => `${steps[i]}: ${f}`));
      p.docs.close();
    }
    expect(bad).toEqual([]);
    expect(refused).toBeGreaterThan(0);
  });
});

describe("taking back", () => {
  it("while an edit is still being made takes back that edit, and then the one before it", async () => {
    const p = await newPhone();
    const d = await filed(p, "Lease", ["a", "b", "c"]);
    const keys = await keysOf(p, d.id);
    await p.docs.removePages(d.id, [keys[0]!]);
    const edit = p.docs.removePages(d.id, [keys[1]!]);
    const undo = p.docs.undoLast(d.id);
    await Promise.all([edit, undo]);
    expect(await looks(p, d.id)).toEqual(["b", "c"]);
    await p.docs.undoLast(d.id);
    expect(await looks(p, d.id)).toEqual(["a", "b", "c"]);
    expect(await p.docs.undoLast(d.id)).toBeNull();
    await p.quiet();
    expect(await faultsOf(p)).toEqual([]);
  });

  it("twice at once goes back two steps", async () => {
    const p = await newPhone();
    const d = await filed(p, "Lease", ["a", "b", "c"]);
    const keys = await keysOf(p, d.id);
    await p.docs.removePages(d.id, [keys[0]!]);
    await p.docs.removePages(d.id, [keys[1]!]);
    await Promise.all([p.docs.undoLast(d.id), p.docs.undoLast(d.id)]);
    expect(await looks(p, d.id)).toEqual(["a", "b", "c"]);
  });
});

it("pages on their way into a document whose PDF is just finished are not cleaned up", async () => {
  const p = await newPhone();
  const from = await filed(p, "Stack", ["a", "b"]);
  const to = await filed(p, "Lease", ["x"]);
  const [first] = await keysOf(p, from.id);
  const list = p.files.list.bind(p.files);
  const dir = `.freedomscan/pages/${to.id}`;
  let move: Promise<unknown> | null = null;
  // The build looks what lies in the folder: just then the pages come.
  p.files.list = async (rel) => {
    if (rel === dir && !move && p.engine.count("compose") === 3) {
      const before = (await list(dir)).length;
      move = p.docs.movePages(from.id, [first!], { docId: to.id, at: 1 });
      await vi.waitFor(async () => expect((await list(dir)).length).toBe(before + 4));
    }
    return list(rel);
  };
  await renameDocument(to.id, "Contract", "Contract", p.deps);
  await p.quiet();
  expect(move).not.toBeNull();
  await move;
  await p.quiet();
  expect(await looks(p, to.id)).toEqual(["x", "a"]);
  expect(await faultsOf(p)).toEqual([]);
});

it("putting documents together keeps one that was changed meanwhile: the new document doesn't have that", async () => {
  const p = await newPhone();
  const [one, two] = [await filed(p, "One", ["a", "b"]), await filed(p, "Two", ["c"])];
  const last = (await keysOf(p, one.id))[1]!;
  const start = p.disk.steps.length;
  const both = p.docs.merge([one.id, two.id], { title: "Both", folder: await folder(p), keepOriginals: false });
  // Its pages are being copied; then one of them is turned while the other document is copied.
  while (!p.disk.steps.slice(start).some((s) => s.startsWith("copy ") && s.includes("/pages/"))) await Promise.resolve();
  const edit = p.docs.rotatePages(one.id, [last], 90);
  await Promise.all([both, edit]);
  await p.quiet();
  const left = (await shelves(p)).filter((s) => !s.trashed).map((s) => [s.title, ...(s.pages ?? [])].join(" "));
  expect(left).toEqual(["Both a b c", "One a turn(b,90)"]);
  expect(await faultsOf(p)).toEqual([]);
});

it("a page of a passport makes the document it goes to a sensitive one", async () => {
  const p = await newPhone();
  const pass = await filed(p, "Passport", ["face", "visa"], await folder(p, "ids"), { type: "passport", sensitivity: "sensitive" });
  const trip = await filed(p, "Trip", ["ticket"]);
  expect(trip.sensitivity).toBe("normal");
  await p.docs.copyPages(pass.id, (await keysOf(p, pass.id)).slice(0, 1), { docId: trip.id, at: 1 });
  const now = (await p.rawRepo.getDocument(trip.id))!;
  expect([now.sensitivity, now.meta.sensitivity]).toEqual(["sensitive", "sensitive"]);
  // The other way round nothing changes.
  const other = await filed(p, "Other", ["o"]);
  await p.docs.copyPages(other.id, await keysOf(p, other.id), { docId: (await filed(p, "Bill", ["b"])).id, at: 0 });
  expect((await p.rawRepo.listDocuments()).filter((d) => d.sensitivity === "sensitive").map((d) => d.title).sort()).toEqual(["Passport", "Trip"]);
});

it("many pages are turned one after the other, not all in memory at once", async () => {
  const p = await newPhone();
  const d = await filed(p, "Book", Array.from({ length: 40 }, (_, i) => `p${i}`));
  let [now, most] = [0, 0];
  const read = p.files.read.bind(p.files);
  p.files.read = async (rel) => {
    most = Math.max(most, ++now);
    try {
      return await read(rel);
    } finally {
      await new Promise((r) => setImmediate(r));
      now--;
    }
  };
  await p.docs.rotatePages(d.id, await keysOf(p, d.id), 90);
  expect(most).toBeLessThan(5);
  expect((await looks(p, d.id)).slice(-2)).toEqual(["turn(p38,90)", "turn(p39,90)"]);
});

it("work that waits is done although the clock was set back meanwhile", async () => {
  vi.useFakeTimers({ now: new Date("2027-05-01T12:00:00Z") });
  try {
    const done: string[] = [];
    const queue = new WorkQueue();
    queue.put("build", 0, 1000, async () => void done.push("build"));
    vi.setSystemTime(new Date("2026-05-01T12:00:00Z"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(done).toEqual(["build"]);
    queue.close();
  } finally {
    vi.useRealTimers();
  }
});

// ---------------------------------------------------------------------------------------------
// Everything at once
// ---------------------------------------------------------------------------------------------

/** ROUNDS=600 SEED=100: more histories than the few that are tried each time. */
const seeds = Array.from({ length: Number(process.env.ROUNDS ?? 12) }, (_, i) => i + Number(process.env.SEED ?? 1));
describe.each([
  ["goes on", null],
  ["is switched off in the middle", "off"],
  ["has no room any more in the middle", "full"],
  ["fails to do one step", "once"],
] as const)("whatever happens at the same time, when the phone %s", (_what, how) => {
  it.each(seeds)("no page is lost and every file is in its place (%i)", { timeout: 60_000 }, async (seed) => {
    const p = await newPhone();
    const roll = dice(seed);
    const pages = new Pages();
    const { act, log } = await user(p, roll, pages);
    for (let i = 0; i < 4; i++) await pages.save(p, `Lease ${i % 2}`, await folder(p));

    for (let round = 0; round < 12; round++) {
      if (how && round === 6) {
        p.disk.cut = { after: p.disk.steps.length + roll(300), how };
        log.push(`--- from step ${p.disk.cut.after}: ${how}`);
      }
      await Promise.allSettled(Array.from({ length: 2 + roll(4) }, act));
      if (roll(3) === 0) await p.quiet();
    }
    await p.quiet();
    const told = () => `\n${log.join("\n")}`;
    if (!how) expect(await faultsOf(p), told()).toEqual([]);
    // One step failed and the app goes on: a PDF that could not be made says so (or is made with the next try), everything else is whole.
    if (how === "once") {
      await p.docs.settle();
      await p.quiet();
      expect(await faultsOf(p), told()).toEqual([]);
    }

    const next = await p.restart();
    await next.quiet();
    expect(await faultsOf(next), told()).toEqual([]);
    const shown = (await shelves(next)).flatMap((s) => s.pages ?? []).join(" ");
    const kept = [...next.disk.files].filter(([at]) => /\/pages\/.*\/f[^/]*\.jpg$/.test(at)).map(([, data]) => new TextDecoder().decode(data)).join(" ");
    expect(pages.saved.filter((n) => !shown.includes(n) && !kept.includes(n)), told()).toEqual([]);
    // What lies in the trash comes back whole, and leaves nothing when it goes.
    for (const d of await next.rawRepo.listDocuments({ trashed: true })) await restoreFromTrash(d.id, next.deps);
    await next.quiet();
    expect(await faultsOf(next), told()).toEqual([]);
    for (const d of await next.rawRepo.listDocuments()) {
      await moveToTrash(d.id, next.deps);
      await deleteForever(d.id, next.deps);
    }
    expect(await shelves(next), told()).toEqual([]);
    expect(await faultsOf(next), told()).toEqual([]);
    next.docs.close();
  });
});
