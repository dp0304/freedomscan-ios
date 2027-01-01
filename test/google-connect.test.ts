/** Signing in on the phone, from the button to the key store: cancelled, answered late, without an ID, and ended again. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base64url, GoogleError } from "../src/lib/google/oauth.ts";
import { leftPlace } from "../src/lib/google/left.ts";
import { allowNetwork } from "../src/lib/network.ts";
import { defaultSettings, parseSettings } from "../src/lib/settings.ts";
import { accountLabel, syncRootPath, wayBack } from "../src/lib/sync/targets.ts";
import { CLIENT, FakeGoogle } from "./helpers/google.ts";

const phone = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
  keys: new Map<string, string>(),
  opened: [] as string[],
  /** What happens in the browser. */
  browse: async (_url: string): Promise<unknown> => ({ type: "opened" }),
  app: new Set<(s: string) => void>(),
  net: (async () => new Response("")) as (...a: never[]) => Promise<Response>,
  name: "app.freedomscan.dev",
}));
vi.mock("expo/fetch", () => ({ fetch: (...a: never[]) => phone.net(...a) }));
vi.stubGlobal("fetch", (...a: never[]) => phone.net(...a));
vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => ({ packageName: phone.name }) }));
vi.mock("expo-router", () => ({ router: {} }));
vi.mock("expo-secure-store", () => ({ getItemAsync: async (k: string) => phone.keys.get(k) ?? null, setItemAsync: async (k: string, v: string) => void phone.keys.set(k, v), deleteItemAsync: async (k: string) => void phone.keys.delete(k) }));
vi.mock("expo-crypto", async () => {
  const { createHash, randomBytes } = await import("node:crypto");
  return { CryptoDigestAlgorithm: { SHA256: "sha256" }, digest: async (_: string, b: Uint8Array) => new Uint8Array(createHash("sha256").update(b).digest()).buffer, getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) };
});
vi.mock("expo-web-browser", () => ({
  openBrowserAsync: async (url: string) => (phone.opened.push(url), phone.browse(url)),
  openAuthSessionAsync: async (url: string) => (phone.opened.push(url), phone.browse(url)),
}));
vi.mock("react-native", () => ({ AppState: { addEventListener: (_: string, fn: (s: string) => void) => (phone.app.add(fn), { remove: () => phone.app.delete(fn) }) }, Platform: { OS: "android" } }));
vi.mock("../src/native/platform.ts", () => ({ deviceName: "test", get platform() { return phone.os; } }));
vi.mock("../src/native/digest.ts", () => ({ fileHash: async () => "" }));
vi.mock("../src/native/engine/client.ts", () => ({ engine: {} }));

let g: FakeGoogle;
const goTo = (state: string) => [...phone.app].forEach((fn) => fn(state));
/** In front of the browser and back again. */
const lookAway = () => setTimeout(() => (goTo("background"), goTo("active")), 1);
const app = async (env: Record<string, string> = { ANDROID_DEV: CLIENT, IOS: CLIENT }) => {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const k of ["ANDROID", "ANDROID_DEV", "IOS"]) vi.stubEnv(`EXPO_PUBLIC_GOOGLE_CLIENT_ID_${k}`, env[k] ?? "");
  (await import("../src/lib/network.ts")).allowNetwork(true);
  return { ...(await import("../src/native/google.ts")), ...(await import("../src/native/sync.ts")) };
};
/** Google's page, allowed: the address it sends the browser to. */
const allow = (url: string, code = "code"): string => {
  const q = new URL(url).searchParams;
  g.codes.set(code, q.get("code_challenge")!);
  return `${q.get("redirect_uri")}?state=${q.get("state")}&code=${code}&scope=${encodeURIComponent(g.scope)}`;
};
const trouble = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e as GoogleError).trouble ?? String(e));

beforeEach(() => {
  g = new FakeGoogle();
  phone.net = g.fetch as never;
  phone.os = "android";
  phone.keys.clear();
  phone.opened.length = 0;
  phone.app.clear();
  phone.browse = async () => ({ type: "opened" });
  allowNetwork(true);
});

