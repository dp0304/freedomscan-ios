/**
 * Signed out and in again, or the same server under another address: nothing is noted any more about which paper here
 * is which over there. A drive gives back the bytes it was given, and by them the engine knows a file again. A server
 * writes a new name or folder into the file itself, so whatever was renamed or moved once looks as if it had been
 * changed on both sides: the library had it twice after that, the second time as a conflict.
 *
 * So a paper that is fetched for the first time is compared with the one here. When that has the same pages and knows
 * everything the other one says, the engine gets the file from here, and finds what it knows. What only this phone
 * knows is sent by the next pass (`SqlSyncStore.owed`): it was changed while nobody was signed in, or the server is
 * older than the app and could not read what the file says about itself.
 */
import type { DocumentMeta } from "@freedomscan/schema";
import type { StorageProvider } from "@freedomscan/sync";
import { joinPath } from "../library/files.ts";
import { pdfPathOf } from "../library/place.ts";
import type { DocumentRecord, LibraryRepository } from "../library/types.ts";
import type { SqlSyncStore } from "./store.ts";

export interface KnownAgainDeps {
  store: SqlSyncStore;
  repo: Pick<LibraryRepository, "getDocument" | "documentAt">;
  /** What the app wrote into the PDF; null for files of others. Throws when it can't be told just now: the paper waits. */
  readMeta: (pdf: Uint8Array) => Promise<DocumentMeta | null>;
  /** Does this file of the library show the same pages as that one? */
  samePages: (path: string, pdf: Uint8Array) => Promise<boolean>;
}

type Said = Pick<DocumentMeta, "type" | "documentDate" | "tags" | "fields" | "reminders" | "sensitivity">;

/**
 * Whether `one` says something the other doesn't. The name isn't asked for: like the folder it follows the server. And
 * what each side works out for itself (the days of a contract, how sure a reader was, the version) is no news.
 */
export function saysMore(one: Said, other: Said): boolean {
  const has = <T>(list: readonly T[], x: T, of: (x: T) => unknown) => list.some((y) => JSON.stringify(of(x)) === JSON.stringify(of(y)));
  return (
    (one.type !== "other" && one.type !== other.type) ||
    (!!one.documentDate && one.documentDate !== other.documentDate) ||
    (one.sensitivity === "sensitive" && other.sensitivity !== "sensitive") ||
    one.tags.some((t) => !other.tags.includes(t)) ||
    one.fields.some((f) => !has(other.fields, f, ({ key, value }) => [key, value])) ||
    one.reminders.some((r) => r.kind === "custom" && !has(other.reminders, r, ({ kind, title, dueDate }) => [kind, title, dueDate]))
  );
}

/** The server as the engine sees it during a pass: a paper that is here already comes with the bytes it has here. */
export function knownAgain(server: StorageProvider, d: KnownAgainDeps): StorageProvider {
  /** Where the papers over there lie, by their id. */
  const places = new Map<string, string>();

  /** One that is ready and has no counterpart over there yet: a copy still says the id of its original. */
  const free = async (id: string | null): Promise<DocumentRecord | null> => {
    const doc = id === null ? null : await d.repo.getDocument(id);
    return doc && !doc.trashedAt && doc.fileStatus === "ready" && !(await d.store.get(doc.id))?.remoteId ? doc : null;
  };

  /** By its id. A server that couldn't read the file gave it another one: then by its place, unless the one here is over there, too. */
  const counterpart = async (ref: string, id: string | undefined): Promise<DocumentRecord | null> => {
    const own = await free(id ?? null);
    const place = places.get(ref);
    if (own || place === undefined) return own;
    const there = await d.repo.documentAt(joinPath(place));
    return there !== null && places.has(there) ? null : free(there);
  };

  const fromHere = async (ref: string, pdf: Uint8Array): Promise<Uint8Array | null> => {
    // Known: what is new over there is meant to come in.
    if ((await d.store.localIds([ref])).size > 0) return null;
    const theirs = await d.readMeta(pdf);
    const doc = await counterpart(ref, theirs?.id);
    if (!doc || (theirs && saysMore(theirs, doc.meta))) return null;
    const here = await d.store.readFile(doc.id);
    if (!here || sameBytes(here, pdf) || !(await d.samePages(pdfPathOf(doc), pdf).catch(() => false))) return null;
    if (theirs && saysMore(doc.meta, theirs)) d.store.owed.add(doc.id);
    return here;
  };

  return new Proxy(server, {
    get(target, prop, receiver) {
      if (prop === "changes")
        return async (cursor: string | null) => {
          const set = await target.changes(cursor);
          for (const c of set.changes) if (c.type === "upsert") places.set(c.entry.id, c.entry.path);
          return set;
        };
      if (prop === "read")
        return async (ref: string) => {
          const pdf = await target.read(ref);
          return (await fromHere(ref, pdf)) ?? pdf;
        };
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
