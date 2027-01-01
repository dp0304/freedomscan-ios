/**
 * Signing in with Google as an app that can keep no secret: the system's browser, a code, and PKCE (RFC 7636, RFC 8252).
 * Plain functions, so that they are tested without a phone; `src/native/google.ts` gives them the browser, the key store
 * and the door to the network.
 * https://developers.google.com/identity/protocols/oauth2/native-app
 */
import { SyncError, type FetchLike } from "@freedomscan/sync";

/** Only files the app made itself. Google shows nothing else of the drive to it, and it tells whose drive it is, too. */
export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const PATH = "/oauth2redirect";
/** The way back is open for as long as somebody may need to look for a password. */
const OPEN_FOR = 30 * 60_000;

export type GoogleTrouble =
  /** Built without a client ID. */
  | "notConfigured"
  | "noBrowser"
  /** "Cancel" on Google's page. */
  | "denied"
  /** Signed in, and the files were not allowed. */
  | "scope"
  /** An answer to a question nobody asked (any more). */
  | "stale"
  | "google";

export class GoogleError extends Error {
  override name = "GoogleError";
  constructor(
    readonly trouble: GoogleTrouble,
    /** What Google called it: for whoever has set up the project. Never a token. */
    readonly code = "",
  ) {
    super(`google sign-in: ${trouble}${code ? ` (${code})` : ""}`);
  }
}

// ---- Which client ---------------------------------------------------------------------------------------------------

export interface ClientIds {
  android?: string;
  androidDev?: string;
  ios?: string;
}

/** Google knows an app by its name and, on Android, its signature: the development app needs an ID of its own. */
export function clientIdFor(ids: ClientIds, platform: "android" | "ios", packageName: string): string | null {
  const id = (platform === "ios" ? ids.ios : packageName.endsWith(".dev") ? ids.androidDev : ids.android)?.trim() ?? "";
  return /^[\w-]+\.apps\.googleusercontent\.com$/.test(id) ? id : null;
}

/**
 * Where Google sends the browser afterwards. Android: the name of the app, which its manifest listens to
 * (`plugins/with-google-redirect.js`). iPhone: the client ID backwards, which needs no entry anywhere. One slash, not two.
 */
export const redirectFor = (platform: "android" | "ios", packageName: string, clientId: string): string => `${platform === "ios" ? clientId.split(".").reverse().join(".") : packageName}:${PATH}`;

/** An address the system opened the app with. Whether anybody waits for it is for `readRedirect` to tell. */
export const isRedirect = (address: string): boolean => /^[a-z][a-z\d.+-]*\.[a-z\d.+-]*:\/{1,3}oauth2redirect(?:[?#]|$)/i.test(address);

// ---- Out and back ---------------------------------------------------------------------------------------------------

/** What has to be remembered while the browser is in front. Kept in the key store: Android may end the app meanwhile. */
export interface Attempt {
  state: string;
  verifier: string;
  clientId: string;
  redirectUri: string;
  at: number;
}

export interface Chance {
  random(bytes: number): Uint8Array;
  sha256(text: string): Promise<Uint8Array>;
}

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function base64url(b: Uint8Array): string {
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = ((b[i] as number) << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    const chars = Math.min(b.length - i, 3) + 1;
    for (let k = 0; k < chars; k++) out += ABC[(n >> (18 - 6 * k)) & 63];
  }
  return out;
}

export const newAttempt = (chance: Chance, clientId: string, redirectUri: string, at: number): Attempt => ({ state: base64url(chance.random(32)), verifier: base64url(chance.random(32)), clientId, redirectUri, at });

const form = (fields: Record<string, string>): string =>
  Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

/** `hint`: the account that was signed in before. */
export async function signInAddress(chance: Chance, a: Attempt, hint?: string): Promise<string> {
  return `${AUTHORIZE}?${form({
    client_id: a.clientId,
    redirect_uri: a.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPE,
    state: a.state,
    code_challenge: base64url(await chance.sha256(a.verifier)),
    code_challenge_method: "S256",
    // Asked again each time: an account that has allowed it before may otherwise come back without a lasting token.
    prompt: "consent",
    ...(hint ? { login_hint: hint } : {}),
  })}`;
}

const decoded = (s: string): string => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return "";
  }
};

