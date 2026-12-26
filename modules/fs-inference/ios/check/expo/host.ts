/**
 * Runs a native module of the phone in a process of its own on this Mac, and gives it to our
 * TypeScript like Expo does in the app. The other side is `Host` in ExpoModulesCore.swift.
 *
 *   const { native, stop } = startModule("/tmp/fs-inference-app", "FsInference");
 *   const { detectText } = await import("../../../../src/native/inference.ts"); // finds it through "expo"
 */
import { type ChildProcess, spawn } from "node:child_process";
import { registerHooks } from "node:module";
import { createInterface } from "node:readline";

type Listener = (body: never) => void;
export interface NativeModule {
  /** Whatever the module has: the callers know their own. */
  [name: string]: (...args: any[]) => Promise<any>;
}
export interface Running {
  native: NativeModule;
  /** Another module of the same program. */
  module(name: string): NativeModule;
  process: ChildProcess;
  /** What happens to an app: "background", "foreground", "active", "memory" (a warning) or "destroy". */
  lifecycle(event: string): Promise<void>;
  /** Makes a view, or gives one new props. */
  view(props: object, number?: number): Promise<number>;
  /** Calls a function of a view. */
  viewCall(view: number, name: string, ...args: unknown[]): Promise<unknown>;
  onView(event: string, f: (body: Record<string, unknown>) => void): void;
  /** Megabytes as the system counts them against an app: now, and at the highest. */
  memory(): Promise<{ now: number; peak: number }>;
  stop(): void;
}

const registry = new Map<string, NativeModule>();
let hooked = false;

function encode(v: unknown): unknown {
  if (v === undefined) return { $undefined: true };
  if (typeof v === "number" && !Number.isFinite(v)) return { $number: String(v) };
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Uint8Array) return { $u8: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") };
  if (ArrayBuffer.isView(v)) throw new Error("Expo takes no typed array but Uint8Array"); // it would end the call too
  if (Array.isArray(v)) return v.map(encode);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
}

function decode(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(decode);
  const o = v as Record<string, unknown>;
  if (typeof o.$u8 === "string") {
    // An array of its own, as Expo makes it, and not a part of Node's buffer pool.
    return Uint8Array.from(Buffer.from(o.$u8, "base64"));
  }
  if (typeof o.$number === "string") return Number(o.$number);
  if ("$undefined" in o) return undefined;
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
}

export function startModule(program: string, name: string, env: Record<string, string> = {}): Running {
  const child = spawn(program, { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...env } });
  const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, Set<Listener>>();
  const views = new Map<string, Set<(body: Record<string, unknown>) => void>>();
  let last = 0;
  let ended: Error | null = null;

  createInterface({ input: child.stdout! }).on("line", (line) => {
    const m = JSON.parse(line) as { id?: number; value?: unknown; error?: { code: string; message: string }; event?: string; body?: unknown; view?: number };
    if (m.event !== undefined) {
      const body = decode(m.body);
      if (m.view !== undefined) for (const f of views.get(m.event) ?? []) f(body as Record<string, unknown>);
      else for (const f of listeners.get(m.event) ?? []) f(body as never);
      return;
    }
    const w = waiting.get(m.id!);
    waiting.delete(m.id!);
    if (m.error) w?.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
    else w?.resolve(decode(m.value) as never);
  });
  child.on("exit", (code, signal) => {
    ended = new Error(`The module ended with ${signal ?? code}`);
    for (const w of waiting.values()) w.reject(ended);
    waiting.clear();
  });

  function send<T>(message: object): Promise<T> {
    if (ended) return Promise.reject(ended);
    const id = ++last;
    const answer = new Promise<T>((resolve, reject) => waiting.set(id, { resolve, reject }));
    child.stdin!.write(`${JSON.stringify({ id, ...message })}\n`);
    return answer;
  }

  const module = (name: string) => new Proxy({} as NativeModule, {
    get(_, key) {
      if (typeof key !== "string" || key === "then") return undefined;
      if (key === "addListener") {
        return (event: string, f: Listener) => {
          const set = listeners.get(event) ?? new Set();
          listeners.set(event, set.add(f));
          return { remove: () => set.delete(f) };
        };
      }
      return (...args: unknown[]) => {
        const answer = send({ module: name, name: key, args: args.map(encode) });
        answer.catch(() => {}); // callers of synchronous functions do not look at it
        return answer;
      };
    },
  });
  const native = module(name);
  registry.set(name, native);

  if (!hooked) {
    hooked = true;
    (globalThis as { __modules?: typeof registry }).__modules = registry;
    const source = 'const all = globalThis.__modules; export const requireOptionalNativeModule = (n) => all.get(n) ?? null; export const requireNativeModule = (n) => all.get(n);';
    registerHooks({ resolve: (specifier, context, next) => (specifier === "expo" || specifier === "expo-modules-core" ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true } : next(specifier, context)) });
  }

  return {
    native,
    module,
    process: child,
    lifecycle: (event) => send({ lifecycle: event }),
    memory: () => send({ memory: true }),
    view: (props, number) => send({ module: name, props: encode(props), ...(number === undefined ? {} : { view: number }) }),
    viewCall: (view, fn, ...args) => send({ module: name, view, name: fn, args: args.map(encode) }),
    onView(event, f) {
      const set = views.get(event) ?? new Set();
      views.set(event, set.add(f));
    },
    stop: () => void child.kill(),
  };
}
