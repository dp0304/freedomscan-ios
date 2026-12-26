/**
 * What AIs ask for that the user has connected to their own server (§8.18). They can only ask; the answer is given on
 * `/news` or `/requests`. There is no push: `server-desk.ts` says when the server is asked.
 */
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { answerRequest, listRequests, type AiRequest, type ServerLogin } from "../lib/server/client.ts";
import { engine } from "./engine/index.ts";
import { netFile } from "./net.ts";
import { ServerStore } from "./server-store.ts";
import { serverFetch } from "./sync.ts";

export interface RequestsState {
  /** Newest first; null: not asked yet, or no server. */
  list: AiRequest[] | null;
  error: unknown;
}

export interface RequestPages {
  uri: string;
  /** In the PDF's points. */
  pages: { width: number; height: number }[];
}

class Requests extends ServerStore<RequestsState> {
  private seen = new Map<string, Promise<RequestPages>>();

  constructor() {
    super({ list: null, error: null });
  }

  protected async ask(login: ServerLogin): Promise<Partial<RequestsState>> {
    return { list: await listRequests(serverFetch, login) };
  }

  async answer(id: string, yes: boolean): Promise<AiRequest> {
    const done = await answerRequest(serverFetch, await this.login(), id, yes);
    this.set({ list: this.get().list?.map((r) => (r.id === id ? done : r)) ?? null, error: null });
    return done;
  }

  /** The pages as they would be after a yes, made by the server from the request itself. */
  pages(id: string): Promise<RequestPages> {
    const known = this.seen.get(id);
    if (known) return known;
    const read = async (): Promise<RequestPages> => {
      const { baseUrl, accessToken } = await this.login();
      const dir = new Directory(Paths.cache, "engine", "requests");
      dir.create({ intermediates: true, idempotent: true });
      const file = await netFile(`${baseUrl}/v1/proposals/${encodeURIComponent(id)}/preview`, new File(dir, `${id}.pdf`), { headers: { authorization: `Bearer ${accessToken}` }, idempotent: true });
      const { pages } = await engine.call("pdf.info", { uri: file.uri }, { lane: "ui" });
      return { uri: file.uri, pages: pages.map((p) => ({ width: p.widthPt, height: p.heightPt })) };
    };
    const reading = read();
    this.seen.set(id, reading);
    reading.catch(() => this.seen.delete(id));
    return reading;
  }

  /** The page was left: what the documents look like is not kept. */
  forget(): void {
    this.seen.clear();
    try {
      const dir = new Directory(Paths.cache, "engine", "requests");
      if (dir.exists) dir.delete();
    } catch {
      // swept at the next start
    }
  }
}

export const requests = new Requests();

export const useRequests = (): RequestsState => useSyncExternalStore(requests.subscribe, requests.get);
/** How many wait for an answer. */
export const useWaiting = (): number => useSyncExternalStore(requests.subscribe, () => requests.get().list?.filter((r) => r.status === "pending").length ?? 0);
