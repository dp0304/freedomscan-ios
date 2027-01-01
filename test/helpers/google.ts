/**
 * Google in memory: signing in, tokens, and Drive v3 as an app sees it that may only use its own files (`drive.file`).
 * After access was withdrawn and given again, files from before are not shown to it any more, and its own view of
 * "root" is always a 404; both as reported of the real one, which no test here has talked to.
 */
import { createHash } from "node:crypto";
import type { FetchLike } from "@freedomscan/sync";
import { GOOGLE_SCOPE } from "../../src/lib/google/oauth.ts";

export const FOLDER = "application/vnd.google-apps.folder";
export const CLIENT = "123-abc.apps.googleusercontent.com";

interface Item {
  id: string;
  name: string;
  mimeType: string;
  parent: string;
  body: Uint8Array;
  modifiedTime: string;
  trashed: boolean;
  gone: boolean;
  /** Which grant of access the app made it under. */
  grant: number;
}

const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const bytesOf = (b: unknown): Uint8Array => (b == null ? new Uint8Array() : typeof b === "string" ? new TextEncoder().encode(b) : b instanceof ArrayBuffer ? new Uint8Array(b) : (b as Uint8Array));
const json = (status: number, value: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
const no = (status: number, reason: string) => json(status, { error: { code: status, message: reason, errors: [{ reason }] } });

export class FakeGoogle {
  items = new Map<string, Item>();
  asked: { method: string; url: string; form?: Record<string, string> }[] = [];
  account = { emailAddress: "anna@example.com", permissionId: "0815", displayName: "Anna" };
  /** What the user ticked. */
  scope = GOOGLE_SCOPE;
  offline = false;
  /** code → S256 challenge it was given for. */
  codes = new Map<string, string>();
  grant = 1;
  /** refresh token → grant */
  private lasting = new Map<string, number>();
  private short = new Map<string, number>();
  private log: string[] = [];
  private seq = 0;
  /** Answers the next token requests with this instead. */
  tokenSays: { status: number; error: string } | null = null;

  lastingToken(): string {
    const t = `lasting-${++this.seq}`;
    this.lasting.set(t, this.grant);
    return t;
  }
  /** In the user's Google account, or by the app. Everything the app made so far is out of its sight from now on. */
  withdraw(): void {
    this.lasting.clear();
    this.short.clear();
    this.grant++;
  }
  /** As after an hour. */
  endShortTokens(): void {
    this.short.clear();
  }
  private note(i: Item): void {
    i.modifiedTime = new Date(Date.now() + this.log.length).toISOString();
    this.log.push(i.id);
  }
  put(name: string, parent: string, mimeType: string, body: Uint8Array = new Uint8Array()): Item {
    const i: Item = { id: `id-${++this.seq}`, name, parent, mimeType, body, modifiedTime: "", trashed: false, gone: false, grant: this.grant };
    this.items.set(i.id, i);
    this.note(i);
    return i;
  }
  /** By hand, in Google Drive itself. */
  trash(id: string): void {
    const i = this.items.get(id)!;
    i.trashed = true;
    this.note(i);
    for (const x of this.items.values()) if (x.parent === id) this.trash(x.id);
  }
  folders = (): Item[] => [...this.items.values()].filter((i) => i.parent === "ROOT" && !i.trashed);
  /** PDFs below a folder, without the app's own folder. */
  pdfs(folder: string): string[] {
    return [...this.items.values()]
      .filter((i) => i.parent === folder && !i.trashed && !i.name.startsWith("."))
      .flatMap((i) => (i.mimeType === FOLDER ? this.pdfs(i.id).map((n) => `${i.name}/${n}`) : i.name.endsWith(".pdf") ? [i.name] : []))
      .sort();
  }

  private shown = (i: Item | undefined): i is Item => i !== undefined && !i.gone && i.grant === this.grant;
  private file = (i: Item) => ({ id: i.id, name: i.name, mimeType: i.mimeType, modifiedTime: i.modifiedTime, parents: [i.parent], trashed: i.trashed, ...(i.mimeType === FOLDER ? {} : { size: String(i.body.length), md5Checksum: createHash("md5").update(i.body).digest("hex") }) });

  fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body = bytesOf(init.body);
    const isForm = url.hostname === "oauth2.googleapis.com";
    const form = isForm ? Object.fromEntries(new URLSearchParams(utf8(body))) : undefined;
    this.asked.push({ method, url: url.href, ...(form ? { form } : {}) });
    if (this.offline) throw new TypeError("Network request failed");
    if (form) return this.token(url.pathname, form);
    const bearer = /^Bearer (.+)$/.exec(new Headers(init.headers).get("authorization") ?? "")?.[1] ?? "";
    if (this.short.get(bearer) !== this.grant) return no(401, "authError");
    return this.drive(url, method, body);
  };

  private token(path: string, f: Record<string, string>): Response {
    if (path === "/revoke") {
      if (!this.lasting.has(f.token ?? "")) return json(400, { error: "invalid_token" });
      this.withdraw();
      return json(200, {});
    }
    if (this.tokenSays) return json(this.tokenSays.status, { error: this.tokenSays.error });
    const give = (more: object) => {
      const access = `short-${++this.seq}`;
      this.short.set(access, this.grant);
      return json(200, { access_token: access, expires_in: 3599, scope: this.scope, token_type: "Bearer", ...more });
    };
    if (f.grant_type === "authorization_code") {
      const challenge = this.codes.get(f.code ?? "");
      this.codes.delete(f.code ?? "");
      const is = createHash("sha256").update(f.code_verifier ?? "").digest("base64url");
      if (!challenge || challenge !== is) return json(400, { error: "invalid_grant" });
      return give({ refresh_token: this.lastingToken() });
    }
    return this.lasting.get(f.refresh_token ?? "") === this.grant ? give({}) : json(400, { error: "invalid_grant" });
  }

  private drive(u: URL, method: string, body: Uint8Array): Response {
    const path = u.pathname;
    if (path === "/drive/v3/about") return json(200, { user: this.account });
    if (path === "/drive/v3/changes/startPageToken") return json(200, { startPageToken: String(this.log.length) });
    if (path === "/drive/v3/changes") {
      const ids = [...new Set(this.log.slice(Number(u.searchParams.get("pageToken"))))];
      const seen = ids.map((id) => this.items.get(id)!).filter((i) => i.grant === this.grant);
      return json(200, { changes: seen.map((i) => (i.gone ? { fileId: i.id, removed: true } : { fileId: i.id, file: this.file(i) })), newStartPageToken: String(this.log.length) });
    }
    if (path === "/drive/v3/files" && method === "GET") {
      const q = u.searchParams.get("q") ?? "";
      const asked = /'([^']+)' in parents/.exec(q)?.[1] ?? "";
      const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
      if (asked !== "root" && !this.shown(this.items.get(asked))) return no(404, "notFound");
      const parent = asked === "root" ? "ROOT" : asked;
      return json(200, { files: [...this.items.values()].filter((i) => this.shown(i) && !i.trashed && i.parent === parent && (name === undefined || i.name === name) && (!q.includes("mimeType") || i.mimeType === FOLDER)).map(this.file) });
    }
    const made = (meta: { name: string; parents?: string[]; mimeType?: string }, data?: Uint8Array) => json(200, this.file(this.put(meta.name, !meta.parents || meta.parents[0] === "root" ? "ROOT" : meta.parents[0]!, meta.mimeType ?? "application/pdf", data)));
    if (path === "/drive/v3/files") return made(JSON.parse(utf8(body)));
    if (path === "/upload/drive/v3/files") {
      // Two parts: what it is called, and the file as it is.
      const latin = Buffer.from(body).toString("latin1");
      const edge = latin.slice(0, latin.indexOf("\r\n"));
      const [, first, second] = latin.split(edge);
      const part = (p: string) => Buffer.from(p.slice(p.indexOf("\r\n\r\n") + 4, p.lastIndexOf("\r\n")), "latin1");
      return made(JSON.parse(part(first!).toString("utf8")), new Uint8Array(part(second!)));
    }
    const copied = /^\/drive\/v3\/files\/([^/]+)\/copy$/.exec(path)?.[1];
    if (copied) {
      const from = this.items.get(decodeURIComponent(copied));
      return this.shown(from) ? made({ mimeType: from.mimeType, ...JSON.parse(utf8(body)) }, from.body) : no(404, "notFound");
    }
    const m = /^\/(upload\/)?drive\/v3\/files\/([^/]+)$/.exec(path);
    const i = m ? this.items.get(decodeURIComponent(m[2]!)) : undefined;
    if (!this.shown(i)) return no(404, "notFound");
    if (method === "PATCH") {
      if (m![1]) i.body = body;
      else {
        const patch = JSON.parse(utf8(body)) as { name?: string; trashed?: boolean };
        if (patch.name !== undefined) i.name = patch.name;
        if (patch.trashed !== undefined) i.trashed = patch.trashed;
        i.parent = u.searchParams.get("addParents") ?? i.parent;
      }
      this.note(i);
    } else if (u.searchParams.get("alt") === "media") return new Response(i.body as unknown as BodyInit, { status: 200 });
    return json(200, this.file(i));
  }
}
