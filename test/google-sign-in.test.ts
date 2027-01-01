/** Signing in with Google: what goes out, what may come back, and tokens that end. */
import { createHash, randomBytes } from "node:crypto";
import { isSyncError } from "@freedomscan/sync";
import { describe, expect, it } from "vitest";
import { whoIsIt } from "../src/lib/google/drive.ts";
import { base64url, clientIdFor, exchangeCode, GOOGLE_SCOPE, GoogleError, isRedirect, newAttempt, readRedirect, redirectFor, refreshTokens, revoke, signInAddress, type Attempt, type Chance } from "../src/lib/google/oauth.ts";
import { GoogleSession } from "../src/lib/google/session.ts";
import { fromOutside } from "../src/lib/links.ts";
import { CLIENT, FakeGoogle } from "./helpers/google.ts";

const chance: Chance = { random: (n) => new Uint8Array(randomBytes(n)), sha256: async (s) => new Uint8Array(createHash("sha256").update(s).digest()) };
const BACK = "app.freedomscan:/oauth2redirect";
const attempt = (more: Partial<Attempt> = {}): Attempt => ({ ...newAttempt(chance, CLIENT, BACK, 1000), ...more });
const trouble = (fn: () => unknown): string | null => {
  try {
    fn();
  } catch (e) {
    if (e instanceof GoogleError) return e.trouble;
    throw e;
  }
  return null;
};
const troubleOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof GoogleError ? e.trouble : isSyncError(e) ? e.code : String(e)));

describe("which client", () => {
  const ids = { android: "1-a.apps.googleusercontent.com", androidDev: " 2-b.apps.googleusercontent.com ", ios: "3-c.apps.googleusercontent.com" };
  it("the development app has one of its own", () => {
    expect(clientIdFor(ids, "android", "app.freedomscan")).toBe(ids.android);
    expect(clientIdFor(ids, "android", "app.freedomscan.dev")).toBe("2-b.apps.googleusercontent.com");
    expect(clientIdFor(ids, "ios", "")).toBe(ids.ios);
  });
  it("none, or something else than an ID: not set up", () => {
    expect(clientIdFor({}, "android", "app.freedomscan")).toBeNull();
    expect(clientIdFor({ ...ids, androidDev: "" }, "android", "app.freedomscan.dev")).toBeNull();
    expect(clientIdFor({ ios: "your-client-id" }, "ios", "")).toBeNull();
    expect(clientIdFor({ ios: "x.apps.googleusercontent.com/../evil" }, "ios", "")).toBeNull();
  });
  it("comes back to the app's own name, on the iPhone to the ID backwards, with one slash", () => {
    expect(redirectFor("android", "app.freedomscan.dev", CLIENT)).toBe("app.freedomscan.dev:/oauth2redirect");
    expect(redirectFor("ios", "", CLIENT)).toBe("com.googleusercontent.apps.123-abc:/oauth2redirect");
  });
});

describe("out", () => {
  it("PKCE as in RFC 7636, appendix B", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const url = new URL(await signInAddress(chance, attempt({ verifier })));
    expect(url.searchParams.get("code_challenge")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    for (let n = 0; n < 40; n++) {
      const b = randomBytes(n);
      expect(base64url(new Uint8Array(b))).toBe(b.toString("base64url"));
    }
  });
  it("asks for the app's own files and nothing else, and carries no secret", async () => {
    const a = attempt();
    const url = new URL(await signInAddress(chance, a, "anna@example.com"));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/drive.file");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: CLIENT, redirect_uri: BACK, response_type: "code", state: a.state, login_hint: "anna@example.com" });
    expect(url.href).not.toContain(a.verifier);
    expect(url.href).not.toMatch(/secret/);
    expect(new URL(await signInAddress(chance, a)).searchParams.has("login_hint")).toBe(false);
  });
  it("another state and verifier each time, long enough", () => {
    const [a, b] = [attempt(), attempt()];
    expect(a.state).not.toBe(b.state);
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.verifier).toMatch(/^[\w-]{43}$/);
    expect(a.state).toHaveLength(43);
  });
});

describe("back", () => {
  it("knows its own addresses", () => {
    for (const yes of [`${BACK}?code=1`, "app.freedomscan.dev:/oauth2redirect?code=1", "app.freedomscan:///oauth2redirect?x", "com.googleusercontent.apps.123-abc:/oauth2redirect"]) expect(isRedirect(yes), yes).toBe(true);
    for (const not of ["freedomscan://tools/qr", "freedomscan://oauth2redirect?code=1", "https://example.com/oauth2redirect", "app.freedomscan:/oauth2redirected", "/documents"]) expect(isRedirect(not), not).toBe(false);
    expect(fromOutside("freedomscan://tools/qr")).toBe("freedomscan://tools/qr");
  });
  it("takes the code only with the state that was sent out", () => {
    const a = attempt();
    expect(readRedirect(`${BACK}?state=${a.state}&code=4%2F0Abc&scope=x`, a, 2000)).toBe("4/0Abc");
    expect(trouble(() => readRedirect(`${BACK}?state=other&code=4`, a, 2000))).toBe("stale");
    expect(trouble(() => readRedirect(`${BACK}?code=4`, a, 2000))).toBe("stale");
    // Named twice: the first counts, and nothing is mixed.
    expect(trouble(() => readRedirect(`${BACK}?state=other&state=${a.state}&code=4`, a, 2000))).toBe("stale");
    expect(trouble(() => readRedirect(`${BACK}?state=${a.state}&code=4`, null, 2000))).toBe("stale");
    expect(trouble(() => readRedirect(`${BACK}?state=${a.state}&code=4`, a, 1000 + 31 * 60_000))).toBe("stale");
    // An error that nobody asked for is no reason to stop either.
    expect(trouble(() => readRedirect(`${BACK}?error=access_denied`, a, 2000))).toBe("stale");
  });
  it("tells a no from trouble", () => {
    const a = attempt();
    expect(trouble(() => readRedirect(`${BACK}?state=${a.state}&error=access_denied`, a, 2000))).toBe("denied");
    expect(trouble(() => readRedirect(`${BACK}?state=${a.state}&error=server_error`, a, 2000))).toBe("google");
    expect(trouble(() => readRedirect(`${BACK}?state=${a.state}`, a, 2000))).toBe("google");
  });
});

