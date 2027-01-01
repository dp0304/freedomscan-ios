/** The library in a Google Drive, pass by pass. Nothing of it may be lost, whatever Google stops showing to the app. */
import { LIBRARY_GONE, SyncEngine, type SyncReport } from "@freedomscan/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { folderIsThere, folderProvider, openFolder } from "../src/lib/google/drive.ts";
import { GoogleSession } from "../src/lib/google/session.ts";
import { libraryView, syncPass } from "../src/lib/sync/bridge.ts";
import { SqlSyncStore } from "../src/lib/sync/store.ts";
import { pdfOnly } from "../src/lib/sync/targets.ts";
import { parsePdf } from "./helpers/docs.ts";
import { phone as current } from "./helpers/expo-files.ts";
import { CLIENT, FakeGoogle } from "./helpers/google.ts";
import { scan } from "./helpers/histories.ts";
import { newPhone, shelves, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));

const sha = async (b: Uint8Array) => `fnv:${b.reduce((h, x) => Math.imul(h ^ x, 16777619) >>> 0, 2166136261).toString(16)}:${b.length}`;
const metaIn = (pdf: Uint8Array) => {
  try {
    return parsePdf(pdf).meta ?? null;
  } catch {
    return null;
  }
};
const open: Phone[] = [];
afterEach(() => open.splice(0).forEach((p) => p.docs.close()));

class Device {
  adopted = false;
  target = "t1";
  folderId = "";
  private store!: SqlSyncStore;
  private engine!: SyncEngine;
  private constructor(readonly name: string, readonly g: FakeGoogle, readonly p: Phone) {}
  static async make(name: string, g: FakeGoogle): Promise<Device> {
    const d = new Device(name, g, await newPhone());
    open.push(d.p);
    await d.connect();
    return d;
  }
  /** As the sign-in screen does it: a new place, or (`again`) the same one with a new token. */
  async connect(again = false): Promise<void> {
    current.disk = this.p.disk;
    const session = new GoogleSession(this.g.fetch, { clientId: CLIENT, refreshToken: this.g.lastingToken() });
    if (!again) {
      this.folderId = await openFolder(session.fetch, "Freedomscan");
      this.target = `t${Math.random()}`;
      this.adopted = false;
    }
    this.store = await new SqlSyncStore(this.p.sql, this.p.files, this.target, libraryView(this.p.rawRepo, this.p.files)).init();
    this.engine = new SyncEngine({ provider: folderProvider(session.fetch, this.folderId), local: this.store, root: "/", deviceName: this.name, readDocumentId: async (b) => metaIn(b)?.id ?? null, hash: sha, importFilter: pdfOnly });
  }
  async scan(title: string): Promise<void> {
    current.disk = this.p.disk;
    await scan(this.p, title, [`${title}.`]);
    await this.p.quiet();
  }
  async pass(): Promise<SyncReport> {
    current.disk = this.p.disk;
    const { p } = this;
    const r = await syncPass({ store: this.store, repo: p.rawRepo, files: p.files, dirty: p.dirty, hash: sha, readMeta: async (b) => metaIn(b), region: "intl-us", deviceName: this.name, samePages: async () => false, onReplaced: (id, as) => p.docs.newPdf(id, as), onUnfinished: p.docs.outdated }, this.engine, { adoptAll: !this.adopted });
    if (r.state !== "failed" && r.state !== "offline") this.adopted = true;
    await p.quiet();
    return r;
  }
  async titles(trashed = false): Promise<string[]> {
    current.disk = this.p.disk;
    return (await shelves(this.p)).filter((s) => s.trashed === trashed).map((s) => s.title).sort();
  }
  waiting = async () => (await this.store.all()).filter((r) => r.syncState !== "synced").length;
}

