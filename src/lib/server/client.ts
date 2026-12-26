/**
 * A Freedomscan server that somebody runs for themselves (`services/server` of the main repository), besides syncing
 * with it: finding it, signing in with a code, and what a connected AI asks for. The routes are `ApiRoutes` of the schema.
 */
import type { Locale, LoginMethod, Platform, Proposal, Session } from "@freedomscan/schema";
import { BasicModeError } from "../network.ts";

export type ServerTrouble =
  /** Nobody answers there. */
  | "offline"
  /** Something answers, and it is no Freedomscan server. */
  | "other"
  /** The session has ended, or was ended on the server. */
  | "signedOut"
  /** A wrong code, one that is too old, too many wrong ones. */
  | "code"
  | "codeOld"
  | "codeTries"
  /** Asked too often: `minutes` until it goes on. */
  | "tooOften"
  /** No e-mail address, no phone number with its country code. */
  | "email"
  | "phone"
  /** The server offers no way of signing in that the app knows. */
  | "noSignIn"
  /** A request that was answered elsewhere; one of an AI that is not connected any more; one that does not fit the document any more. */
  | "gone"
  | "revoked"
  | "cannot"
  | "server";

export class ServerError extends Error {
  override name = "ServerError";
  readonly trouble: ServerTrouble;
  readonly status: number | null;
  readonly minutes: number;
  constructor(trouble: ServerTrouble, status: number | null = null, minutes = 1) {
    super(`server: ${trouble}${status ? ` HTTP ${status}` : ""}`);
    this.trouble = trouble;
    this.status = status;
    this.minutes = minutes;
  }
}

/** What this file needs of `fetch`. */
export type ServerFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array; signal: AbortSignal }) => Promise<Pick<Response, "ok" | "status" | "text" | "headers">>;

interface Call {
  body?: unknown;
  /** A form with a file in it, in the place of `body`. */
  form?: { contentType: string; body: Uint8Array };
  /** Only while the document is still in this version there; otherwise it says 409. */
  ifMatch?: number;
  token?: string;
  /** Until it counts as not answering. */
  ms?: number;
}

export async function serverCall<T>(fetch: ServerFetch, base: string, route: `${"GET" | "POST" | "PUT" | "PATCH"} ${string}`, o: Call = {}): Promise<T> {
  const [method = "GET", path = ""] = route.split(" ");
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), o.ms ?? 20_000);
  const sent = o.form ?? (o.body === undefined ? null : { contentType: "application/json", body: JSON.stringify(o.body) });
  let status: number;
  let text: string;
  let again: string | null;
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        accept: "application/json",
        ...(sent ? { "content-type": sent.contentType } : {}),
        ...(o.ifMatch === undefined ? {} : { "if-match": `"${o.ifMatch}"` }),
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
      },
      ...(sent ? { body: sent.body } : {}),
      signal: stop.signal,
    });
    status = res.status;
    again = res.headers.get("retry-after");
    text = await res.text();
  } catch (e) {
    throw e instanceof BasicModeError ? e : new ServerError("offline");
  } finally {
    clearTimeout(timer);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ServerError(status >= 500 ? "server" : "other", status);
  }
  if (status >= 200 && status < 300) return json as T;
  const said = (json as { error?: { code?: string; details?: { reason?: string } } } | null)?.error;
  if (!said?.code) throw new ServerError(status >= 500 ? "server" : "other", status);
  if (status === 401) throw new ServerError("signedOut", status);
  if (status === 429) throw new ServerError("tooOften", status, Math.max(1, Math.ceil((Number(again) || 60) / 60)));
  throw new ServerError(REFUSED[status] ?? REASONS[said.details?.reason ?? ""] ?? "server", status);
}
const REFUSED: Record<number, ServerTrouble> = { 404: "gone", 409: "gone", 410: "revoked" };
const REASONS: Record<string, ServerTrouble> = { invalid: "code", expired: "codeOld", too_many: "codeTries" };

// Finding it --------------------------------------------------------------------------------------

/** The port the server listens on when nobody gives it another one. */
const PORT = 8787;

/** In the same house or company, where hardly any server has a certificate. */
export function isNearby(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (name.includes(":")) return /^(::1$|f[cd]|fe[89ab])/.test(name);
  if (/^\d+(\.\d+){3}$/.test(name)) return /^(127|10)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(name);
  return !name.includes(".") || /\.(local|lan|home|internal|localdomain|home\.arpa)$/.test(name);
}

/**
 * Addresses that may be meant by what was typed, the best first. Without "http://" nothing goes over the internet
 * unencrypted; nearby the server's usual port is tried as well.
 */
