/** Worker thread: runs pixel, OCR and document tasks; files and native calls go through the page. */
import type { FromWorker, ToWorker } from "./page.ts";
import { runTask } from "./registry.ts";
import { setHost, toEngineError } from "./runtime.ts";

/** The part of `DedicatedWorkerGlobalScope` used here (the project compiles with the DOM library). */
declare const self: {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(m: unknown, transfer: Transferable[]): void;
};

let nextIo = 1;
const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
const running = new Map<number, AbortController>();
const post = (m: FromWorker, transfer: Transferable[] = []): void => self.postMessage(m, transfer);

// `Omit` over a union keeps only the common keys; spell the requests out.
type IoRequest = { op: "read"; uri: string } | { op: "write"; name: string; data: Blob; append: boolean } | { op: "ask"; what: string; p: unknown; body?: ArrayBuffer };

function io<T>(req: IoRequest, transfer: Transferable[] = []): Promise<T> {
  const id = nextIo++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    post({ k: "io", id, ...req } as FromWorker, transfer);
  });
}

export function startWorker(): void {
  setHost({
    readFile: (uri) => io<ArrayBuffer>({ op: "read", uri }),
    writeFile: (name, bytes, append = false) => io<string>({ op: "write", name, data: bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart]), append }),
    ask: (what, p, body) => io<unknown>({ op: "ask", what, p, ...(body ? { body } : {}) }, body ? [body] : []),
  });
  self.onmessage = (e: MessageEvent<ToWorker>) => {
    const m = e.data;
    if (m.k === "io") {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.ok) p?.resolve(m.v);
      else p?.reject(new Error(m.e ?? "request failed"));
      return;
    }
    if (m.k === "cancel") {
      running.get(m.id)?.abort();
      return;
    }
    const ac = new AbortController();
    running.set(m.id, ac);
    const t0 = performance.now();
    runTask(m.m, m.p, { signal: ac.signal, progress: (f, n) => post({ k: "prog", id: m.id, f, ...(n ? { n } : {}) }) })
      .then(
        (v) => post({ k: "done", id: m.id, v, ms: Math.round(performance.now() - t0) }),
        (err) => post({ k: "fail", id: m.id, e: toEngineError(err) }),
      )
      .finally(() => running.delete(m.id));
  };
}
