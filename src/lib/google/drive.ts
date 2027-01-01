/**
 * The library's folder in a Google Drive, held by its id.
 *
 * By its name it would not be safe: when access was withdrawn and given again, Google no longer shows the app what it
 * made before, and another phone may have begun a second folder of the same name meanwhile. Every document that is not
 * in that one would look as if it had been deleted. So the folder itself is looked at with every list of changes, and
 * when it is gone, the pass ends with `LIBRARY_GONE` and nothing on the phone is touched.
 */
import { createProvider, isSyncError, LIBRARY_GONE, SyncError, type FetchLike, type StorageProvider } from "@freedomscan/sync";

const API = "https://www.googleapis.com/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";

async function call<T>(fetch: FetchLike, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}/${path}`, body === undefined ? { method: "GET", headers: {} } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  if (res.ok) return JSON.parse(text) as T;
  const reason = /"reason"\s*:\s*"(\w+)"/.exec(text)?.[1] ?? "";
  const code = res.status === 401 ? "auth_expired" : res.status === 403 && !/rateLimit/i.test(reason) ? "forbidden" : res.status === 404 ? "not_found" : res.status === 429 || res.status === 403 ? "rate_limited" : "server";
  throw new SyncError(code, `google_drive: HTTP ${res.status} ${reason}`.trim(), { status: res.status, providerCode: reason });
}

export interface GoogleAccount {
  /** Stays the same when the address changes. */
  accountId: string;
  email: string;
}

/** Whose drive it is. Needs no right of its own beside that to the app's files. */
export async function whoIsIt(fetch: FetchLike): Promise<GoogleAccount> {
  const { user } = await call<{ user: { emailAddress?: string; permissionId?: string; displayName?: string } }>(fetch, "about?fields=user(emailAddress,permissionId,displayName)");
  if (!user?.permissionId) throw new SyncError("server", "google_drive: no account");
  return { accountId: user.permissionId, email: user.emailAddress ?? user.displayName ?? "Google" };
}

const quoted = (s: string): string => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

/** The library of another phone with the same account, or a new folder. */
export async function openFolder(fetch: FetchLike, name: string): Promise<string> {
  const q = `name = '${quoted(name)}' and mimeType = '${FOLDER}' and 'root' in parents and trashed = false`;
  const { files } = await call<{ files: { id: string }[] }>(fetch, `files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent("files(id)")}&orderBy=createdTime&pageSize=10&spaces=drive`);
  return files[0]?.id ?? (await call<{ id: string }>(fetch, "files?fields=id", { name, mimeType: FOLDER })).id;
}

export async function folderIsThere(fetch: FetchLike, id: string): Promise<boolean> {
  try {
    return (await call<{ trashed?: boolean }>(fetch, `files/${encodeURIComponent(id)}?fields=id,trashed`)).trashed !== true;
  } catch (e) {
    if (isSyncError(e, "not_found")) return false;
    throw e;
  }
}

/** Where an account goes on: in the folder it was left in, whatever that is called now, or else in the one of this name. */
export async function placeOf<L extends { folderId: string }>(fetch: FetchLike, left: L | undefined, name: string): Promise<{ folderId: string; again: L | null }> {
  if (left && (await folderIsThere(fetch, left.folderId))) return { folderId: left.folderId, again: left };
  return { folderId: await openFolder(fetch, name), again: null };
}

/** The folder as a place of its own: what the library calls "/" is this folder. */
export function folderProvider(fetch: FetchLike, folderId: string): StorageProvider {
  // (The session puts the real token in.)
  const drive = createProvider({ kind: "google_drive", rootPath: "/" }, { accessToken: "session", rootFolderId: folderId }, { fetch });
  const look = async (): Promise<void> => {
    if (!(await folderIsThere(fetch, folderId))) throw new SyncError("not_found", LIBRARY_GONE);
  };
  return new Proxy(drive, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      if (prop !== "changes") return (value as (...a: unknown[]) => unknown).bind(target);
      return async (cursor: string | null) => {
        const set = await target.changes(cursor).catch(async (e: unknown) => {
          if (isSyncError(e, "not_found")) await look();
          throw e;
        });
        // Afterwards: a folder that is there now was there while it was listed.
        await look();
        return set;
      };
    },
  });
}