describe("the library in Google Drive", () => {
  it("is found by a second phone with the same account, and both keep up with each other", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("Lease");
    await a.scan("It's 50% \\ off");
    expect((await a.pass()).errors).toEqual([]);
    const b = await Device.make("B", g);
    expect(b.folderId).toBe(a.folderId);
    await b.scan("Receipt");
    expect((await b.pass()).errors).toEqual([]);
    await a.pass();
    expect(await a.titles()).toEqual(["It's 50% \\ off", "Lease", "Receipt"]);
    expect(await b.titles()).toEqual(await a.titles());
    expect(g.folders().map((f) => f.name)).toEqual(["Freedomscan"]);
    expect(g.pdfs(a.folderId)).toHaveLength(3);
    // Not once asks for what Google would not show: the drive's own root.
    expect(g.asked.filter((x) => x.url.includes("/files/root"))).toEqual([]);
    // And at rest nothing is written.
    const before = g.asked.length;
    await a.pass();
    expect(g.asked.slice(before).filter((x) => x.method !== "GET")).toEqual([]);
  });

  it("goes on by itself when an hour is over, and follows a folder that was renamed", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.pass();
    g.endShortTokens();
    g.items.get(a.folderId)!.name = "Papers";
    await a.scan("Two");
    const r = await a.pass();
    expect([r.state, r.errors]).toEqual(["synced", []]);
    expect(g.pdfs(a.folderId)).toHaveLength(2);
    expect(g.folders()).toHaveLength(1);
  });

  it("deleted there: into the trash here, as with every other place", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.scan("Two");
    await a.pass();
    await a.pass();
    const at = (name: string) => [...g.items.values()].find((i) => i.name === name)!.id;
    g.trash(at("One.pdf"));
    await a.pass();
    expect([await a.titles(), await a.titles(true)]).toEqual([["Two"], ["One"]]);
    // Right after it was sent, the list of changes doesn't tell: the next start of the app does, with a whole list.
    await a.scan("Three");
    await a.pass();
    g.trash(at("Three.pdf"));
    await a.connect(true);
    await a.pass();
    expect([await a.titles(), await a.titles(true)]).toEqual([["Two"], ["One", "Three"]]);
  });

  it("access withdrawn: says so, keeps what waits, and sends it after signing in again", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.pass();
    g.endShortTokens();
    g.tokenSays = { status: 400, error: "invalid_grant" };
    await a.scan("Two");
    const r = await a.pass();
    expect(r.state).toBe("failed");
    expect(r.events.find((e) => e.type === "auth_expired")?.detail).toMatch(/HTTP 401/);
    expect(await a.titles()).toEqual(["One", "Two"]);
    expect(await a.waiting()).toBeGreaterThan(0);
    g.tokenSays = null;
    await a.connect(true);
    expect((await a.pass()).state).toBe("synced");
    expect([await a.waiting(), g.pdfs(a.folderId).length]).toEqual([0, 2]);
  });

  it("no network while the token is renewed is no end of the sign-in", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    g.offline = true;
    const r = await a.pass();
    expect(r.state).toBe("offline");
    expect(r.events.some((e) => e.type === "auth_expired")).toBe(false);
    g.offline = false;
    expect((await a.pass()).state).toBe("synced");
  });

  it("access given again, and Google shows nothing from before: nothing here is touched, and nothing is sent on top", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.scan("Two");
    await a.pass();
    g.withdraw();
    await a.connect(true);
    for (let i = 0; i < 2; i++) expect((await a.pass()).errors).toEqual([LIBRARY_GONE]);
    expect([await a.titles(), await a.titles(true)]).toEqual([["One", "Two"], []]);
    expect(g.folders()).toHaveLength(1);
    // "New folder": everything is sent again.
    await a.connect();
    expect((await a.pass()).state).toBe("synced");
    expect(g.pdfs(a.folderId)).toEqual(expect.arrayContaining([expect.stringMatching(/One\.pdf$/), expect.stringMatching(/Two\.pdf$/)]));
  });

  it("and another phone has begun a folder of the same name meanwhile: it is not taken for the old one", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    const b = await Device.make("B", g);
    await a.scan("Only on both");
    await a.scan("Lease");
    await a.pass();
    await b.pass();
    // B stops syncing, which ends the access of both, and begins anew with half of it.
    g.withdraw();
    await b.connect();
    expect(b.folderId).not.toBe(a.folderId);
    expect(g.folders().map((f) => f.name)).toEqual(["Freedomscan", "Freedomscan"]);
    await a.connect(true);
    expect((await a.pass()).errors).toEqual([LIBRARY_GONE]);
    expect([await a.titles(), await a.titles(true)]).toEqual([["Lease", "Only on both"], []]);
  });

  it("the folder thrown away in Google Drive is no order to delete everything here", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.pass();
    g.trash(a.folderId);
    expect((await a.pass()).errors).toEqual([LIBRARY_GONE]);
    expect([await a.titles(), await a.titles(true)]).toEqual([["One"], []]);
  });

  it("tells a folder that is gone from a question that got no answer", async () => {
    const g = new FakeGoogle();
    const s = new GoogleSession(g.fetch, { clientId: CLIENT, refreshToken: g.lastingToken() });
    const id = await openFolder(s.fetch, "Freedomscan");
    expect(await folderIsThere(s.fetch, id)).toBe(true);
    g.offline = true;
    await expect(folderIsThere(s.fetch, id)).rejects.toThrow();
    g.offline = false;
    g.trash(id);
    expect(await folderIsThere(s.fetch, id)).toBe(false);
    expect(await openFolder(s.fetch, "Freedomscan")).not.toBe(id);
  });
});
