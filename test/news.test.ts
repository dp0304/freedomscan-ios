/** What the user's own server has to tell (`lib/server/news.ts`), how the phone keeps it, and the time zone it tells in return. */
import type { DocumentType } from "@freedomscan/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerError, tellTimeZone, type AiRequest, type ServerFetch } from "../src/lib/server/client.ts";
import { aimOf, linesOf, listNews, papersMeant, readNote, requestLocked, tellSeen, type Here, type NewsLine, type Paper, type ServerNote } from "../src/lib/server/news.ts";
import type { FolderRecord } from "../src/lib/library/types.ts";
import { libraryChanges } from "../src/lib/library/changes.ts";
import { defaultSettings, type SyncSettings } from "../src/lib/settings.ts";
import { news } from "../src/native/news.ts";
import { requests } from "../src/native/requests.ts";
import { keepInTouch } from "../src/native/server-desk.ts";

/** The app around it: the passes, whether it is in front, the server, and who reads its papers. */
const app = vi.hoisted(() => ({ running: false, heard: new Set<() => void>(), front: new Set<(s: string) => void>(), server: null as unknown, signedIn: true, reader: [] as string[] }));
vi.mock("react-native", () => ({ AppState: { addEventListener: (_: string, fn: (s: string) => void) => (app.front.add(fn), { remove: () => void app.front.delete(fn) }) } }));
vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("expo/fetch", () => ({ fetch: () => Promise.reject(new Error("no network here")) }));
vi.mock("../src/native/engine/index.ts", () => ({ engine: {} }));
// What it does has its own tests (`server-reading.test.ts`).
vi.mock("../src/native/server-reading.ts", () => ({ readerFor: (target: SyncSettings) => ({ look: async () => void app.reader.push(`looks at ${target.targetId}`), stop: () => void app.reader.push("stops") }) }));
vi.mock("../src/native/sync.ts", () => ({
  loadCredentials: async () => (app.signedIn ? { baseUrl: "https://s.example.com", accessToken: "fss_1", accountId: "acc" } : null),
  serverFetch: (...a: Parameters<ServerFetch>) => (app.server as { fetch: ServerFetch }).fetch(...a),
  syncController: {
    get: () => ({ running: app.running }),
    subscribe: (fn: () => void) => (app.heard.add(fn), () => app.heard.delete(fn)),
    // Two papers were given another id here.
    localIds: async (ids: readonly string[]) => new Map(ids.filter((id) => id.startsWith("s")).map((id) => [id, `local-${id}`])),
  },
}));

