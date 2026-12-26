/**
 * What the user's own server has to tell: the bell of its web pages. It writes the words itself, in the language of the
 * account. Here is what they mean on a phone: where each of them leads, what the phone says by itself already, and what
 * must not be read by whoever just holds it.
 */
import type { FolderRecord, ListedDocument } from "../library/types.ts";
import { sameName } from "../library/folder-path.ts";
import { isLocked } from "../rules.ts";
import { serverCall, ServerError, type AiRequest, type ServerFetch, type ServerLogin } from "./client.ts";

export interface ServerNote {
  id: string;
  /** One of `NotificationKind`; a server that is newer than the app may know more. */
  kind: string;
  title: string;
  body: string;
  /** The page of the server that it is about (`appLink` of the schema). */
  link: string | null;
  at: string;
  /** Nobody has looked at it yet, neither here nor in a browser. */
  fresh: boolean;
}

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Addresses that servers from before wrote, though their web pages had none like them: what was meant. */
const MEANT: readonly [RegExp, string][] = [
  [/^\/documents\/([^/?#]+)$/, "/d/$1"],
  [/^\/folders\/([^/?#]+)$/, "/documents?folder=$1"],
  [/^\/family$/, "/settings/family"],
  [/^\/study\/review$/, "/tools/mistake-book"],
];

export function readNote(raw: unknown): ServerNote | null {
  const n = raw as { id?: unknown; kind?: unknown; title?: unknown; body?: unknown; link?: unknown; createdAt?: unknown; readAt?: unknown } | null;
  const [id, title, at] = [text(n?.id), text(n?.title), text(n?.createdAt)];
  if (!id || !title || !at || Number.isNaN(Date.parse(at))) return null;
  // (Two slashes would be the address of another server.)
  const written = text(n?.link);
  const link = written && /^\/(?!\/)/.test(written) ? MEANT.reduce((l, [was, is]) => l.replace(was, is), written) : null;
  return { id, kind: text(n?.kind) ?? "", title, body: text(n?.body) ?? "", link, at, fresh: !n?.readAt };
}

/** The latest hundred, the newest first. */
export async function listNews(fetch: ServerFetch, login: ServerLogin): Promise<ServerNote[]> {
  const list = await serverCall<unknown>(fetch, login.baseUrl, "GET /v1/notifications", { token: login.accessToken });
  if (!Array.isArray(list)) throw new ServerError("other");
  return list.flatMap((n) => readNote(n) ?? []);
}

/** More at once is not taken. */
const TOGETHER = 100;

/** Somebody has looked at these: they are not new in the browser either. */
export async function tellSeen(fetch: ServerFetch, login: ServerLogin, ids: readonly string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += TOGETHER) {
    const some = ids.slice(i, i + TOGETHER);
    try {
      await serverCall(fetch, login.baseUrl, "POST /v1/notifications/read", { token: login.accessToken, body: { ids: some } });
    } catch (e) {
      if (!(e instanceof ServerError && e.status === 404)) throw e;
      // A server from before takes them one by one. One that is gone there is no news any more.
      for (const id of some) await serverCall(fetch, login.baseUrl, `POST /v1/notifications/${encodeURIComponent(id)}/read`, { token: login.accessToken, body: {} }).catch((e: unknown) => {
        if (!(e instanceof ServerError && e.status === 404)) throw e;
      });
    }
  }
}

// Where it leads ----------------------------------------------------------------------------------

/** What a page of the server is about. "page": the phone has none like it. */
export type Aim = { at: "document" | "folder"; id: string } | { at: "page" };

const plain = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function aimOf(link: string | null): Aim | null {
  if (!link) return null;
  const [, way = "", asked = ""] = /^([^?#]*)(?:\?([^#]*))?/.exec(link) ?? [];
  const [, first = "", second] = way.split("/");
  if (first === "d" && second) return { at: "document", id: plain(second) };
  const folder = first === "documents" && asked.split("&").find((p) => p.startsWith("folder="))?.slice("folder=".length);
  if (folder) return { at: "folder", id: plain(folder) };
  // (The phone has a page of reminders, too, but not the one that is meant: a reminder that belongs to no document is only
  // known to the server.)
  return { at: "page" };
}

/** Where a tap leads. */
export type Go =
  | { to: "document"; id: string }
  | { to: "folder"; path: string }
  /** The phone has no screen for it: the server's own page. */
  | { to: "web"; url: string };

/** A document of this phone, as far as it matters here. */
export type Paper = Pick<ListedDocument, "id" | "type" | "folderPath" | "updatedAt" | "versionNumber" | "trashedAt">;

/** What the phone knows about what is meant. */
export interface Here {
  /** Where the server's pages are. */
  baseUrl: string;
  /** The documents of this phone by their ids on the server. */
  papers: Readonly<Record<string, Paper>>;
  /** The server's folders by their ids there: their paths. */
  folders: Readonly<Record<string, string>>;
  /** Those of this phone. */
  own: readonly Pick<FolderRecord, "path">[];
  /** The ID wallet has a lock: the folder that belongs to it. Null: it has none. */
  lock: { ids: FolderRecord | null } | null;
  /** There are exercises in the mistakes book of this phone: it asks for them itself. */
  reviews: boolean;
}

export interface NewsLine extends Omit<ServerNote, "link"> {
  go: Go | null;
  /** The paper it is about, when it is on this phone. */
  paper: Paper | null;
  /** About something that belongs behind the lock of the ID wallet, or may: neither its words nor its picture. */
  locked: boolean;
}

/** With a lock: a paper or a folder nobody can judge here is taken for one that belongs behind it. */
const paperLocked = (serverId: string | null, { papers, lock }: Pick<Here, "papers" | "lock">): boolean => {
  const paper = serverId === null ? undefined : papers[serverId];
  return lock !== null && (!paper || isLocked(paper, lock.ids));
};
const folderLocked = (path: string | undefined, { lock }: Pick<Here, "lock">): boolean => lock !== null && (path === undefined || isLocked({ type: "other", folderPath: path }, lock.ids));

/** What the phone says by itself: its reminders ring by its own clock, and what an AI asks for stands there as a question. */
function saysItself(kind: string, aim: Aim | null, here: Here): boolean {
  if (kind === "reminder_due") return aim?.at === "document" && aim.id in here.papers;
  return kind === "ai_write_request" || (kind === "mistake_review" && here.reviews);
}

export function linesOf(notes: readonly ServerNote[], here: Here): NewsLine[] {
  return notes.flatMap(({ link, ...note }): NewsLine[] => {
    const aim = aimOf(link);
    if (saysItself(note.kind, aim, here)) return [];
    const web: Go | null = link === null ? null : { to: "web", url: `${here.baseUrl}${link}` };
    if (aim?.at === "document") {
      const paper = here.papers[aim.id];
      // One that was thrown away here is in the trash of the server, too: there is nothing to go to.
      const there = paper && !paper.trashedAt ? paper : null;
      return [{ ...note, go: there ? { to: "document", id: there.id } : paper ? null : web, paper: there, locked: paperLocked(aim.id, here) }];
    }
    if (aim?.at === "folder") {
      const path = here.folders[aim.id];
      const own = path === undefined ? undefined : here.own.find((f) => sameName(f.path, path));
      return [{ ...note, go: own ? { to: "folder", path: own.path } : web, paper: null, locked: folderLocked(path, here) }];
    }
    return [{ ...note, go: web, paper: null, locked: false }];
  });
}

/** What an AI asks for is about a paper behind the lock, or may be. */
export const requestLocked = (r: Pick<AiRequest, "documentId">, here: Pick<Here, "papers" | "lock">): boolean => paperLocked(r.documentId, here);

/** The ids of all documents on the server that a list is about. */
export const papersMeant = (notes: readonly ServerNote[], requests: readonly AiRequest[]): string[] => [
  ...new Set([...notes.flatMap((n) => aimOf(n.link) ?? []).flatMap((a) => (a.at === "document" ? [a.id] : [])), ...requests.flatMap((r) => [r.documentId ?? [], r.resultId ?? []].flat())]),
];
