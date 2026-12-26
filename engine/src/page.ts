/** Page thread: talks to the app, reads files, runs the worker pool and the tasks that need a DOM. */
import type { FromEngine, Lane, ToEngine } from "../../src/native/engine/protocol.ts";
import { runTask } from "./registry.ts";
import { setHost, toEngineError, type HostIo } from "./runtime.ts";

type Rn = { postMessage(s: string): void };
declare global {
  interface Window {
    ReactNativeWebView?: Rn;
    __fs?: (json: string | ToEngine) => void;
  }
}

const rn = (): Rn => window.ReactNativeWebView ?? { postMessage: () => {} };
function send(msg: FromEngine, body?: string): void {
  rn().postMessage(body === undefined ? JSON.stringify(msg) : `${JSON.stringify(msg)}\n${body}`);
}

// ---------------------------------------------------------------------------------------------
// Files and requests to the app
// ---------------------------------------------------------------------------------------------

let nextIo = 1;
const pendingIo = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();

function request(make: (id: number) => FromEngine, body?: string): Promise<unknown> {
  const id = nextIo++;
  return new Promise((resolve, reject) => {
    pendingIo.set(id, { resolve, reject });
    send(make(id), body);
  });
}

function readFile(uri: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("GET", uri);
    x.responseType = "arraybuffer";
    x.onload = () => {
      const buf = x.response as ArrayBuffer | null;
      if (buf && buf.byteLength > 0) resolve(buf);
      else reject(new Error(`empty file: ${uri}`));
    };
    x.onerror = () => reject(new Error(`cannot read ${uri}`));
    x.send();
  });
}

/** Bytes of a file per message (2 MB of base64): keeps the app's thread responsive. */
const CHUNK = 1536 * 1024;

function base64Of(data: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = r.result as string;
      resolve(s.slice(s.indexOf(",") + 1));
    };
    r.onerror = () => reject(new Error("cannot encode file"));
    r.readAsDataURL(data);
  });
}

async function writeFile(name: string, bytes: Blob | ArrayBuffer | Uint8Array, append = false): Promise<string> {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart]);
  let uri = "";
  // Encoded piece by piece: the text of a whole PDF would need more memory than a phone's page has.
  for (let at = 0; at === 0 || at < blob.size; at += CHUNK) {
    const part = await base64Of(blob.slice(at, at + CHUNK));
    uri = (await request((id) => ({ k: "write", id, name, append: append || at > 0 }), part)) as string;
  }
  return uri;
}

const io: HostIo = {
  readFile,
  writeFile,
  async ask(what, p, body) {
    const b64 = body ? await base64Of(new Blob([body])) : undefined;
    return request((id) => ({ k: "ask", id, what, p }), b64);
  },
};

// ---------------------------------------------------------------------------------------------
// Workers
// ---------------------------------------------------------------------------------------------

export type ToWorker =
  | { k: "call"; id: number; m: string; p: unknown }
  | { k: "cancel"; id: number }
  | { k: "io"; id: number; ok: boolean; v?: unknown; e?: string };
export type FromWorker =
  | { k: "done"; id: number; v: unknown; ms: number }
  | { k: "fail"; id: number; e: { message: string; code?: string } }
  | { k: "prog"; id: number; f: number; n?: string }
  | { k: "io"; id: number; op: "read"; uri: string }
  | { k: "io"; id: number; op: "write"; name: string; data: Blob; append: boolean }
  | { k: "io"; id: number; op: "ask"; what: string; p: unknown; body?: ArrayBuffer }
  | { k: "log"; s: string };

let workerUrl = "";
class LaneWorker {
  private w: Worker | null = null;
  /** Calls the worker is running. */
  readonly calls = new Set<number>();

  private get(): Worker {
    if (this.w) return this.w;
    const w = new Worker(workerUrl);
    w.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    w.onerror = (e) => {
      // A worker that died takes its calls with it; the next call starts a new one.
      for (const id of this.calls) send({ k: "fail", id, e: { message: e.message || "engine worker failed", code: "worker" } });
      this.calls.clear();
      this.w?.terminate();
      this.w = null;
    };
    this.w = w;
    return w;
  }

  private onMessage(m: FromWorker): void {
    switch (m.k) {
      case "done":
      case "fail":
        this.calls.delete(m.id);
        send(m);
        return;
      case "prog":
      case "log":
        send(m);
        return;
      case "io":
        void this.serve(m);
    }
  }

  private async serve(m: Extract<FromWorker, { k: "io" }>): Promise<void> {
    const reply = (r: ToWorker, transfer: Transferable[] = []) => this.w?.postMessage(r, transfer);
    try {
      if (m.op === "read") {
        const v = await readFile(m.uri);
        reply({ k: "io", id: m.id, ok: true, v }, [v]);
      } else if (m.op === "write") reply({ k: "io", id: m.id, ok: true, v: await writeFile(m.name, m.data, m.append) });
      else reply({ k: "io", id: m.id, ok: true, v: await io.ask(m.what, m.p, m.body) });
    } catch (e) {
      reply({ k: "io", id: m.id, ok: false, e: toEngineError(e).message });
    }
  }

  call(id: number, m: string, p: unknown): void {
    this.calls.add(id);
    this.get().postMessage({ k: "call", id, m, p } satisfies ToWorker);
  }
  cancel(id: number): void {
    if (this.calls.has(id)) this.w?.postMessage({ k: "cancel", id } satisfies ToWorker);
  }
}

const lanes: Record<Exclude<Lane, "dom">, LaneWorker> = { ui: new LaneWorker(), bg: new LaneWorker(), live: new LaneWorker() };
const domCalls = new Map<number, AbortController>();

function receive(raw: string | ToEngine): void {
  const msg = typeof raw === "string" ? (JSON.parse(raw) as ToEngine) : raw;
  switch (msg.k) {
    case "io": {
      const p = pendingIo.get(msg.id);
      pendingIo.delete(msg.id);
      if (msg.ok) p?.resolve(msg.v);
      else p?.reject(Object.assign(new Error(msg.e.message), { code: msg.e.code }));
      return;
    }
    case "cancel":
      domCalls.get(msg.id)?.abort();
      for (const l of Object.values(lanes)) l.cancel(msg.id);
      return;
    case "call": {
      if (msg.lane !== "dom") {
        lanes[msg.lane].call(msg.id, msg.m, msg.p);
        return;
      }
      const ac = new AbortController();
      domCalls.set(msg.id, ac);
      const t0 = performance.now();
      runTask(msg.m, msg.p, { signal: ac.signal, progress: (f, n) => send({ k: "prog", id: msg.id, f, ...(n ? { n } : {}) }) })
        .then(
          (v) => send({ k: "done", id: msg.id, v, ms: Math.round(performance.now() - t0) }),
          (e) => send({ k: "fail", id: msg.id, e: toEngineError(e) }),
        )
        .finally(() => domCalls.delete(msg.id));
    }
  }
}

/** Features tasks rely on; anything missing is reported so the app can say what to update. */
function missingFeatures(): string[] {
  const out: string[] = [];
  if (typeof OffscreenCanvas === "undefined") out.push("OffscreenCanvas");
  if (typeof createImageBitmap === "undefined") out.push("createImageBitmap");
  if (typeof Worker === "undefined") out.push("Worker");
  return out;
}

export function startPage(source: string): void {
  setHost(io);
  workerUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  window.__fs = receive;
  send({ k: "ready", ua: navigator.userAgent, missing: missingFeatures() });
}