describe("signing in on the phone", () => {
  it("Android: out to the browser, back by the app's own address, and only the lasting token is kept", async () => {
    const a = await app();
    const heard: string[] = [];
    a.onGoogleAnswer(() => heard.push(a.takeGoogleAnswer()!));
    phone.browse = async (url) => {
      lookAway();
      setTimeout(() => a.googleAnswered(allow(url)), 20);
      return { type: "opened" };
    };
    await a.openGoogle();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^app\.freedomscan\.dev:\/oauth2redirect\?/);
    const login = await a.finishGoogle(heard[0]!);
    expect(login).toMatchObject({ accountId: "0815", email: "anna@example.com", keys: { clientId: CLIENT } });
    // The verifier is gone with the code it was for, and the same address is worth nothing any more.
    expect([...phone.keys]).toEqual([]);
    expect(await trouble(a.finishGoogle(heard[0]!))).toBe("stale");
    await a.saveCredentials("t1", { ...login.keys });
    expect(JSON.parse(phone.keys.get("freedomscan.sync.t1")!)).toEqual({ clientId: CLIENT, refreshToken: expect.stringMatching(/^lasting/) });
  });

  it("iPhone: the system's own window hands the address over", async () => {
    phone.os = "ios";
    const a = await app();
    phone.browse = async (url) => ({ type: "success", url: allow(url) });
    await a.openGoogle();
    const back = a.takeGoogleAnswer()!;
    expect(back).toMatch(/^com\.googleusercontent\.apps\.123-abc:\/oauth2redirect\?/);
    expect((await a.finishGoogle(back)).accountId).toBe("0815");
  });

  it("left without an answer: nothing is there, and nobody was asked for a token", async () => {
    for (const os of ["android", "ios"] as const) {
      phone.os = os;
      const a = await app();
      phone.browse = async () => (os === "android" ? (lookAway(), { type: "opened" }) : { type: "cancel" });
      await a.openGoogle();
      expect(a.takeGoogleAnswer()).toBeNull();
    }
    expect(g.asked).toEqual([]);
    expect([...phone.app]).toEqual([]);
  });

  it("Cancel on Google's page", async () => {
    const a = await app();
    phone.browse = async () => (lookAway(), { type: "opened" });
    await a.openGoogle();
    const q = new URL(phone.opened[0]!).searchParams;
    expect(await trouble(a.finishGoogle(`${q.get("redirect_uri")}?error=access_denied&state=${q.get("state")}`))).toBe("denied");
    expect(g.asked).toEqual([]);
    expect([...phone.keys]).toEqual([]);
  });

  it("Android ended the app behind the browser: the new start finishes it", async () => {
    const before = await app();
    phone.browse = async () => (lookAway(), { type: "opened" });
    await before.openGoogle();
    const a = await app();
    let screens = 0;
    // The answer is there before the library is. Then the screen is opened for it: once, not again when the app is unlocked.
    a.googleAnswered(allow(phone.opened[0]!));
    a.whenGoogleWaits(() => screens++)();
    a.whenGoogleWaits(() => screens++);
    expect(screens).toBe(1);
    expect((await a.finishGoogle(a.takeGoogleAnswer()!)).email).toBe("anna@example.com");
  });

  it("opens no second screen when the one that asked is there", async () => {
    const a = await app();
    let screens = 0;
    const taken: (string | null)[] = [];
    a.whenGoogleWaits(() => screens++);
    const gone = a.onGoogleAnswer(() => taken.push(a.takeGoogleAnswer()));
    a.googleAnswered("one");
    expect([taken, screens]).toEqual([["one"], 0]);
    gone();
    a.googleAnswered("two");
    a.googleAnswered("three");
    expect([screens, a.takeGoogleAnswer()]).toEqual([2, "three"]);
  });

  it("an address from another app neither signs in nor spoils the real answer", async () => {
    const a = await app();
    phone.browse = async () => (lookAway(), { type: "opened" });
    await a.openGoogle();
    expect(await trouble(a.finishGoogle("app.freedomscan.dev:/oauth2redirect?state=x&code=evil"))).toBe("stale");
    expect(g.asked).toEqual([]);
    expect((await a.finishGoogle(allow(phone.opened[0]!))).accountId).toBe("0815");
  });

  it("no network at the last step: the same answer is good once more", async () => {
    const a = await app();
    phone.browse = async () => (lookAway(), { type: "opened" });
    await a.openGoogle();
    const back = allow(phone.opened[0]!);
    g.offline = true;
    await expect(a.finishGoogle(back)).rejects.toThrow("Network request failed");
    g.offline = false;
    expect((await a.finishGoogle(back)).accountId).toBe("0815");
  });

  it("built without an ID, or with that of the other app: says so and opens nothing", async () => {
    for (const env of [{}, { ANDROID: CLIENT }, { ANDROID_DEV: "TODO" }] as Record<string, string>[]) {
      const a = await app(env);
      expect(a.googleReady).toBe(false);
      expect(await trouble(a.openGoogle())).toBe("notConfigured");
    }
    expect((await app()).googleReady).toBe(true);
    expect(phone.opened).toEqual([]);
  });

  it("a phone without a browser", async () => {
    const a = await app();
    phone.browse = async () => Promise.reject(Object.assign(new Error("No matching browser activity found"), { code: "ERR_WEB_BROWSER" }));
    expect(await trouble(a.openGoogle())).toBe("noBrowser");
    expect([...phone.app]).toEqual([]);
  });
});

