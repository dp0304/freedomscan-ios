/**
 * Two phones and one drive. Both are used at the same time, passes are cut off, the drive fails or is changed by
 * hand: once both have come to rest, both show the same documents, and no page is missing.
 */
import { MemoryProvider, SyncEngine, SyncError, type StorageProvider, type SyncReport } from "@freedomscan/sync";
import { describe, expect, it, vi } from "vitest";
import { moveDocument, moveToTrash } from "../src/lib/library/documents.ts";
import { afterPass, libraryView, syncPass } from "../src/lib/sync/bridge.ts";
import { leavable } from "../src/lib/sync/leavable.ts";
import { SqlSyncStore } from "../src/lib/sync/store.ts";
import { pdfOnly } from "../src/lib/sync/targets.ts";
import { parsePdf, pdfBytes } from "./helpers/docs.ts";
import { phone as current } from "./helpers/expo-files.ts";
import { dice, folder, Pages, user, type User } from "./helpers/histories.ts";
import { faultsOf, newPhone, shelves, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

const sha = async (b: Uint8Array) => {
  let h = 2166136261;
  for (const x of b) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `fnv:${h.toString(16)}:${b.length}`;
};
const metaIn = (pdf: Uint8Array) => {
  try {
    return parsePdf(pdf).meta ?? null;
  } catch {
    return null;
  }
};

const pagesIn = (pdf: Uint8Array) => JSON.stringify(parsePdf(pdf).pages);

class Device {
  private store!: SqlSyncStore;
  private engine!: SyncEngine;
  /** As in the app: only the first pass looks at every document. */
  private adopted = false;
  private constructor(
    readonly name: string,
    private provider: StorageProvider,
    public p: Phone,
  ) {}

  static async make(name: string, provider: StorageProvider, now: () => Date = () => new Date()): Promise<Device> {
    const d = new Device(name, provider, await newPhone({ now }));
    await d.bind();
    return d;
  }
  private async bind(): Promise<void> {
    this.store = await new SqlSyncStore(this.p.sql, this.p.files, "target-1", libraryView(this.p.rawRepo, this.p.files)).init();
    this.engine = new SyncEngine({ provider: this.provider, local: this.store, root: "/Freedomscan", deviceName: this.name, readDocumentId: async (b) => metaIn(b)?.id ?? null, hash: sha, importFilter: pdfOnly, now: this.p.now });
  }
  /** The files of both phones lie in one stand-in: only one of them is at work at a time. */
  async use<T>(fn: () => Promise<T>): Promise<T> {
    current.disk = this.p.disk;
    try {
      return await fn();
    } finally {
      await this.p.quiet();
    }
  }
  pass(): Promise<SyncReport> {
    const { p } = this;
    const bridge = { store: this.store, repo: p.rawRepo, files: p.files, dirty: p.dirty, hash: sha, readMeta: async (pdf: Uint8Array) => metaIn(pdf), region: "intl-us" as const, deviceName: this.name, samePages: async (path: string, other: string) => pagesIn(await p.files.read(path)) === pagesIn(await p.files.read(other)), onReplaced: (id: string, sameAs: number | null) => p.docs.newPdf(id, sameAs), onUnfinished: p.docs.outdated, now: p.now };
    return this.use(async () => {
      const report = await syncPass(bridge, this.engine, { adoptAll: !this.adopted });
      this.adopted = true;
      return report;
    });
  }
  /** Another connection to the same place; what is known about it stays. */
  async connect(provider: StorageProvider): Promise<void> {
    this.provider = provider;
    await this.bind();
  }
  async restart(): Promise<void> {
    current.disk = this.p.disk;
    this.p = await this.p.restart();
    await this.bind();
    await this.p.quiet();
  }
}

/**
 * Sync doesn't write into a file that came in, or the phones would send each other new ones for ever: after a rename on
 * the drive it has its old title inside, and the copy of a document that was changed on both sides has the id of that
 * document. And a drive that tells capitals apart may have both "Lease.pdf" and "LEASE.pdf".
 */
const MEANT = /: the PDF is called |: its file is another document's PDF|have the same file/;

/** What lies on the drive, without the app's own folder. */
const drive = (p: MemoryProvider) => p.entries().filter((e) => e.kind === "file" && !e.path.includes("/.freedomscan/"));

const seeds = Array.from({ length: Number(process.env.ROUNDS ?? 12) }, (_, i) => i + Number(process.env.SEED ?? 1));
describe.each([
  ["a drive that knows files by their id", { stableIds: true }],
  ["a drive that knows files by their path", { stableIds: false }],
  ["a drive that doesn't tell capitals apart", { stableIds: false, caseInsensitive: true }],
] as const)("two phones and %s", (_what, kind) => {
  it.each(seeds)("end with the same documents, and with every page (%i)", { timeout: 60_000 }, async (seed) => {
    const roll = dice(seed);
    const provider = new MemoryProvider(kind);
    // One clock is right, the other one is wrong by up to two years.
    const off = [0, 0, 2, -2][roll(4)]! * 365 * 86_400_000;
    const a = await Device.make("iPhone", provider, () => new Date());
    const b = await Device.make("Pixel", provider, () => new Date(Date.now() + off));
    const pages = new Pages();
    const log: string[] = [`the other clock is ${off / 86_400_000} days off`];
    const people = new Map<Device, User>();
    const person = async (d: Device) => {
      let u = people.get(d);
      if (!u) people.set(d, (u = await user(d.p, roll, pages, log)));
      return u;
    };
    await a.use(async () => {
      for (let i = 0; i < 3; i++) await pages.save(a.p, `Lease ${i}`, await folder(a.p));
    });
    for (let round = 0; round < 10; round++) {
      const d = roll(2) === 0 ? a : b;
      const what = roll(10);
      if (what < 5) {
        log.push(`- ${d.name}`);
        await d.use(async () => {
          const u = await person(d);
          await Promise.allSettled(Array.from({ length: 1 + roll(3) }, () => u.act()));
        });
      } else if (what < 7) {
        log.push(`- ${d.name}: a pass`);
        await d.pass().catch((e: unknown) => log.push(String(e)));
      } else if (what === 7) {
        const how = (["off", "full", "once"] as const)[roll(3)]!;
        log.push(`- ${d.name}: a pass, and the phone: ${how}`);
        d.p.disk.cut = { after: d.p.disk.steps.length + roll(120), how };
        await d.pass().catch(() => undefined);
        people.delete(d);
        await d.restart();
      } else if (what === 8) {
        const op = (["read", "write", "move", "remove", "stat", "changes"] as const)[roll(6)]!;
        log.push(`- ${d.name}: a pass, and the drive fails: ${op}`);
        provider.failNext(new SyncError("offline", "gone"), { op, times: 1 + roll(2) });
        await d.pass().catch(() => undefined);
        // Failures nothing ran into would wait for the next pass.
        (provider as unknown as { failures: unknown[] }).failures.length = 0;
      } else {
        const files = drive(provider);
        const f = files[roll(Math.max(1, files.length))];
        if (!f) continue;
        const to = f.path.replace(/[^/]*$/, `By hand ${roll(3)}.pdf`);
        const act = roll(3);
        log.push(`- by hand: ${["move", "away", "back"][act]} ${f.path}`);
        if (act === 0) await provider.move(f.path, to).catch(() => undefined);
        else if (act === 1) await provider.remove(f.path).catch(() => undefined);
        else for (const t of provider.trashed().filter((x) => x.kind === "file" && !x.path.includes("/.freedomscan/")).slice(0, 1)) try { provider.restore(t.id); } catch { /* its place is taken */ }
      }
    }
    // Everything works again, and nobody does anything any more.
    for (let i = 0; i < 4; i++) for (const d of [a, b]) await d.pass().catch((e: unknown) => log.push(String(e)));
    const told = () => `\n${log.join("\n")}`;
    const seen = async (d: Device) => {
      current.disk = d.p.disk;
      return (await shelves(d.p)).filter((s) => !s.trashed).map((s) => `${s.folder}/${s.file}: ${s.pages?.join(" ")}`).sort();
    };
    const [onA, onB] = [await seen(a), await seen(b)];
    expect(onB, told()).toEqual(onA);
    expect(drive(provider).map((e) => e.path.replace("/Freedomscan/", "")).sort(), told()).toEqual(onA.map((x) => x.slice(0, x.lastIndexOf(": "))).sort());
    for (const d of [a, b]) {
      current.disk = d.p.disk;
      expect((await faultsOf(d.p)).filter((f) => !MEANT.test(f)), `${d.name}${told()}`).toEqual([]);
    }
    const everywhere: string[] = [];
    for (const d of [a, b]) {
      current.disk = d.p.disk;
      everywhere.push(...(await shelves(d.p)).flatMap((s) => s.pages ?? []));
    }
    const shown = everywhere.join(" ");
    expect(pages.saved.filter((n) => !shown.includes(n)), told()).toEqual([]);
    // Once more, and nobody has anything to tell.
    const before = provider.requests.filter((r) => /write|move|remove/.test(r.op)).length;
    for (const d of [a, b]) await d.pass();
    expect(provider.requests.filter((r) => /write|move|remove/.test(r.op)).length, told()).toBe(before);
    a.p.docs.close();
    b.p.docs.close();
  });
});

describe("one thing between two devices", () => {
  const names = (p: MemoryProvider) => drive(p).map((e) => e.path.replace(/.*\//, ""));

  it("sends nothing more to a drive that is left in the middle of a pass", async () => {
    const provider = new MemoryProvider();
    const first = leavable(provider);
    const a = await Device.make("iPhone", first.provider);
    const pages = new Pages();
    await a.use(async () => {
      for (let i = 0; i < 6; i++) await pages.save(a.p, `Lease ${i}`, await folder(a.p));
    });
    const write = provider.write.bind(provider);
    let sent = 0;
    provider.write = async (...args) => {
      const done = await write(...args);
      if (/Lease \d\.pdf$/.test(args[0]) && ++sent === 2) first.leave();
      return done;
    };
    expect((await a.pass()).state).toBe("offline");
    expect(names(provider)).toEqual(["Lease 0.pdf", "Lease 1.pdf"]);
    // Connected again: the rest follows, and nothing is there twice.
    await a.connect(leavable(provider).provider);
    expect((await a.pass()).state).toBe("synced");
    expect(names(provider)).toEqual([0, 1, 2, 3, 4, 5].map((i) => `Lease ${i}.pdf`));
    expect(await faultsOf(a.p)).toEqual([]);
    a.p.docs.close();
  });

  it("tells the other phone what was changed in a document that was then deleted here, when it comes back", async () => {
    // (WebDAV, say: a file that was moved is another one there. Where files have ids, the deletion counts.)
    const provider = new MemoryProvider({ stableIds: false });
    const [a, b] = [await Device.make("iPhone", provider), await Device.make("Pixel", provider)];
    await a.use(async () => new Pages().save(a.p, "Lease", await folder(a.p)));
    for (const d of [a, b, a]) await d.pass();
    const id = (await a.p.rawRepo.listDocuments())[0]!.id;
    // Changed and thrown away here before anything was sent; moved to another folder there.
    await a.use(async () => {
      await a.p.docs.orderPages(id, [...(await a.p.docs.state(id)).pages.map((x) => x.key)].reverse());
      await a.p.docs.ensurePdf(id);
      await moveToTrash(id, a.p.deps);
    });
    await b.use(async () => void (await moveDocument(id, await folder(b.p, "finance_receipts"), b.p.deps)));
    for (const d of [b, a, a, b, a]) await d.pass();
    const seen = async (d: Device) => {
      current.disk = d.p.disk;
      return (await shelves(d.p)).map((s) => `${s.trashed ? "trash" : s.folder}/${s.file}: ${s.pages?.join(" ")}`);
    };
    expect(await seen(a)).toEqual(["Finance/Receipts/Lease.pdf: P2. P1."]);
    expect(await seen(b)).toEqual(await seen(a));
    a.p.docs.close();
    b.p.docs.close();
  });

  it("calls only a pass that got there the last one", async () => {
    const provider = new MemoryProvider();
    const a = await Device.make("iPhone", provider);
    const [monday, tuesday] = [new Date("2026-12-21T09:00:00Z"), new Date("2026-12-22T09:00:00Z")];
    let target = afterPass({ lastSyncAt: null as string | null, adopted: false }, await a.pass(), monday);
    expect(target).toEqual({ lastSyncAt: monday.toISOString(), adopted: true });
    provider.setOffline(true);
    target = afterPass(target, await a.pass(), tuesday);
    expect(target.lastSyncAt).toBe(monday.toISOString());
    provider.setOffline(false);
    expect(afterPass(target, await a.pass(), tuesday).lastSyncAt).toBe(tuesday.toISOString());
    a.p.docs.close();
  });

  it("sends a document that could not be read during the very first pass with a later one", async () => {
    const provider = new MemoryProvider();
    const a = await Device.make("iPhone", provider);
    // They were here before anything was connected: nothing is waiting to be sent.
    await a.use(async () => {
      for (const n of ["one", "two", "three"]) await new Pages(n).save(a.p, n, await folder(a.p));
    });
    for (const id of await a.p.dirty.list()) await a.p.dirty.handle(id, async () => true);
    a.p.disk.unreadable = "/documents/Library/Inbox/two.pdf";
    const report = await a.pass();
    expect(report.errors.join()).toContain("EIO");
    expect(names(provider)).toEqual(["one.pdf", "three.pdf"]);
    a.p.disk.unreadable = null;
    await a.restart();
    await a.pass();
    expect(names(provider)).toEqual(["one.pdf", "three.pdf", "two.pdf"]);
    a.p.docs.close();
  });

  it("sends an edit whose PDF could not be made at first, without waiting for the next start", async () => {
    const provider = new MemoryProvider();
    const a = await Device.make("iPhone", provider);
    await a.use(async () => new Pages().save(a.p, "Lease", await folder(a.p)));
    await a.pass();
    const id = (await a.p.rawRepo.listDocuments())[0]!.id;
    const there = async () => parsePdf(await provider.read(drive(provider)[0]!.path)).pages;
    const before = await there();
    a.p.engine.fail = new Error("out of memory");
    await a.use(async () => void (await a.p.docs.orderPages(id, [...(await a.p.docs.state(id)).pages.map((x) => x.key)].reverse())));
    a.p.engine.fail = null;
    // One pass finds it waiting and has it made, the next one takes it along.
    for (let i = 0; i < 2; i++) await a.pass();
    expect(await there()).toEqual([...before].reverse());
    expect(await faultsOf(a.p)).toEqual([]);
    a.p.docs.close();
  });

  it("keeps no copy of a file that came in half and is gone from the drive since then", async () => {
    const provider = new MemoryProvider();
    const a = await Device.make("iPhone", provider);
    await provider.write("/Freedomscan/Inbox/Lease.pdf", pdfBytes({ pages: ["one"], title: "Lease" }));
    const put = SqlSyncStore.prototype.put;
    SqlSyncStore.prototype.put = () => Promise.reject(new Error("SQLITE_IOERR"));
    try {
      await a.pass().catch(() => undefined);
    } finally {
      SqlSyncStore.prototype.put = put;
    }
    await provider.remove("/Freedomscan/Inbox/Lease.pdf");
    await a.restart();
    await a.pass();
    expect(await shelves(a.p)).toEqual([]);
    expect(await faultsOf(a.p)).toEqual([]);
    a.p.docs.close();
  });

  it("takes in a document whose name is too long for the phone", async () => {
    const provider = new MemoryProvider();
    const long = "租约".repeat(60);
    await provider.write(`/Freedomscan/Inbox/${long}.pdf`, pdfBytes({ pages: ["one"], title: long }));
    const a = await Device.make("iPhone", provider);
    for (let i = 0; i < 3; i++) expect((await a.pass()).errors).toEqual([]);
    const [doc, ...more] = await shelves(a.p);
    expect(more).toEqual([]);
    expect(doc!.file.length).toBeGreaterThan(60);
    expect(long.startsWith(doc!.file.replace(/…?\.pdf$/, "")), doc!.file).toBe(true);
    // The drive has the name it has here, and that is the end of it.
    expect(names(provider)).toEqual([doc!.file]);
    const before = provider.requests.length;
    await a.pass();
    expect(provider.requests.slice(before).filter((r) => /write|move|remove/.test(r.op))).toEqual([]);
    a.p.docs.close();
  });
});
