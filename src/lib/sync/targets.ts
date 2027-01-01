/**
 * Which storage targets the app can sync with today, and what each one needs (§7, §8.9): a form with address and
 * password, signing in to a Freedomscan server with a code (`lib/server/client.ts`), or with Google (`lib/google/`).
 * iCloud / device are the native file layer, not a sync target.
 */
import type { StorageKind } from "@freedomscan/schema";

/** Connected with an address and a password. */
export const CREDENTIAL_KINDS = ["webdav", "jianguoyun", "s3"] as const;
export type CredentialKind = (typeof CREDENTIAL_KINDS)[number];

/** Signed in to with a code. */
export const isServerKind = (kind: StorageKind | null | undefined): boolean => kind === "self_hosted" || kind === "freedomscan_cloud";

export function isCredentialKind(kind: StorageKind): kind is CredentialKind {
  return (CREDENTIAL_KINDS as readonly string[]).includes(kind);
}

export interface CredentialField {
  key: string;
  /** i18n key (m.sync.field.*). */
  label: string;
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
  keyboard?: "url" | "email" | "default";
}

const USER: CredentialField = { key: "username", label: "m.sync.field.username", keyboard: "email" };
const PASS: CredentialField = { key: "password", label: "m.sync.field.password", secret: true };

export function credentialFields(kind: CredentialKind): CredentialField[] {
  switch (kind) {
    case "webdav":
      return [{ key: "url", label: "m.sync.field.url", keyboard: "url", placeholder: "https://nas.example.com/remote.php/dav/files/me/" }, USER, PASS];
    case "jianguoyun":
      return [USER, { ...PASS, label: "m.sync.field.appPassword" }];
    case "s3":
      return [
        { key: "endpoint", label: "m.sync.field.endpoint", keyboard: "url", optional: true, placeholder: "https://<account>.r2.cloudflarestorage.com" },
        { key: "region", label: "m.sync.field.region", optional: true, placeholder: "us-east-1" },
        { key: "bucket", label: "m.sync.field.bucket" },
        { key: "accessKeyId", label: "m.sync.field.accessKeyId" },
        { key: "secretAccessKey", label: "m.sync.field.secretAccessKey", secret: true },
      ];
  }
}

/** Signed in to with Google. */
export const isGoogle = (kind: StorageKind | null | undefined): boolean => kind === "google_drive";

export type Credentials = Record<string, string | undefined>;

/** Trimmed values; empty optional fields dropped. Returns the keys that are missing. */
export function normalizeCredentials(kind: CredentialKind, input: Credentials): { credentials: Credentials; missing: string[] } {
  const credentials: Credentials = {};
  const missing: string[] = [];
  for (const f of credentialFields(kind)) {
    const v = (input[f.key] ?? "").trim();
    if (v) credentials[f.key] = v;
    else if (!f.optional) missing.push(f.key);
  }
  if (kind === "s3" && credentials.endpoint) credentials.forcePathStyle = "true";
  return { credentials, missing };
}

/** Shown under the target name: "anna@example.com · nas.local:5006". */
export function accountLabel(kind: StorageKind, c: Credentials): string {
  const host = (u?: string) => {
    if (!u) return "";
    const m = /^[a-z]+:\/\/([^/]+)/i.exec(u);
    return m ? (m[1] as string) : u;
  };
  switch (kind) {
    case "webdav":
      return [c.username, host(c.url)].filter(Boolean).join(" · ");
    case "jianguoyun":
      return c.username ?? "";
    case "s3":
      return [c.bucket, host(c.endpoint) || c.region].filter(Boolean).join(" · ");
    case "google_drive":
      return [c.to, c.folder].filter(Boolean).join(" · ");
    default:
      return [c.to, host(c.baseUrl)].filter(Boolean).join(" · ");
  }
}

/** `nas.local:5006/dav`: how it is reached and a slash at the end make no other place of it. */
const placeOf = (url = "") => {
  const m = /^(?:[a-z]+:\/\/)?([^/]*)(.*?)\/*$/i.exec(url.trim());
  return m ? `${(m[1] as string).toLowerCase()}${m[2]}` : url;
};

/**
 * Whether both lead to the same files, so that a password or a key is all that has changed. What is known about the
 * files there holds only then: at another address, or for another user, they may be missing, and must not count as
 * deleted.
 */
export function samePlace(kind: CredentialKind, a: Credentials, b: Credentials): boolean {
  switch (kind) {
    case "webdav":
      return placeOf(a.url) === placeOf(b.url) && a.username === b.username;
    case "jianguoyun":
      return a.username === b.username;
    case "s3":
      return a.bucket === b.bucket && placeOf(a.endpoint) === placeOf(b.endpoint) && (a.region ?? "") === (b.region ?? "");
  }
}

/** The way back in after the place has shut its door, by what a pass stopped at (`syncCause`): the words of a button (i18n key), or null. */
export function wayBack(kind: StorageKind, cause: string): string | null {
  // Also when the folder is gone: signing in looks for it, and offers a new one.
  if (isGoogle(kind)) return cause === "er.sync.auth" || cause === "er.sync.forbidden" || cause === "er.sync.gone" ? "sv.signInAgain" : null;
  if (cause === "er.sync.auth") return isServerKind(kind) ? "sv.signInAgain" : kind === "s3" ? "m.sync.again.key" : "m.sync.again.password";
  if (cause === "er.sync.forbidden") return kind === "s3" ? "m.sync.again.key" : null;
  return cause === "er.sync.address" && (kind === "webdav" || kind === "s3") ? "m.sync.again.address" : null;
}

/** The library folder inside a drive: "/Freedomscan", "/自由掃描", … (same name as on device). A Freedomscan server holds nothing but the library, and in Google Drive its folder is held by its id (`lib/google/drive.ts`). */
export const syncRootPath = (kind: StorageKind, rootName: string) => (isServerKind(kind) || isGoogle(kind) ? "/" : `/${rootName}`);

/** Sync only PDFs dropped into the drive folder (the mobile library has no image documents). */
export const pdfOnly = (entry: { name?: string; path?: string }) => /\.pdf$/i.test(entry.name ?? entry.path ?? "");