export function serverAddresses(typed: string): string[] {
  const m = /^(?:(https?):\/\/)?(\[[0-9a-f:.]+\]|[^\s/:?#@[\]]+)(?::(\d{1,5}))?(\/[^\s?#]*)?(?:[?#]\S*)?$/i.exec(typed.trim());
  if (!m) return [];
  const [, scheme, name = "", port, way = ""] = m;
  const host = name.toLowerCase();
  const near = isNearby(host);
  const path = way.replace(/\/+$/, "");
  const schemes = scheme ? [scheme.toLowerCase()] : near ? ["https", "http"] : ["https"];
  const out: string[] = [];
  // An address copied from the browser can end in the page that was open.
  for (const p of path ? [path, ""] : [""]) for (const s of schemes) out.push(`${s}://${host}${port ? `:${port}` : ""}${p}`);
  if (near && !port) out.push(`http://${host}:${PORT}`);
  return out;
}

export interface FoundServer {
  url: string;
  /** What to type in: where the code is sent to. */
  by: "email" | "phone";
  /** It cannot send any codes yet: they are written into its log. */
  inLog?: boolean;
}

async function lookAt(fetch: ServerFetch, url: string): Promise<FoundServer> {
  const said = await serverCall<{ region?: unknown; loginMethods?: unknown; codesInLog?: unknown }>(fetch, url, "GET /v1/config", { ms: 8000 });
  if (typeof said?.region !== "string" || !Array.isArray(said.loginMethods)) throw new ServerError("other");
  const methods = said.loginMethods as LoginMethod[];
  if (!methods.includes("email_link") && !methods.includes("phone_sms")) throw new ServerError("noSignIn");
  const by = methods.includes("email_link") ? "email" : "phone";
  const inLog = Array.isArray(said.codesInLog) && said.codesInLog.includes(by === "email" ? "email_link" : "phone_sms");
  return { url, by, ...(inLog ? { inLog } : {}) };
}

/** The server behind a typed address. All at once: a port where nobody listens can take long to say so. */
export async function findServer(fetch: ServerFetch, typed: string, patience = 1200): Promise<FoundServer> {
  const addresses = serverAddresses(typed);
  if (!addresses.length) throw new ServerError("offline");
  const found: (FoundServer | undefined)[] = [];
  const troubles: ServerTrouble[] = [];
  await new Promise<void>((done) => {
    let open = addresses.length;
    addresses.forEach((url, i) => {
      lookAt(fetch, url)
        .then(
          (server) => {
            found[i] = server;
            // One that comes first in the list may still answer.
            if (found.findIndex(Boolean) === 0) done();
            else setTimeout(done, patience);
          },
          (e: unknown) => troubles.push(e instanceof ServerError ? e.trouble : "server"),
        )
        .finally(() => {
          open -= 1;
          if (open === 0) done();
        });
    });
  });
  const best = found.find(Boolean);
  if (best) return best;
  throw new ServerError((["noSignIn", "server", "other"] as const).find((t) => troubles.includes(t)) ?? "offline");
}

// Signing in --------------------------------------------------------------------------------------

/** "+886912345678" of "+886 912-345-678"; a mail address without the spaces a keyboard leaves behind. */
export const tidyTo = (by: FoundServer["by"], to: string): string => (by === "email" ? to.trim().toLowerCase() : to.replace(/[\s().-]/g, "").replace(/^00/, "+"));

export function looksRight(by: FoundServer["by"], to: string): boolean {
  const v = tidyTo(by, to);
  // Numbers without a country code: a server in China takes its own ones.
  return by === "email" ? /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) : /^(\+[1-9]\d{6,14}|1\d{10})$/.test(v);
}

/** A new account gets the language that is told here: for its mails, its news and the names of its folders. */
export async function sendCode(fetch: ServerFetch, server: FoundServer, to: string, locale: Locale): Promise<void> {
  const v = tidyTo(server.by, to);
  try {
    await serverCall(fetch, server.url, server.by === "email" ? "POST /v1/auth/email/start" : "POST /v1/auth/sms/start", { body: { ...(server.by === "email" ? { email: v } : { phone: v }), locale } });
  } catch (e) {
    throw e instanceof ServerError && e.status === 400 ? new ServerError(server.by) : e;
  }
}

export interface ServerLogin {
  baseUrl: string;
  accessToken: string;
  /** What was signed in with. */
  to: string;
  accountId: string;
}

export async function signIn(fetch: ServerFetch, server: FoundServer, to: string, code: string, device: { name: string; platform: Platform }): Promise<ServerLogin> {
  const v = tidyTo(server.by, to);
  const body = { ...(server.by === "email" ? { email: v } : { phone: v }), code: code.trim(), deviceName: device.name, platform: device.platform };
  const s = await serverCall<Session>(fetch, server.url, server.by === "email" ? "POST /v1/auth/email/verify" : "POST /v1/auth/sms/verify", { body });
  return { baseUrl: server.url, accessToken: s.token, to: v, accountId: s.account.id };
}

/** Ends the session on the server. That it could not be told is no reason to stay connected here. */
export async function signOut(fetch: ServerFetch, login: Pick<ServerLogin, "baseUrl" | "accessToken">): Promise<void> {
  await serverCall(fetch, login.baseUrl, "POST /v1/auth/logout", { token: login.accessToken, ms: 5000 }).catch(() => undefined);
}

// What it knows of the user ------------------------------------------------------------------------

/** Another language was picked in the app: as in the browser, what the server writes speaks it from now on. Not every server knows every language. */
export async function tellLanguage(fetch: ServerFetch, login: ServerLogin, locale: Locale): Promise<void> {
  await serverCall(fetch, login.baseUrl, "PATCH /v1/me", { token: login.accessToken, body: { locale } }).catch((e: unknown) => {
    if (!(e instanceof ServerError && e.status === 400)) throw e;
  });
}

/**
 * Mails and reminders of the server go by the clock of this phone once it knows where that hangs. Told to an account
 * that says it has none yet: later it is the user's own choice. A server from before doesn't say anything about it.
 */
export async function tellTimeZone(fetch: ServerFetch, login: ServerLogin, zone: string | undefined): Promise<void> {
  const { account } = await serverCall<{ account?: { timeZone?: string | null } }>(fetch, login.baseUrl, "GET /v1/me", { token: login.accessToken });
  if (account?.timeZone === null && zone) await serverCall(fetch, login.baseUrl, "PATCH /v1/me", { token: login.accessToken, body: { timeZone: zone } });
}

/** "Asia/Taipei". Undefined: this device doesn't know it itself. */
export function deviceZone(): string | undefined {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  return timeZone === "Etc/Unknown" ? undefined : timeZone;
}

// What an AI asks for ------------------------------------------------------------------------------

export interface AiRequest {
  id: string;
  /** In the language of the account, made by the server: "Claude wants to black out 3 places in …". */
  summary: string;
  rows: { label: string; before: string | null; after: string | null }[];
  documentId: string | null;
  /** The document that came out of it. */
  resultId: string | null;
  /** What a yes does is seen on the pages. */
  onPages: boolean;
  status: Proposal["status"];
  at: string;
}

const PAGE_EDITS = new Set(["redact", "reorder_pages", "append_text_page"]);
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A server that is newer than the app may know more kinds: what it says about them in words is enough to answer them. */
export function readRequest(raw: unknown): AiRequest | null {
  const p = raw as (Partial<Proposal> & { payload?: { tool?: string; action?: { kind?: string } } | null }) | null;
  if (typeof p?.id !== "string" || typeof p.summary !== "string" || typeof p.createdAt !== "string" || !p.status) return null;
  const tool = p.payload?.tool;
  return {
    id: p.id,
    summary: p.summary,
    rows: (Array.isArray(p.diff) ? p.diff : []).map((r) => ({ label: String(r.label), before: text(r.before), after: text(r.after) })),
    documentId: p.documentId ?? null,
    resultId: p.resultDocumentId ?? null,
    onPages: tool === "fill_form" || (tool === "edit" && PAGE_EDITS.has(p.payload?.action?.kind ?? "")),
    status: p.status,
    at: p.decidedAt ?? p.createdAt,
  };
}

export async function listRequests(fetch: ServerFetch, login: ServerLogin): Promise<AiRequest[]> {
  const list = await serverCall<unknown>(fetch, login.baseUrl, "GET /v1/proposals", { token: login.accessToken });
  if (!Array.isArray(list)) throw new ServerError("other");
  return list.flatMap((p) => readRequest(p) ?? []);
}

export async function answerRequest(fetch: ServerFetch, login: ServerLogin, id: string, yes: boolean): Promise<AiRequest> {
  try {
    // The server blacks out, fills in or sorts the pages before it answers.
    const done = readRequest(await serverCall<unknown>(fetch, login.baseUrl, `POST /v1/proposals/${encodeURIComponent(id)}/${yes ? "approve" : "reject"}`, { token: login.accessToken, body: {}, ms: 180_000 }));
    if (!done) throw new ServerError("other");
    return done;
  } catch (e) {
    throw e instanceof ServerError && e.status === 400 ? new ServerError("cannot", 400) : e;
  }
}
