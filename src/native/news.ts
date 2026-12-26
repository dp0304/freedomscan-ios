/**
 * The news of the user's own server, made ready for this phone. `lib/server/news.ts` decides what they mean here; this
 * looks up what it goes by: which of the phone's papers and folders are meant, and what lies behind the lock of the ID
 * wallet.
 */
import { useSyncExternalStore } from "react";
import { libraryChanges } from "../lib/library/changes.ts";
import { serverCall, type ServerLogin } from "../lib/server/client.ts";
import { aimOf, linesOf, listNews, papersMeant, tellSeen, type Here, type NewsLine, type Paper, type ServerNote } from "../lib/server/news.ts";
import type { SyncSettings } from "../lib/settings.ts";
import type { Library } from "./library.ts";
import { requests } from "./requests.ts";
import { ServerStore } from "./server-store.ts";
import { serverFetch, syncController } from "./sync.ts";

export interface NewsState extends Pick<Here, "papers" | "lock"> {
  /** The newest first; null: not asked yet, or no server. */
  lines: NewsLine[] | null;
  error: unknown;
}

/** What is seen together is told together. */
const TOGETHER_MS = 300;
/** Files come in one after the other: what they have to do with the news is looked at when it is quiet. */
const QUIET_MS = 700;

/** With its time: something that was looked at becomes new again when more has happened. */
const markOf = (n: Pick<ServerNote, "id" | "at">): string => `${n.id} ${n.at}`;

class News extends ServerStore<NewsState> {
  private notes: readonly ServerNote[] | null = null;
  private folders: Here["folders"] = {};
  private baseUrl = "";
  /** Everything looked at here: an answer that is under way doesn't know of it yet. */
  private readonly seen = new Set<string>();
  private untold: string[] = [];
  private telling: ReturnType<typeof setTimeout> | null = null;
  private library: Library | null = null;
  private locks = false;
  /** Only the latest look at the library counts. */
  private round = 0;
  private waiting: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super({ lines: null, papers: {}, lock: null, error: null });
    libraryChanges.subscribe(() => {
      if (this.waiting) clearTimeout(this.waiting);
      this.waiting = setTimeout(() => void this.settle(), QUIET_MS);
    });
    requests.subscribe(() => void this.settle());
  }

  /** `locks`: the ID wallet has a lock. Until it is known what lies behind it, everything counts as locked. */
  open(target: SyncSettings | null, library: Library | null, locks: boolean): void {
    this.configure(target);
    this.library = library;
    this.locks = locks;
    this.set({ lines: null, papers: {}, lock: locks ? { ids: null } : null });
    void this.settle();
  }

  forget(): void {
    this.notes = null;
    this.folders = {};
    this.seen.clear();
    this.untold = [];
    if (this.telling) clearTimeout(this.telling);
    this.telling = null;
    this.round += 1;
  }

  protected async ask(login: ServerLogin): Promise<Partial<NewsState>> {
    const same = this.within();
    // What could not be told before.
    if (this.untold.length > 0) await this.tell();
    const notes = await listNews(serverFetch, login);
    const folders = notes.some((n) => aimOf(n.link)?.at === "folder") ? await foldersThere(login).catch(() => this.folders) : {};
    if (!same()) return {};
    this.notes = notes;
    this.folders = folders;
    this.baseUrl = login.baseUrl;
    await this.settle();
    return {};
  }

  private async settle(): Promise<void> {
    const { library, notes } = this;
    const asked = requests.get().list ?? [];
    const round = (this.round += 1);
    if (!library || (!notes && asked.length === 0)) return;
    const { repo } = library;
    const local = [...(await syncController.localIds(papersMeant(notes ?? [], asked)))];
    const [docs, own, ids, kinds] = await Promise.all([Promise.all(local.map(([, id]) => repo.getDocument(id))), repo.listFolders(), this.locks ? repo.findFolderByKey("ids") : null, repo.countByType()]);
    if (round !== this.round) return;
    const papers: Record<string, Paper> = {};
    local.forEach(([there], i) => {
      const d = docs[i];
      if (d) papers[there] = { id: d.id, type: d.type, folderPath: d.folderPath, updatedAt: d.updatedAt, versionNumber: d.versionNumber, trashedAt: d.trashedAt };
    });
    const lock = this.locks ? { ids } : null;
    const fresh = notes?.map((n) => (this.seen.has(markOf(n)) ? { ...n, fresh: false } : n));
    this.set({ papers, lock, lines: fresh ? linesOf(fresh, { baseUrl: this.baseUrl, papers, folders: this.folders, own, lock, reviews: kinds.some((k) => k.type === "mistake") }) : null });
  }

  /** Somebody has looked at these. */
  saw(ids: readonly string[]): void {
    this.mark((n) => ids.includes(n.id));
  }

  /** The requests of AIs were looked at themselves: the server's word about them is no news any more. */
  sawRequests(): void {
    this.mark((n) => n.kind === "ai_write_request");
  }

  private mark(which: (n: ServerNote) => boolean): void {
    const now = (this.notes ?? []).filter((n) => n.fresh && !this.seen.has(markOf(n)) && which(n));
    if (now.length === 0) return;
    for (const n of now) this.seen.add(markOf(n));
    this.untold.push(...now.map((n) => n.id));
    const { lines } = this.get();
    this.set({ lines: lines && lines.map((l) => (l.fresh && this.seen.has(markOf(l)) ? { ...l, fresh: false } : l)) });
    this.telling ??= setTimeout(() => void this.tell(), TOGETHER_MS);
  }

  private async tell(): Promise<void> {
    if (this.telling) clearTimeout(this.telling);
    this.telling = null;
    const same = this.within();
    const ids = this.untold.splice(0);
    try {
      await tellSeen(serverFetch, await this.login(), ids);
    } catch {
      // Told with the next question.
      if (same()) this.untold.push(...ids);
    }
  }
}

/** The server's folders: their paths by their ids. */
async function foldersThere({ baseUrl, accessToken }: ServerLogin): Promise<Record<string, string>> {
  const all = await serverCall<{ id: string; path: string }[]>(serverFetch, baseUrl, "GET /v1/folders", { token: accessToken });
  return Object.fromEntries(all.map((f) => [f.id, f.path]));
}

export const news = new News();

export const useNews = (): NewsState => useSyncExternalStore(news.subscribe, news.get);
