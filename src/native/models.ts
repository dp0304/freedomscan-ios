/**
 * Models that work without a network: what there is, how large, whether it is on the phone. Whoever
 * brings a model registers it once at start; the settings list shows what is registered and nothing else.
 *
 *   offlineModels.register(filePack({ id: "mt-en-zh", group: "translate", label: "tl.model.enzh", desc: "tl.model.enzh.d", files }));
 *   const uri = packUri("mt-en-zh", "model.bin");   // null until it is downloaded
 *   await offlineModels.fetch("mt-en-zh");          // download, e.g. from the translation screen
 */
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { BasicModeError, mayConnect } from "../lib/network.ts";
import { isAvailable } from "./inference.ts";
import { netDownload } from "./net.ts";

export type ModelGroup = "text" | "translate" | "formula" | "pictures";

export interface OfflineModel {
  id: string;
  group: ModelGroup;
  /** Catalogue keys of the name and of one line about it. */
  label: string;
  desc: string;
  /** Room it takes on the phone. */
  bytes: number;
  /** Part of the app: always there, can't be deleted. */
  builtIn?: boolean;
  ready(): boolean;
  download?(o: { onProgress: (share: number) => void; signal: AbortSignal }): Promise<void>;
  remove?(): void;
}

/** Why the last download didn't work: `aix.model.<fault>` says it. */
export type ModelFault = "basic" | "offline" | "space" | "damaged" | "failed";
export type ModelState = { kind: "ready" } | { kind: "absent"; failed?: ModelFault } | { kind: "loading"; share: number };

class Registry {
  private readonly models = new Map<string, OfflineModel>();
  private readonly loading = new Map<string, { share: number; stop: AbortController; done: Promise<void> }>();
  private readonly failed = new Map<string, ModelFault>();
  private readonly listeners = new Set<() => void>();
  private version = 0;

  register(...models: OfflineModel[]): void {
    for (const m of models) this.models.set(m.id, m);
    this.emit();
  }
  list(): OfflineModel[] {
    return [...this.models.values()];
  }
  state(id: string): ModelState {
    const m = this.models.get(id);
    const l = this.loading.get(id);
    if (l) return { kind: "loading", share: l.share };
    if (m?.builtIn || m?.ready()) return { kind: "ready" };
    const failed = this.failed.get(id);
    // It was basic mode that stopped it, and that has ended since.
    return { kind: "absent", ...(failed && !(failed === "basic" && mayConnect()) ? { failed } : {}) };
  }
  /** Goes on when the screen is left. Resolves when the model can be used, rejects when it can't. */
  fetch(id: string): Promise<void> {
    const m = this.models.get(id);
    if (!m) return Promise.reject(new Error(`unknown model ${id}`));
    if (m.builtIn || m.ready()) return Promise.resolve();
    const running = this.loading.get(id);
    if (running) return running.done;
    if (!m.download) return Promise.reject(new Error(`${id} cannot be downloaded`));
    const stop = new AbortController();
    this.failed.delete(id);
    const entry = { share: 0, stop, done: Promise.resolve() };
    this.loading.set(id, entry);
    let shown = 0;
    entry.done = m
      .download({
        signal: stop.signal,
        onProgress: (share) => {
          entry.share = share;
          // A list redraws a hundred times at most.
          if (share - shown >= 0.01) {
            shown = share;
            this.emit();
          }
        },
      })
      .catch((e: unknown) => {
        if (!stop.signal.aborted) this.failed.set(id, faultOf(e));
        throw e;
      })
      .finally(() => {
        this.loading.delete(id);
        this.emit();
      });
    // Who only watches the list does not have to catch it.
    entry.done.catch(() => undefined);
    this.emit();
    return entry.done;
  }
  cancel(id: string): void {
    this.loading.get(id)?.stop.abort();
  }
  remove(id: string): void {
    this.models.get(id)?.remove?.();
    this.emit();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  snapshot = (): number => this.version;
  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }
}

export const offlineModels = new Registry();

/** The registered models with their state, followed. */
export function useOfflineModels(): { model: OfflineModel; state: ModelState }[] {
  useSyncExternalStore(offlineModels.subscribe, offlineModels.snapshot);
  return offlineModels.list().map((model) => ({ model, state: offlineModels.state(model.id) }));
}

class Fault extends Error {
  readonly fault: "space" | "damaged";
  constructor(fault: "space" | "damaged") {
    super(fault);
    this.fault = fault;
  }
}
const faultOf = (e: unknown): ModelFault => (e instanceof Fault ? e.fault : e instanceof BasicModeError ? "basic" : /network|connect|resolve|host|timeout|timed out|offline/i.test(String(e)) ? "offline" : "failed");

// Files from the network --------------------------------------------------------------------------

export interface PackFile {
  /** Tried in this order. */
  urls: readonly string[];
  name: string;
  bytes: number;
  /** Lower case hex. A file that differs is thrown away. */
  sha256: string;
}

const packDir = (id: string): Directory => new Directory(Paths.document, "models", id);
/** Complete files have their final name; parts carry ".part". */
const packFile = (id: string, name: string): File => new File(packDir(id), name);

/** A downloaded file of a pack; null when it is not there. */
export function packUri(id: string, name: string): string | null {
  const f = packFile(id, name);
  return f.exists ? f.uri : null;
}

/** A model that consists of files to download, each checked by its hash. */
export function filePack(o: { id: string; group: ModelGroup; label: string; desc: string; files: readonly PackFile[] }): OfflineModel {
  const bytes = o.files.reduce((n, f) => n + f.bytes, 0);
  return {
    id: o.id,
    group: o.group,
    label: o.label,
    desc: o.desc,
    bytes,
    ready: () => o.files.every((f) => packFile(o.id, f.name).exists),
    remove: () => {
      const dir = packDir(o.id);
      if (dir.exists) dir.delete();
    },
    async download({ onProgress, signal }) {
      const missing = o.files.filter((f) => !packFile(o.id, f.name).exists);
      if (Paths.availableDiskSpace < missing.reduce((n, f) => n + f.bytes, 0) * 1.05 + 50e6) throw new Fault("space");
      packDir(o.id).create({ intermediates: true, idempotent: true });
      let before = bytes - missing.reduce((n, f) => n + f.bytes, 0);
      for (const f of missing) {
        await fetchFile(o.id, f, signal, (n) => onProgress(Math.min(1, (before + n) / bytes)));
        before += f.bytes;
      }
    },
  };
}

/** A download that is stopped doesn't always answer: "Stop" must work all the same. */
const stopped = (signal: AbortSignal): Promise<never> => new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("stopped")), { once: true }));

async function fetchFile(id: string, f: PackFile, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
  let last: unknown = new Error("no address");
  for (const url of f.urls) {
    const part = new File(packDir(id), `${f.name}.part`);
    if (part.exists) part.delete();
    try {
      await Promise.race([netDownload(url, part, { signal, onProgress: ({ bytesWritten }) => onBytes(bytesWritten) }), stopped(signal)]);
      if ((await part.digest("SHA-256")) !== f.sha256) throw new Fault("damaged");
      await part.move(packFile(id, f.name), { overwrite: true });
      return;
    } catch (e) {
      if (part.exists) part.delete();
      if (signal.aborted) throw e;
      last = e;
    }
  }
  throw last;
}

// Reading text is part of the app.
if (isAvailable) offlineModels.register({ id: "text", group: "text", label: "aix.model.text", desc: "aix.model.text.d", bytes: 31_040_000, builtIn: true, ready: () => true });