describe("tokens", () => {
  const signedIn = async (g: FakeGoogle, a = attempt()) => {
    g.codes.set("code", base64url(await chance.sha256(a.verifier)));
    return exchangeCode(g.fetch, a, "code", () => 5000);
  };
  it("the code and the verifier for a lasting token", async () => {
    const g = new FakeGoogle();
    const a = attempt();
    const t = await signedIn(g, a);
    expect(t.expiresAt).toBe(5000 + 3599_000);
    expect(g.asked[0]?.form).toEqual({ grant_type: "authorization_code", client_id: CLIENT, code: "code", code_verifier: a.verifier, redirect_uri: BACK });
    expect(await whoIsIt(new GoogleSession(g.fetch, { clientId: CLIENT, refreshToken: t.refreshToken }, { tokens: t, now: () => 5000 }).fetch)).toEqual({ accountId: "0815", email: "anna@example.com" });
  });
  it("another verifier gets nothing", async () => {
    const g = new FakeGoogle();
    g.codes.set("code", base64url(await chance.sha256("other")));
    expect(await troubleOf(exchangeCode(g.fetch, attempt(), "code", () => 0))).toBe("google");
  });
  it("files were not allowed", async () => {
    const g = new FakeGoogle();
    g.scope = "openid";
    expect(await troubleOf(signedIn(g))).toBe("scope");
  });
  it("renewed: withdrawn, a bad day at Google, and no network are three things", async () => {
    const g = new FakeGoogle();
    const key = g.lastingToken();
    expect((await refreshTokens(g.fetch, CLIENT, key, () => 0)).accessToken).toMatch(/^short/);
    expect(g.asked[0]?.form).toEqual({ grant_type: "refresh_token", client_id: CLIENT, refresh_token: key });
    g.tokenSays = { status: 503, error: "" };
    expect(await troubleOf(refreshTokens(g.fetch, CLIENT, key, () => 0))).toBe("server");
    g.tokenSays = null;
    g.offline = true;
    await expect(refreshTokens(g.fetch, CLIENT, key, () => 0)).rejects.toThrow("Network request failed");
    g.offline = false;
    g.withdraw();
    const e = await refreshTokens(g.fetch, CLIENT, key, () => 0).catch((x: unknown) => x);
    expect(isSyncError(e, "auth_expired")).toBe(true);
    expect((e as Error).message).not.toContain(key);
  });
  it("withdrawing: by its token; one that has merely ended proves nothing", async () => {
    const g = new FakeGoogle();
    const key = g.lastingToken();
    expect(await revoke(g.fetch, key)).toBe(true);
    expect(await revoke(g.fetch, key)).toBe(false);
    expect(g.asked[0]).toMatchObject({ method: "POST", url: "https://oauth2.googleapis.com/revoke", form: { token: key } });
  });
});

describe("a session", () => {
  const about = "https://www.googleapis.com/drive/v3/about?fields=user";
  const renewals = (g: FakeGoogle) => g.asked.filter((a) => a.form).length;
  it("asks for one token, however many want it, and for the next one before it ends", async () => {
    const g = new FakeGoogle();
    let now = 0;
    const s = new GoogleSession(g.fetch, { clientId: CLIENT, refreshToken: g.lastingToken() }, { now: () => now });
    await Promise.all([1, 2, 3].map(() => s.fetch(about)));
    expect(renewals(g)).toBe(1);
    now = 3599_000 - 60_000;
    expect((await s.fetch(about)).status).toBe(200);
    expect(renewals(g)).toBe(2);
  });
  it("a token that ended early is replaced once, for all who ran into it", async () => {
    const g = new FakeGoogle();
    const s = new GoogleSession(g.fetch, { clientId: CLIENT, refreshToken: g.lastingToken() });
    await s.fetch(about);
    g.endShortTokens();
    const all = await Promise.all([1, 2, 3].map(() => s.fetch(about)));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(renewals(g)).toBe(2);
  });
  it("keeps another lasting token when Google gives one", async () => {
    const kept: string[] = [];
    let n = 0;
    const net = async () => new Response(JSON.stringify(n++ === 0 ? { access_token: "a", expires_in: 1, refresh_token: "next" } : { access_token: "b", expires_in: 3600 }), { status: 200 });
    const s = new GoogleSession(net as never, { clientId: CLIENT, refreshToken: "first" }, { onRenewed: async (t) => void kept.push(t) });
    await s.fetch(about);
    expect(kept).toEqual(["next"]);
  });
});
