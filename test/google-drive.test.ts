/** The library in a Google Drive, pass by pass. Nothing of it may be lost, whatever Google stops showing to the app. */
import { LIBRARY_GONE, SyncEngine, type SyncReport } from "@freedomscan/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { folderIsThere, folderProvider, openFolder, placeOf } from "../src/lib/google/drive.ts";
import { GoogleSession } from "../src/lib/google/session.ts";
import { moveDocument, moveToTrash, renameDocument } from "../src/lib/library/documents.ts";
import { libraryView, syncPass } from "../src/lib/sync/bridge.ts";
import { comeBack } from "../src/lib/sync/come-back.ts";
import { SqlSyncStore } from "../src/lib/sync/store.ts";
import { pdfOnly } from "../src/lib/sync/targets.ts";
import { parsePdf } from "./helpers/docs.ts";
import { phone as current } from "./helpers/expo-files.ts";
import { CLIENT, FakeGoogle } from "./helpers/google.ts";
import { folder, scan } from "./helpers/histories.ts";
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
  private at = (target: string) => new SqlSyncStore(this.p.sql, this.p.files, target, libraryView(this.p.rawRepo, this.p.files));
  private left: { folderId: string; targetId: string } | null = null;
  /** "Stop syncing". */
  async stop(): Promise<void> {
    current.disk = this.p.disk;
    await this.store.rest();
    this.left = { folderId: this.folderId, targetId: this.target };
  }
  noted = async () => (await this.store.all()).map((r) => r.documentId);
  /** The app was ended between fetching a file and taking it over. */
  async halfArrived(title: string, body: string): Promise<void> {
    current.disk = this.p.disk;
    const { id } = (await this.p.rawRepo.listDocuments()).find((d) => d.title === title)!;
    await this.store.writeFile(id, new TextEncoder().encode(body));
    await this.store.put({ ...(await this.store.get(id))!, contentHash: "newer", baseHash: "newer" });
  }
  /** Something the user does in the app with the document of this name. */
  async change(title: string, how: (id: string, p: Phone) => Promise<unknown>): Promise<void> {
    current.disk = this.p.disk;
    await how((await this.p.rawRepo.listDocuments()).find((d) => d.title === title)!.id, this.p);
    await this.p.quiet();
  }
  /** As the sign-in screen does it: a new place, or (`again`) the same one with a new token. */
  async connect(again = false): Promise<void> {
    current.disk = this.p.disk;
    const session = new GoogleSession(this.g.fetch, { clientId: CLIENT, refreshToken: this.g.lastingToken() });
    if (!again) {
      const target = `t${Math.random()}`;
      const place = await placeOf(session.fetch, this.left ?? undefined, "Freedomscan");
      if (place.again) await comeBack(this.at(place.again.targetId), this.at(target), folderProvider(session.fetch, place.folderId), this.p.rawRepo);
      if (this.left) await this.at(this.left.targetId).clear();
      [this.folderId, this.target, this.left, this.adopted] = [place.folderId, target, null, false];
    }
    this.store = await this.at(this.target).init();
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

  const rename = (to: string) => (id: string, p: Phone) => renameDocument(id, to, to, p.deps);
  const trash = (id: string, p: Phone) => moveToTrash(id, p.deps);

  it("stopped on one phone: the other goes on, and here nothing changes", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.pass();
    const b = await Device.make("B", g);
    await b.pass();
    await a.stop();
    await b.scan("Two");
    g.endShortTokens();
    expect((await b.pass()).state).toBe("synced");
    expect([await a.titles(), await a.titles(true), g.pdfs(b.folderId).length]).toEqual([["One"], [], 2]);
  });

  it("connected again: the same folder under whatever name, and at rest not one file is written", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    for (const name of ["One", "Two", "Three"]) await a.scan(name);
    await a.pass();
    await a.change("One", rename("Uno"));
    await a.change("Two", async (id, p) => moveDocument(id, await folder(p, "finance_receipts"), p.deps));
    await a.pass();
    await a.pass();
    const [home, shelf] = [a.folderId, g.pdfs(a.folderId)];
    await a.stop();
    g.items.get(home)!.name = "Papers";
    const before = g.asked.length;
    await a.connect();
    for (let i = 0; i < 2; i++) expect(await a.pass()).toMatchObject({ state: "synced", errors: [], conflicts: 0, uploaded: 0 });
    expect([a.folderId, g.folders().length, g.pdfs(home)]).toEqual([home, 1, shelf]);
    expect([await a.titles(), await a.titles(true)]).toEqual([["Three", "Two", "Uno"], []]);
    expect(g.asked.slice(before).filter((x) => x.method !== "GET" && !x.form)).toEqual([]);
  });

  it("changed on one side while it was stopped: that comes along, without a second copy", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    for (const name of ["Here", "There", "Moved"]) await a.scan(name);
    await a.pass();
    const b = await Device.make("B", g);
    await b.pass();
    await a.stop();
    await a.change("Here", rename("Here 2"));
    await a.change("Moved", async (id, p) => moveDocument(id, await folder(p, "finance_receipts"), p.deps));
    await a.scan("New here");
    await b.change("There", rename("There 2"));
    await b.scan("New there");
    await b.pass();
    await a.connect();
    for (let i = 0; i < 2; i++) expect(await a.pass()).toMatchObject({ errors: [], conflicts: 0 });
    await b.pass();
    const all = ["Here 2", "Moved", "New here", "New there", "There 2"];
    expect([await a.titles(), await b.titles(), g.pdfs(a.folderId).length]).toEqual([all, all, 5]);
    expect([await a.titles(true), await b.titles(true)]).toEqual([[], []]);
  });

  it("changed on both sides while it was stopped: both are kept", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.pass();
    const b = await Device.make("B", g);
    await b.pass();
    await a.stop();
    await a.change("One", rename("Mine"));
    await b.change("One", rename("Yours"));
    await b.pass();
    await a.connect();
    await a.pass();
    expect([(await a.titles()).length, await a.titles(true)]).toEqual([2, []]);
  });

  it("missing on one side while it was stopped is no order to delete the other: it comes back", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    for (const name of ["Binned here", "Gone here", "Binned in Drive", "Binned by B", "Stays"]) await a.scan(name);
    await a.pass();
    const b = await Device.make("B", g);
    await b.pass();
    await a.stop();
    await a.change("Binned here", trash);
    await a.change("Gone here", async (id, p) => (await trash(id, p), p.repo.deleteDocument(id)));
    g.trash([...g.items.values()].find((i) => i.name === "Binned in Drive.pdf")!.id);
    await b.change("Binned by B", trash);
    await b.pass();
    await a.connect();
    for (let i = 0; i < 3; i++) expect(await a.pass()).toMatchObject({ errors: [], conflicts: 0 });
    const all = ["Binned by B", "Binned here", "Binned in Drive", "Gone here", "Stays"];
    expect([await a.titles(), await a.titles(true)]).toEqual([all, []]);
    expect(g.pdfs(a.folderId).map((n) => n.replace(/^.*\/|\.pdf$/g, "")).sort()).toEqual(all);
    // From now on a deletion is one again.
    await a.change("Stays", trash);
    await a.pass();
    expect(g.pdfs(a.folderId)).toHaveLength(4);
  });

  it("connected again after the access was withdrawn, or the folder deleted: a new folder, with everything that is here", async () => {
    for (const gone of [(g: FakeGoogle) => g.withdraw(), (g: FakeGoogle, id: string) => g.trash(id)]) {
      const g = new FakeGoogle();
      const a = await Device.make("A", g);
      await a.scan("One");
      await a.pass();
      const old = a.folderId;
      await a.stop();
      gone(g, old);
      await a.connect();
      expect(a.folderId).not.toBe(old);
      expect(await a.pass()).toMatchObject({ state: "synced", errors: [] });
      expect([await a.titles(), await a.titles(true), g.pdfs(a.folderId)]).toEqual([["One"], [], ["Inbox/One.pdf"]]);
    }
  });

  it("stopped while a file had come in and was not taken over yet: it is fetched again, and nothing older is sent over it", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.pass();
    await a.halfArrived("One", "a newer one");
    await a.stop();
    expect(await a.noted()).toEqual([]);
  });

  it("no network while connecting again: nothing is forgotten, and the next try goes on there", async () => {
    const g = new FakeGoogle();
    const a = await Device.make("A", g);
    await a.scan("One");
    await a.pass();
    await a.change("One", rename("Uno"));
    await a.pass();
    const home = a.folderId;
    await a.stop();
    g.offline = true;
    await expect(a.connect()).rejects.toThrow();
    g.offline = false;
    await a.connect();
    expect(await a.pass()).toMatchObject({ state: "synced", conflicts: 0 });
    expect([a.folderId, await a.titles()]).toEqual([home, ["Uno"]]);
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
