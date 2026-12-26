/**
 * The app's side of the engine: typed calls, files, crash recovery. The engine page itself is
 * mounted once by `EngineHost`.
 *
 *   const { pages } = await engine.call("capture.photo", { uri, mode, options });
 *
 * Calls wait until the page is ready. When the system kills the page (memory pressure), calls that
 * were running are sent once more to the new page before they fail. The same when Android creates
 * the activity again (font size, language): the app goes on, but its views start over.
 */
import { Directory, File, Paths } from "expo-file-system";
import type { EngineTasks } from "../../../engine/src/registry.ts";
import type { FromEngine, Lane, ToEngine } from "./protocol.ts";

export type EngineMethod = keyof EngineTasks;
export type EngineParams<M extends EngineMethod> = Parameters<EngineTasks[M]>[0];
export type EngineResult<M extends EngineMethod> = Awaited<ReturnType<EngineTasks[M]>>;

export interface CallOptions {
  /** `ui` (default) answers a tap; `bg` for saves and batches; `live` for camera frames; `dom` for tasks that need the page. */
  lane?: Lane;
  signal?: AbortSignal;
  onProgress?: (fraction: number, note?: string) => void;
}

export class EngineCallError extends Error {
  readonly code: string | undefined;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "EngineCallError";
    this.code = code;
  }
}

export const isCancelled = (e: unknown): boolean => e instanceof EngineCallError && e.code === "cancelled";

interface Pending {
  method: string;
  params: unknown;
  lane: Lane;
  resolve(v: unknown): void;
  reject(e: Error): void;
  onProgress?: CallOptions["onProgress"];
  retried: boolean;
}

export type AskHandler = (params: unknown, body: string | null) => Promise<unknown> | unknown;

export type EngineState = "starting" | "ready" | "unsupported";

/** Builds for development say in the log what failed: screens and the background queue go on quietly. */
const TELL = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";

