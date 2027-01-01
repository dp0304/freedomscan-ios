/** Basic mode promises to stay offline: every way out of the app is tried, and nobody may build another one. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allowNetwork, BasicModeError, reachable } from "../src/lib/network.ts";
import { defaultSettings, type AppSettings } from "../src/lib/settings.ts";

/** Whatever would really go out. Nobody answers. */
const out = vi.hoisted(() => ({ asked: [] as string[], go: (url: unknown): Promise<never> => (out.asked.push(String(url)), Promise.reject(new Error("network request failed"))) }));
vi.mock("expo/fetch", () => ({ fetch: out.go }));
vi.mock("expo-file-system", async () => {
  const m = await import("./helpers/expo-files.ts");
  return { ...m, File: Object.assign(m.File, { createDownloadTask: (url: string) => ({ downloadAsync: () => out.go(url) }), downloadFileAsync: out.go }), Paths: { ...m.Paths, availableDiskSpace: 1e12 } };
});
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-secure-store", () => ({ getItemAsync: async () => JSON.stringify({ baseUrl: "https://home.example.org", accessToken: "t" }), setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }));
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: {}, digest: async () => new ArrayBuffer(32), getRandomBytes: (n: number) => new Uint8Array(n) }));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: out.go }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) }, Platform: { OS: "android" } }));
vi.mock("../src/native/platform.ts", () => ({ deviceName: "test", platform: "android" }));
vi.stubEnv("EXPO_PUBLIC_GOOGLE_CLIENT_ID_ANDROID", "1-a.apps.googleusercontent.com");
vi.mock("../src/native/digest.ts", () => ({ fileHash: async () => "" }));
vi.mock("../src/native/engine/client.ts", () => ({ engine: { call: async () => ({ pages: [] }) } }));
vi.mock("../src/native/engine/index.ts", () => ({ engine: { call: async () => ({ pages: [] }) } }));
vi.mock("../src/native/server-reading.ts", () => ({ readerFor: () => null }));
vi.stubGlobal("fetch", out.go);

const { netFetch } = await import("../src/native/net.ts");
const { filePack, offlineModels } = await import("../src/native/models.ts");
const { requests } = await import("../src/native/requests.ts");
const { keepInTouch } = await import("../src/native/server-desk.ts");
const { openGoogle, withdrawGoogle } = await import("../src/native/google.ts");
const { buildProvider, serverFetch } = await import("../src/native/sync.ts");
const { requestTimeStamp } = await import("../src/native/tsa.ts");
const { findServer, serverCall } = await import("../src/lib/server/client.ts");

const home = { targetId: "home", kind: "self_hosted" as const, rootPath: "/Freedomscan", accountLabel: "", connectedAt: "", lastSyncAt: null, adopted: true };
const settings = (basicMode: boolean): AppSettings => {
  const s = defaultSettings(true);
  return { ...s, sync: home, onboarding: { ...s.onboarding, consent: basicMode ? "declined" : "agreed", basicMode } } as AppSettings;
};
offlineModels.register(filePack({ id: "m", group: "translate", label: "", desc: "", files: [{ name: "m.bin", bytes: 1, sha256: "", urls: ["https://models.example.org/m.bin"] }] }));

const WAYS: Record<string, () => Promise<unknown>> = {
  "an AI, or the news of a server": () => netFetch("https://ai.example.org/v1", {} as never),
  "finding a server": () => findServer(serverFetch, "home.example.org"),
  "a backup by WebDAV": () => buildProvider({ kind: "webdav", rootPath: "/Freedomscan" }, { url: "https://dav.example.org", username: "u", password: "p" }).list("/"),
  "a backup by S3": () => buildProvider({ kind: "s3", rootPath: "/Freedomscan" }, { endpoint: "https://s3.example.org", bucket: "b", accessKeyId: "k", secretAccessKey: "s" }).list("/"),
  "a backup in Google Drive": () => buildProvider({ targetId: "g", kind: "google_drive", rootPath: "/", google: { accountId: "1", folderId: "f" } }, { clientId: "c", refreshToken: "r" }).changes!(null),
  "Google's sign-in page": () => openGoogle(),
  "withdrawing Google's access": () => withdrawGoogle({ refreshToken: "r" }).then((told) => (told ? undefined : Promise.reject(new Error("not told")))),
  "a server's files": () => buildProvider(home, { baseUrl: "https://home.example.org", accessToken: "t" }).list("/"),
  "a time stamp": () => requestTimeStamp("https://tsa.example.org", "00".repeat(32)),
  "a model": () => offlineModels.fetch("m"),
  "a page from the server": async () => {
    requests.configure(home);
    await requests.pages(String(Math.random()));
  },
};