const login = { baseUrl: "https://s.example.com", accessToken: "fss_1", to: "muster@example.com", accountId: "acc" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const none = () => json({ error: { code: "not_found", message: "…" } }, 404);

const note = (id: string, kind: string, link?: string, more: object = {}) => ({ id, kind, title: `T ${id}`, body: `B ${id}`, channels: ["in_app"], createdAt: "2026-12-25T08:00:00.000Z", readAt: null, ...(link ? { link } : {}), ...more });
const read = (raw: object): ServerNote => readNote(raw)!;

/** A server with these answers; without one it knows nothing of the route. */
function serverWith(routes: Record<string, (body: never, path: string) => unknown>) {
  const asked: string[] = [];
  const told: unknown[] = [];
  const fetch: ServerFetch = async (url, init) => {
    const path = `${init.method} ${url.slice(login.baseUrl.length)}`;
    asked.push(path);
    const body = init.body ? (JSON.parse(String(init.body)) as never) : (undefined as never);
    if (body) told.push(body);
    const route = Object.keys(routes).find((r) => new RegExp(`^${r}$`).test(path));
    if (!route) return none();
    const said = routes[route]!(body, path);
    return said instanceof Response ? said : json(said);
  };
  return { fetch, asked, told };
}

const paper = (id: string, type: DocumentType = "contract", folderPath = "Work", trashedAt: string | null = null): Paper => ({ id, type, folderPath, updatedAt: "", versionNumber: 1, trashedAt });
const IDS = { id: "f", path: "IDs", systemKey: "ids" } as FolderRecord;
const here = (more: Partial<Here> = {}): Here => ({ baseUrl: login.baseUrl, papers: {}, folders: {}, own: [], lock: null, reviews: false, ...more });
const goOf = (n: object, h: Here) => linesOf([read(n)], h)[0]?.go;

describe("the news of a server", () => {
  it("takes what a server says, also a newer one, and leaves out what is no news", () => {
    expect(readNote(note("1", "some_new_kind", "/d/a"))).toEqual({ id: "1", kind: "some_new_kind", title: "T 1", body: "B 1", link: "/d/a", at: "2026-12-25T08:00:00.000Z", fresh: true });
    expect(readNote(note("1", "mail_failed", undefined, { readAt: "2026-12-25T09:00:00.000Z" }))).toMatchObject({ link: null, fresh: false });
    // Only pages of this server.
    for (const link of ["https://example.org/", "//example.org/x", "javascript:x"]) expect(readNote(note("1", "x", link))!.link, link).toBeNull();
    for (const raw of [null, "x", {}, { id: "1", title: "" }, { ...note("1", "x"), createdAt: "soon" }]) expect(readNote(raw)).toBeNull();
  });

  it("knows the pages the server's words lead to", () => {
    expect(aimOf("/d/0193%2Fa")).toEqual({ at: "document", id: "0193/a" });
    expect(aimOf("/documents?folder=f%201&x=1")).toEqual({ at: "folder", id: "f 1" });
    for (const page of ["/documents", "/reminders", "/links?tab=inbox", "/proposals/p1", "/settings/family", "/tools/mistake-book", "/d/"]) expect(aimOf(page), page).toEqual({ at: "page" });
    expect(aimOf(null)).toBeNull();
    expect(aimOf("/d/%E0%A4%A")).toEqual({ at: "document", id: "%E0%A4%A" });
  });

  it("understands the addresses of servers from before, which had no page for them", () => {
    const h = here({ papers: { s1: paper("local-s1") }, folders: { f1: "Rent/Jane" }, own: [{ path: "Rent/Jane" }] });
    expect(goOf(note("1", "x", "/documents/s1"), h)).toEqual({ to: "document", id: "local-s1" });
    expect(goOf(note("1", "inbox_submission", "/folders/f1"), h)).toEqual({ to: "folder", path: "Rent/Jane" });
    expect(goOf(note("1", "x", "/family"), h)).toEqual({ to: "web", url: "https://s.example.com/settings/family" });
    expect(goOf(note("1", "mistake_review", "/study/review"), h)).toEqual({ to: "web", url: "https://s.example.com/tools/mistake-book" });
    // The phone rings for this paper itself.
    expect(linesOf([read(note("1", "reminder_due", "/documents/s1"))], h)).toEqual([]);
    for (const page of ["/documents", "/documents?folder=f1", "/settings/family"]) expect(read(note("1", "x", page)).link).toBe(page);
  });

  it("leads to the paper and the folder on the phone, and to the server's page for the rest", () => {
    const h = here({ papers: { s1: paper("local-1"), s2: paper("local-2", "contract", "Work", "2026-12-24") }, folders: { f1: "家庭/保險", f2: "Só na rede" }, own: [{ path: "家庭/保險" }, { path: "Work" }] });
    expect(goOf(note("1", "mail_failed", "/d/s1"), h)).toEqual({ to: "document", id: "local-1" });
    expect(linesOf([read(note("1", "mail_failed", "/d/s1"))], h)[0]!.paper?.id).toBe("local-1");
    // Not on this phone.
    expect(goOf(note("1", "mail_failed", "/d/s9"), h)).toEqual({ to: "web", url: "https://s.example.com/d/s9" });
    // In the trash here, and so there: nothing to go to.
    expect(goOf(note("1", "mail_failed", "/d/s2"), h)).toBeNull();
    expect(goOf(note("1", "inbox_submission", "/documents?folder=f1"), h)).toEqual({ to: "folder", path: "家庭/保險" });
    // Spelled another way over there.
    expect(goOf(note("1", "inbox_submission", "/documents?folder=f1"), { ...h, folders: { f1: "WORK" } })).toEqual({ to: "folder", path: "Work" });
    expect(goOf(note("1", "family_new_document", "/documents?folder=f2"), h)).toEqual({ to: "web", url: "https://s.example.com/documents?folder=f2" });
    expect(goOf(note("1", "emergency_access_requested", "/settings/family"), h)).toEqual({ to: "web", url: "https://s.example.com/settings/family" });
    expect(goOf(note("1", "weekly"), h)).toBeNull();
  });

  it("doesn't say again what the phone says by itself", () => {
    const h = here({ papers: { s1: paper("local-1") } });
    const kinds = (list: object[], x = h) => linesOf(list.map(read), x).map((l) => l.id);
    // Its reminders ring by its own clock. One that belongs to no paper, or to a paper that isn't here, it doesn't know.
    expect(kinds([note("1", "reminder_due", "/d/s1"), note("2", "reminder_due", "/reminders"), note("3", "reminder_due", "/d/s9")])).toEqual(["2", "3"]);
    // What an AI asks for is there as a question.
    expect(kinds([note("1", "ai_write_request", "/proposals/p1"), note("2", "ai_connected", "/settings/ai")])).toEqual(["2"]);
    expect(kinds([note("1", "mistake_review", "/tools/mistake-book")])).toEqual(["1"]);
    expect(kinds([note("1", "mistake_review", "/tools/mistake-book")], { ...h, reviews: true })).toEqual([]);
  });

  it("shows nothing of what lies behind the lock of the ID wallet", () => {
    const list = [note("1", "mail_failed", "/d/s1"), note("2", "mail_failed", "/d/s2"), note("3", "mail_failed", "/d/s3"), note("4", "inbox_submission", "/documents?folder=f1"), note("5", "inbox_submission", "/documents?folder=f2"), note("6", "storage_almost_full", "/settings/storage")].map(read);
    const h = here({ papers: { s1: paper("a", "passport"), s2: paper("b", "contract", "IDs/林小明"), s3: paper("c") }, folders: { f1: "IDs/林小明", f2: "Work" }, own: [{ path: "IDs/林小明" }, { path: "Work" }] });
    const locked = (x: Here) => linesOf(list, x).filter((l) => l.locked).map((l) => l.id);
    expect(locked(h)).toEqual([]);
    expect(locked({ ...h, lock: { ids: IDS } })).toEqual(["1", "2", "4"]);
    // As long as nobody knows what they are about, they may be about a passport.
    expect(locked({ ...h, papers: {}, folders: {}, lock: { ids: null } })).toEqual(["1", "2", "3", "4", "5"]);
    const asks = (documentId: string | null) => requestLocked({ documentId }, { papers: h.papers, lock: { ids: IDS } });
    expect([asks("s1"), asks("s3"), asks("s9"), asks(null)]).toEqual([true, false, true, true]);
    expect(requestLocked({ documentId: "s1" }, h)).toBe(false);
  });

  it("asks for the papers that are meant only once", () => {
    const list = [note("1", "x", "/d/s1"), note("2", "x", "/d/s1"), note("3", "x", "/reminders")].map(read);
    expect(papersMeant(list, [{ documentId: "s2", resultId: "s3" }, { documentId: null, resultId: null }] as AiRequest[])).toEqual(["s1", "s2", "s3"]);
  });

  it("tells what was looked at, a hundred at a time, and to an older server one by one", async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `n${i}`);
    const now = serverWith({ "POST /v1/notifications/read": () => ({ ok: true }) });
    await tellSeen(now.fetch, login, ids);
    expect(now.told.map((b) => (b as { ids: string[] }).ids.length)).toEqual([100, 100, 30]);

    // It doesn't know the route for several, and one of them is gone there.
    const before = serverWith({ "POST /v1/notifications/n[02]/read": () => ({ ok: true }) });
    await tellSeen(before.fetch, login, ["n0", "n1", "n2"]);
    expect(before.asked).toEqual(["POST /v1/notifications/read", "POST /v1/notifications/n0/read", "POST /v1/notifications/n1/read", "POST /v1/notifications/n2/read"]);
    // Anything else is no reason to believe that it was told.
    await expect(tellSeen(serverWith({ "POST .*": () => json({ error: { code: "internal" } }, 500) }).fetch, login, ["n0"])).rejects.toBeInstanceOf(ServerError);
    await expect(listNews(serverWith({ "GET /v1/notifications": () => ({}) }).fetch, login)).rejects.toMatchObject({ trouble: "other" });
  });
});