describe("stopping", () => {
  const target = { targetId: "t1", kind: "google_drive" as const, rootPath: "/", accountLabel: "", connectedAt: "", lastSyncAt: null, adopted: true, google: { accountId: "0815", folderId: "f" } };
  const revoked = () => g.asked.filter((x) => x.url.endsWith("/revoke")).length;
  const connected = async () => {
    const a = await app();
    await a.saveCredentials("t1", { clientId: CLIENT, refreshToken: g.lastingToken() });
    return a;
  };
  it("signs out this phone only: the token is deleted, and Google is not told", async () => {
    for (const offline of [false, true]) {
      const a = await connected();
      g.offline = offline;
      await a.syncController.disconnect(target, null);
      expect([g.asked, [...phone.keys]]).toEqual([[], []]);
    }
  });
  it("withdrawing is a step of its own, and true only when Google has confirmed it", async () => {
    const a = await connected();
    expect(await a.withdrawAccess(target)).toBe(true);
    expect(revoked()).toBe(1);
    // The token has ended: whether the app is still allowed on other devices nobody knows.
    expect(await a.withdrawAccess(target)).toBe(false);
  });
  it("not withdrawn without a network or without the token: says so, and this phone stays signed in", async () => {
    const a = await connected();
    g.offline = true;
    expect(await a.withdrawAccess(target)).toBe(false);
    expect([...phone.keys.keys()]).toEqual(["freedomscan.sync.t1"]);
    g.offline = false;
    phone.keys.clear();
    expect(await a.withdrawAccess(target)).toBe(false);
    expect(revoked()).toBe(1);
  });
});

describe("what is written down", () => {
  const sync = { targetId: "t1", kind: "google_drive", rootPath: "/", accountLabel: "anna@example.com · Freedomscan", connectedAt: "2027-01-01T00:00:00.000Z", lastSyncAt: null, adopted: true, google: { accountId: "0815", folderId: "f" } };
  it("the settings keep account and folder, and never a token", () => {
    const back = parseSettings({ ...defaultSettings(false), sync: { ...sync, refreshToken: "x", google: { ...sync.google, accessToken: "y" } } }, false);
    expect(back.sync).toEqual(sync);
    expect(parseSettings({ ...defaultSettings(false), sync: { ...sync, google: { accountId: "0815" } } }, false).sync).not.toHaveProperty("google");
  });
  it("after stopping, which folder it was: one for each account, and none that is gone", () => {
    const on = { ...defaultSettings(false), sync: { ...sync, kind: "google_drive" as const } };
    const left = { accountId: "0815", folderId: "f", targetId: "t1" };
    const off = leftPlace(on);
    expect([off.sync, off.onboarding.storage, off.googleLeft]).toEqual([null, "device", [left]]);
    expect(parseSettings(JSON.parse(JSON.stringify(off)), false).googleLeft).toEqual([left]);
    expect(leftPlace({ ...on, googleLeft: [{ ...left, targetId: "t0" }, { accountId: "2", folderId: "g", targetId: "t2" }] }).googleLeft.map((l) => l.targetId)).toEqual(["t2", "t1"]);
    expect(leftPlace({ ...on, googleLeft: [left] }, { again: false }).googleLeft).toEqual([]);
    expect(parseSettings({ ...off, googleLeft: [{ accountId: "1" }, 7, left] }, false).googleLeft).toEqual([left]);
    // Another place that is left says nothing about Google.
    expect(leftPlace({ ...off, sync: { ...on.sync, kind: "webdav", google: undefined } }).googleLeft).toEqual([left]);
  });
  it("its words", () => {
    expect(accountLabel("google_drive", { to: "anna@example.com", folder: "Freedomscan" })).toBe("anna@example.com · Freedomscan");
    expect(syncRootPath("google_drive", "Freedomscan")).toBe("/");
    expect(["er.sync.auth", "er.sync.forbidden", "er.sync.gone"].map((c) => wayBack("google_drive", c))).toEqual(Array(3).fill("sv.signInAgain"));
    expect(wayBack("google_drive", "er.sync.offline")).toBeNull();
    expect(base64url(new Uint8Array())).toBe("");
  });
});