describe("basic mode", () => {
  beforeEach(() => {
    out.asked.length = 0;
  });

  it.each(Object.entries(WAYS))("%s: closed", async (_name, go) => {
    allowNetwork(false);
    await expect(go()).rejects.toBeInstanceOf(Error);
    expect(out.asked).toEqual([]);
    allowNetwork(true);
    await go().catch(() => undefined);
    expect(out.asked.length).toBeGreaterThan(0);
  });

  it("says why, to whoever tells the user", async () => {
    allowNetwork(false);
    await expect(netFetch("https://ai.example.org", {} as never)).rejects.toBeInstanceOf(BasicModeError);
    await expect(serverCall(serverFetch, "https://home.example.org", "GET /v1/me")).rejects.toBeInstanceOf(BasicModeError);
    await offlineModels.fetch("m").catch(() => undefined);
    expect(offlineModels.state("m")).toEqual({ kind: "absent", failed: "basic" });
    // Agreed meanwhile, and back on the same page.
    allowNetwork(true);
    expect(offlineModels.state("m")).toEqual({ kind: "absent" });
  });

  it("doesn't try a place that stays connected, and goes on with it after a yes", async () => {
    allowNetwork(false);
    expect(reachable(settings(true))).toBeNull();
    keepInTouch({ settings: settings(true), library: null, locale: "zh-Hans", region: "CN", t: (k: string) => k } as never)();
    await new Promise((r) => setTimeout(r, 20));
    expect(out.asked).toEqual([]);
    allowNetwork(true);
    expect(reachable(settings(false))).toEqual(home);
    const leave = keepInTouch({ settings: settings(false), library: null, locale: "zh-Hans", region: "CN", t: (k: string) => k } as never);
    await vi.waitFor(() => expect(out.asked.length).toBeGreaterThan(0));
    leave();
  });
});

describe("one door", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files = (dir: string, end: RegExp): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true, recursive: true })
      .filter((f) => f.isFile() && end.test(f.name))
      .map((f) => relative(root, join(f.parentPath, f.name)))
      .filter((f) => !f.includes("/build/"));
  /** Comments may speak of it. */
  const code = (f: string): string => readFileSync(join(root, f), "utf8").replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, "");

  it("leads to the network", () => {
    const KNOWN: Record<string, string> = {
      "src/native/net.ts": "the door",
      "src/lib/server/client.ts": "gets its fetch from whoever calls",
      "src/lib/google/oauth.ts": "gets its fetch from whoever calls",
      "src/lib/google/drive.ts": "gets its fetch from whoever calls",
      "src/ui/math-text.tsx": "a file of the app itself, by way of Metro while it is developed",
    };
    // (Not a method that is called so, and not the type.)
    const ways = /expo\/fetch|(?<![.\w])fetch\((?!\w+: \w+\))|(?<!typeof )(?:globalThis|window|global)\.fetch|downloadFileAsync|create(?:Download|Upload)Task|\buploadAsync|XMLHttpRequest|new (?:WebSocket|EventSource)\b|sendBeacon/;
    expect([...files("src", /\.tsx?$/), ...files("app", /\.tsx?$/)].filter((f) => ways.test(code(f))).sort()).toEqual(Object.keys(KNOWN).sort());
  });

  it("and the app's own native modules have none", () => {
    expect(files("modules", /\.(kt|java)$/).filter((f) => !f.includes("/src/test/") && /HttpURLConnection|HttpsURLConnection|OkHttp|openConnection\(|\bURL\(|\bSocket\(/.test(code(f)))).toEqual([]);
  });
});