class EngineClient {
  /** The page that is connected. A page that was replaced may still talk: nobody listens to it, and it gets no answers. */
  private page: object | null = null;
  private inject: ((js: string) => void) | null = null;
  private ready = false;
  private next = 1;
  private readonly calls = new Map<number, Pending>();
  private readonly asks = new Map<string, AskHandler>();
  private readonly listeners = new Set<() => void>();
  /** Called to replace the page after a crash (set by the host). */
  private restart: (() => void) | null = null;
  state: EngineState = "starting";
  /** Browser features the page reported missing (old system WebView). */
  missing: string[] = [];
  userAgent = "";

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): EngineState => this.state;
  private setState(s: EngineState): void {
    this.state = s;
    for (const fn of this.listeners) fn();
  }

  /** Serve `ask` requests of engine tasks (native inference, assets). */
  handle(what: string, fn: AskHandler): void {
    this.asks.set(what, fn);
  }

  /** `page` stands for one page from its start to its end; its messages come with it. */
  attach(page: object, inject: (js: string) => void, restart: () => void): void {
    this.page = page;
    this.inject = inject;
    this.restart = restart;
    this.ready = false;
    this.setState("starting");
  }

  private post(m: ToEngine): void {
    // JSON is valid JavaScript apart from two line separators older engines reject in strings.
    this.inject?.(`window.__fs(${JSON.stringify(m).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")});true;`);
  }

  call<M extends EngineMethod>(method: M, params: EngineParams<M>, opts: CallOptions = {}): Promise<EngineResult<M>> {
    if (opts.signal?.aborted) return Promise.reject(new EngineCallError("cancelled", "cancelled"));
    if (this.state === "unsupported") return Promise.reject(new EngineCallError("The system WebView is too old", "unsupported"));
    const id = this.next++;
    const lane = opts.lane ?? "ui";
    return new Promise<EngineResult<M>>((resolve, reject) => {
      const p: Pending = { method, params, lane, resolve: resolve as (v: unknown) => void, reject, onProgress: opts.onProgress, retried: false };
      this.calls.set(id, p);
      opts.signal?.addEventListener("abort", () => {
        if (!this.calls.delete(id)) return;
        if (this.ready) this.post({ k: "cancel", id });
        reject(new EngineCallError("cancelled", "cancelled"));
      });
      if (this.ready) this.post({ k: "call", id, m: method, p: params, lane });
    });
  }

  /** The page went away: start a new one and send the running calls once more. */
  crashed(page: object): void {
    if (page !== this.page) return;
    this.ready = false;
    this.setState("starting");
    for (const [id, p] of [...this.calls]) {
      if (p.retried) {
        this.calls.delete(id);
        p.reject(new EngineCallError("The engine stopped while working on this page", "crashed"));
      } else p.retried = true;
    }
    this.restart?.();
  }

  onMessage(page: object, raw: string): void {
    if (page !== this.page) return;
    const nl = raw.indexOf("\n");
    const head = JSON.parse(nl < 0 ? raw : raw.slice(0, nl)) as FromEngine;
    switch (head.k) {
      case "ready": {
        this.userAgent = head.ua;
        this.missing = head.missing;
        if (head.missing.length > 0) {
          this.setState("unsupported");
          for (const p of this.calls.values()) p.reject(new EngineCallError("The system WebView is too old", "unsupported"));
          this.calls.clear();
          return;
        }
        this.ready = true;
        this.setState("ready");
        for (const [id, p] of this.calls) this.post({ k: "call", id, m: p.method, p: p.params, lane: p.lane });
        return;
      }
      case "done": {
        const p = this.calls.get(head.id);
        this.calls.delete(head.id);
        p?.resolve(head.v);
        return;
      }
      case "fail": {
        const p = this.calls.get(head.id);
        this.calls.delete(head.id);
        if (TELL && p) console.warn(`[engine] ${p.method}: ${head.e.message}${head.e.code ? ` (${head.e.code})` : ""}`);
        p?.reject(new EngineCallError(head.e.message, head.e.code));
        return;
      }
      case "prog":
        this.calls.get(head.id)?.onProgress?.(head.f, head.n);
        return;
      case "write":
        void this.write(head.id, head.name, head.append, raw.slice(nl + 1));
        return;
      case "ask":
        void this.answer(head.id, head.what, head.p, nl < 0 ? null : raw.slice(nl + 1));
        return;
      case "log":
        if (__DEV__) console.log("[engine]", head.s);
    }
  }

  /** Requests are numbered by the page that made them: an answer for an earlier page would reach the wrong one. */
  private reply(page: object | null, m: ToEngine): void {
    if (page === this.page) this.post(m);
  }

  private async write(id: number, name: string, append: boolean, base64: string): Promise<void> {
    const { page } = this;
    try {
      const f = new File(engineDir(), name);
      if (!append && !f.exists) f.create();
      await f.write(base64, { encoding: "base64", append });
      this.reply(page, { k: "io", id, ok: true, v: f.uri });
    } catch (e) {
      this.reply(page, { k: "io", id, ok: false, e: { message: e instanceof Error ? e.message : String(e), code: "write" } });
    }
  }

  private async answer(id: number, what: string, params: unknown, body: string | null): Promise<void> {
    const { page } = this;
    try {
      const h = this.asks.get(what);
      if (!h) throw new EngineCallError(`nothing handles ${what}`, "unavailable");
      this.reply(page, { k: "io", id, ok: true, v: (await h(params, body)) ?? null });
    } catch (e) {
      const err = e as { message?: string; code?: string };
      this.reply(page, { k: "io", id, ok: false, e: { message: err?.message ?? String(e), code: err?.code } });
    }
  }
}

let dir: Directory | null = null;
/** Files the engine writes. They live as long as the task they belong to (`src/native/leftovers.ts`). */
export function engineDir(): Directory {
  if (!dir) {
    dir = new Directory(Paths.cache, "engine");
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export const engine = new EngineClient();