/** The code in an address that came back. Every app may send one here, so nothing counts without the state that was sent out. */
export function readRedirect(address: string, a: Attempt | null, now: number): string {
  const q = new Map<string, string>();
  for (const part of address.replace(/^[^?#]*[?#]?/, "").split(/[&#]/)) {
    const at = part.indexOf("=");
    if (at > 0 && !q.has(decoded(part.slice(0, at)))) q.set(decoded(part.slice(0, at)), decoded(part.slice(at + 1)));
  }
  if (!a || !isRedirect(address) || q.get("state") !== a.state || now - a.at > OPEN_FOR || now < a.at - OPEN_FOR) throw new GoogleError("stale");
  const error = q.get("error");
  if (error) throw new GoogleError(error === "access_denied" ? "denied" : "google", error.slice(0, 60));
  const code = q.get("code");
  if (!code) throw new GoogleError("google", "no code");
  return code;
}

// ---- Tokens ---------------------------------------------------------------------------------------------------------

export interface Tokens {
  accessToken: string;
  /** Milliseconds, by this phone's clock. */
  expiresAt: number;
  refreshToken?: string;
}

interface Answer {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  error?: string;
}

async function ask(fetch: FetchLike, url: string, fields: Record<string, string>): Promise<{ status: number; ok: boolean; json: Answer }> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: form(fields) });
  const text = await res.text().catch(() => "");
  let json: Answer = {};
  try {
    json = (JSON.parse(text) as Answer | null) ?? {};
  } catch {
    // A page of HTML from something in between.
  }
  return { status: res.status, ok: res.ok, json };
}

const tokensOf = (j: Answer, now: number): Tokens => ({
  accessToken: j.access_token as string,
  expiresAt: now + (Number(j.expires_in) || 3600) * 1000,
  ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}),
});

/** The code for tokens. Google lets people untick what an app asks for, so what was allowed is looked at. */
export async function exchangeCode(fetch: FetchLike, a: Attempt, code: string, now: () => number): Promise<Tokens & { refreshToken: string }> {
  const r = await ask(fetch, TOKEN, { grant_type: "authorization_code", client_id: a.clientId, code, code_verifier: a.verifier, redirect_uri: a.redirectUri });
  if (!r.ok || !r.json.access_token) throw new GoogleError("google", r.json.error ?? `HTTP ${r.status}`);
  if (r.json.scope !== undefined && !r.json.scope.split(" ").includes(GOOGLE_SCOPE)) throw new GoogleError("scope");
  const tokens = tokensOf(r.json, now());
  if (!tokens.refreshToken) throw new GoogleError("google", "no refresh token");
  return { ...tokens, refreshToken: tokens.refreshToken };
}

/** Errors that stay until somebody signs in again. Anything else (Google has a bad day) is tried again by the next pass. */
const OVER = /^(invalid_grant|invalid_client|unauthorized_client|deleted_client|disabled_client|admin_policy_enforced|org_internal|access_denied)$/;

/** A new access token. Rejects like the network when there is none, and as `auth_expired` when access was withdrawn. */
export async function refreshTokens(fetch: FetchLike, clientId: string, refreshToken: string, now: () => number): Promise<Tokens> {
  const r = await ask(fetch, TOKEN, { grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken });
  if (r.ok && r.json.access_token) return tokensOf(r.json, now());
  const error = r.json.error ?? "";
  // (The number is what `syncCause` goes by; Google says 400 to a token that has ended.)
  if (OVER.test(error)) throw new SyncError("auth_expired", `google_drive: HTTP 401 ${error}`, { status: 401, providerCode: error });
  throw new SyncError(r.status === 429 ? "rate_limited" : "server", `google_drive: HTTP ${r.status} ${error}`.trim(), { status: r.status, providerCode: error });
}

/** Withdraws what was allowed, for the whole project: on the user's other devices as well. True only when Google says so: a token that
 *  has merely ended is refused here, too, and the app may still be allowed then. */
export async function revoke(fetch: FetchLike, token: string): Promise<boolean> {
  return (await ask(fetch, REVOKE, { token })).ok;
}