describe("the time zone of the account", () => {
  const at = (account: object) => serverWith({ "GET /v1/me": () => ({ account }), "PATCH /v1/me": () => ({}) });
  it("is told to an account that has none yet", async () => {
    const s = at({ id: "acc", timeZone: null });
    await tellTimeZone(s.fetch, login, "Asia/Taipei");
    expect(s.asked).toEqual(["GET /v1/me", "PATCH /v1/me"]);
    expect(s.told).toEqual([{ timeZone: "Asia/Taipei" }]);
  });
  it("stays what somebody has chosen, and isn't told to a server that doesn't ask", async () => {
    for (const account of [{ timeZone: "Europe/Berlin" }, {}]) {
      const s = at(account);
      await tellTimeZone(s.fetch, login, "Asia/Taipei");
      expect(s.asked).toEqual(["GET /v1/me"]);
    }
    const s = at({ timeZone: null });
    await tellTimeZone(s.fetch, login, undefined);
    expect(s.asked).toEqual(["GET /v1/me"]);
  });
});

describe("the news on the phone", () => {
  const target = (targetId = "t1", kind = "self_hosted") => ({ targetId, kind }) as SyncSettings;
  const library = (docs: Record<string, Partial<Paper>> = {}, folders = ["Work", "IDs"]) =>
    ({
      repo: {
        getDocument: async (id: string) => (docs[id] ? { ...paper(id), ...docs[id] } : null),
        listFolders: async () => folders.map((path) => ({ path })),
        findFolderByKey: async () => IDS,
        countByType: async () => [],
      },
    }) as never;
  const FOLDERS = [{ id: "f1", path: "Work" }];
  let list: object[];
  let me: { timeZone?: string | null; locale?: string };
  /** What the app speaks. */
  let locale = "en";
  let s: ReturnType<typeof serverWith>;
  let end = (): void => undefined;
  const touch = (sync: SyncSettings | null, lib: never, walletLock: boolean) => keepInTouch({ settings: { ...defaultSettings(false), sync, walletLock }, library: lib, locale, region: "intl-us", t: (key: string) => key } as unknown as Parameters<typeof keepInTouch>[0]);
  const open = (...a: Parameters<typeof touch>) => void (end(), (end = touch(...a)));
  const lines = (): NewsLine[] | null => news.get().lines;
  const times = (route: string) => s.asked.filter((x) => x === route).length;
  const settled = () => vi.waitFor(() => expect(lines()).not.toBeNull());
  const pass = () => {
    for (const running of [true, false]) {
      app.running = running;
      for (const fn of [...app.heard]) fn();
    }
  };

  beforeEach(() => {
    list = [note("n1", "inbox_submission", "/documents?folder=f1"), note("n2", "ai_write_request", "/proposals/p1"), note("n3", "mail_failed", "/d/s1", { readAt: "2026-12-25T09:00:00.000Z" })];
    me = { timeZone: null };
    s = serverWith({
      "GET /v1/me": () => ({ account: me }),
      "PATCH /v1/me": (body: { timeZone: string }) => Object.assign(me, body),
      "GET /v1/notifications": () => list,
      "GET /v1/folders": () => FOLDERS,
      "GET /v1/proposals": () => [{ id: "p1", summary: "Claude wants to rename …", createdAt: "2026-12-25T08:00:00.000Z", status: "pending", documentId: "s2", payload: null }],
      "POST /v1/notifications/read": ({ ids }: { ids: string[] }) => {
        list = list.map((n) => (ids.includes((n as ServerNote).id) ? { ...n, readAt: "2026-12-25T10:00:00.000Z" } : n));
        return { ok: true };
      },
    });
    app.server = s;
    app.signedIn = true;
  });
  afterEach(() => {
    end();
    end = () => undefined;
    locale = "en";
    touch(null, null as never, false)();
    vi.useRealTimers();
  });

  it("is asked for at once, when the app comes to the front and after every pass; the time zone is told once", async () => {
    open(target(), library({ "local-s1": {} }), false);
    await settled();
    expect(lines()!.map((l) => [l.id, l.fresh, l.go])).toEqual([
      ["n1", true, { to: "folder", path: "Work" }],
      ["n3", false, { to: "document", id: "local-s1" }],
    ]);
    // What the AI asks for is known by its paper here, too.
    await vi.waitFor(() => expect(Object.keys(news.get().papers)).toEqual(["s1"]));
    await vi.waitFor(() => expect(me.timeZone).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone));
    for (const fn of app.front) fn("background");
    expect(times("GET /v1/notifications")).toBe(1);
    for (const fn of app.front) fn("active");
    await vi.waitFor(() => expect(times("GET /v1/notifications")).toBe(2));
    pass();
    await vi.waitFor(() => expect(times("GET /v1/notifications")).toBe(3));
    expect([times("GET /v1/me"), times("PATCH /v1/me")]).toEqual([1, 1]);
    // Another kind of place has no news.
    open(target("t2", "webdav"), library(), false);
    pass();
    await new Promise((r) => setTimeout(r, 20));
    expect(times("GET /v1/notifications")).toBe(3);
    expect(lines()).toBeNull();
  });

  it("tells the language somebody picks in the app, once, also when the server was away just then", async () => {
    me = { timeZone: "Europe/Berlin", locale: "zh-Hant" };
    const languages = () => s.told.filter((b) => (b as object | null) && "locale" in (b as object));
    open(target(), library(), false);
    await vi.waitFor(() => expect(times("GET /v1/me")).toBe(1));
    // The account may have been made in the browser: its language is as good as the one of this phone.
    expect(languages()).toEqual([]);
    const { fetch } = s;
    s.fetch = async () => Promise.reject(new Error("fetch failed"));
    locale = "zh-Hans";
    open(target(), library(), false);
    await vi.waitFor(() => expect(news.get().error).toMatchObject({ trouble: "offline" }));
    s.fetch = fetch;
    pass();
    await vi.waitFor(() => expect(me.locale).toBe("zh-Hans"));
    // The lock of the wallet is another reason to begin anew, and none to say it again.
    open(target(), library(), true);
    await vi.waitFor(() => expect(times("GET /v1/me")).toBe(3));
    expect(languages()).toEqual([{ locale: "zh-Hans" }]);
  });

  it("asks a server that doesn't know the language only once, and keeps a choice made without a server to itself", async () => {
    s = serverWith({ "GET /v1/me": () => ({ account: me }), "PATCH /v1/me": () => json({ error: { code: "validation", message: "…" } }, 400), "GET /v1/notifications": () => list, "GET /v1/folders": () => FOLDERS, "GET /v1/proposals": () => [] });
    app.server = s;
    me = { timeZone: "Europe/Berlin" };
    open(target(), library(), false);
    await vi.waitFor(() => expect(times("GET /v1/me")).toBe(1));
    locale = "ja";
    open(target(), library(), false);
    await vi.waitFor(() => expect(times("PATCH /v1/me")).toBe(1));
    await vi.waitFor(() => expect(times("GET /v1/me")).toBe(2));
    pass();
    await new Promise((r) => setTimeout(r, 20));
    expect(times("PATCH /v1/me")).toBe(1);
    open(null, library(), false);
    locale = "en";
    open(null, library(), false);
    open(target(), library(), false);
    await vi.waitFor(() => expect(times("GET /v1/me")).toBe(3));
    expect(times("PATCH /v1/me")).toBe(1);
  });

  it("reads what waits there when a pass has brought it, and stops with the connection", async () => {
    app.reader = [];
    open(target(), library(), false);
    await settled();
    expect(app.reader).toEqual([]);
    pass();
    expect(app.reader).toEqual(["looks at t1"]);
    open(null, library(), false);
    pass();
    expect(app.reader).toEqual(["looks at t1", "stops"]);
    // Another kind of place has no papers to read.
    open(target("t2", "webdav"), library(), false);
    pass();
    expect(app.reader).toHaveLength(2);
  });

  it("tells the time zone again when the server was away", async () => {
    const { fetch } = s;
    s.fetch = async () => Promise.reject(new Error("no network"));
    open(target(), library(), false);
    await vi.waitFor(() => expect(news.get().error).toMatchObject({ trouble: "offline" }));
    s.fetch = fetch;
    for (const fn of app.front) fn("active");
    await vi.waitFor(() => expect(me.timeZone).toBeTypeOf("string"));
    await settled();
    expect(news.get().error).toBeNull();
  });

  it("is no news any more once somebody has looked, here and there", async () => {
    open(target(), library(), false);
    await settled();
    let answer = (): void => undefined;
    const slow = new Promise<void>((r) => (answer = r));
    const { fetch } = s;
    // This answer was on its way when somebody looked.
    s.fetch = async (...a) => {
      const said = await fetch(...a);
      if (a[0].endsWith("/v1/notifications")) await slow;
      return said;
    };
    const looking = news.look();
    await vi.waitFor(() => expect(times("GET /v1/notifications")).toBe(2));
    news.saw(["n1", "n3", "gone"]);
    news.sawRequests();
    expect(lines()!.some((l) => l.fresh)).toBe(false);
    answer();
    await looking;
    expect(lines()!.some((l) => l.fresh)).toBe(false);
    // Both together, in one go.
    await vi.waitFor(() => expect(s.told.filter((b) => (b as { ids?: string[] }).ids)).toEqual([{ ids: ["n1", "n2"] }]));
    news.saw(["n1"]);
    // More has come into the same folder.
    list = [note("n1", "family_new_document", "/documents?folder=f1", { createdAt: "2026-12-25T11:00:00.000Z" })];
    s.fetch = fetch;
    await news.look();
    expect(lines()!.map((l) => [l.id, l.fresh])).toEqual([["n1", true]]);
  });

  it("tells it later when nobody answers", async () => {
    open(target(), library(), false);
    await settled();
    const { fetch } = s;
    s.fetch = async () => Promise.reject(new Error("no network"));
    news.saw(["n1"]);
    await new Promise((r) => setTimeout(r, 350));
    expect(lines()!.some((l) => l.fresh)).toBe(false);
    s.fetch = fetch;
    await news.look();
    expect(s.told).toContainEqual({ ids: ["n1"] });
    expect(s.asked.indexOf("POST /v1/notifications/read")).toBeLessThan(s.asked.lastIndexOf("GET /v1/notifications"));
  });

  it("counts everything as locked until it is known what lies behind the lock", async () => {
    // The folder of the IDs is only found after a while.
    list = [note("n1", "inbox_submission", "/documents?folder=f1"), note("n3", "mail_failed", "/d/s1")];
    open(target(), library({ "local-s1": { type: "passport" }, "local-s2": {} }), true);
    expect(news.get().lock).toEqual({ ids: null });
    expect(requestLocked({ documentId: "s2" }, news.get())).toBe(true);
    await settled();
    expect(lines()!.map((l) => [l.id, l.locked])).toEqual([["n1", false], ["n3", true]]);
    await vi.waitFor(() => expect(requestLocked({ documentId: "s2" }, news.get())).toBe(false));
    // The lock was taken away.
    open(target(), library({ "local-s1": { type: "passport" } }), false);
    await settled();
    expect(lines()!.some((l) => l.locked)).toBe(false);
    expect(news.get().lock).toBeNull();
  });

  it("follows the library: a paper that has come in is opened here from then on", async () => {
    const docs: Record<string, Partial<Paper>> = {};
    open(target(), library(docs), false);
    await settled();
    expect(lines()![1]!.go).toEqual({ to: "web", url: "https://s.example.com/d/s1" });
    docs["local-s1"] = {};
    const before = lines();
    libraryChanges.tell();
    await vi.waitFor(() => expect(lines()![1]!.go).toEqual({ to: "document", id: "local-s1" }), 3000);
    // Rows that stayed the same are not drawn again.
    expect(lines()![0]).toBe(before![0]);
  });

  it("forgets everything with the connection, also what is still on its way", async () => {
    open(target(), library(), false);
    await settled();
    await vi.waitFor(() => expect(requests.get().list).toHaveLength(1));
    const { fetch } = s;
    let answer = (): void => undefined;
    const slow = new Promise<void>((r) => (answer = r));
    s.fetch = async (...a) => (await slow, fetch(...a));
    const looking = [news.look(), requests.look()];
    open(null, library(), false);
    expect([lines(), requests.get().list, Object.keys(news.get().papers)]).toEqual([null, null, []]);
    answer();
    await Promise.all(looking);
    await new Promise((r) => setTimeout(r, 20));
    expect([lines(), requests.get().list, news.get().error]).toEqual([null, null, null]);
    pass();
    for (const fn of app.front) fn("active");
    await new Promise((r) => setTimeout(r, 20));
    expect(times("GET /v1/notifications")).toBe(2);
  });
});
