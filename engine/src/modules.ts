/**
 * Parts of the engine that load when they are first needed. Each is a script of its own next to
 * engine.html (`assets/engine/<name>.bin`): the page and its workers start fast, and a worker that
 * never opens a PDF never carries the code for it.
 *
 * A module's entry leaves a start function in `__fsModule`; see `pdf/index.ts` and `engine/build.mjs`.
 */
import { hostIo, readFile, type HostIo, type Task, type TaskContext } from "./runtime.ts";

type Tasks = Record<string, Task<unknown, unknown>>;
export type ModuleStart = (io: HostIo) => Tasks;
declare global {
  var __fsModule: ModuleStart | undefined;
}

const modules = new Map<string, Promise<Tasks>>();

function load(name: string): Promise<Tasks> {
  let m = modules.get(name);
  if (!m) {
    m = (async () => {
      const uri = (await hostIo().ask("asset", { name })) as string;
      const code = new TextDecoder().decode(await readFile(uri));
      // Indirect: runs in the global scope, not in this function's.
      (0, eval)(`${code}\n//# sourceURL=fs-${name}.js`);
      const start = globalThis.__fsModule;
      globalThis.__fsModule = undefined;
      if (!start) throw new Error(`the engine's ${name} part is damaged`);
      return start(hostIo());
    })();
    m.catch(() => modules.delete(name));
    modules.set(name, m);
  }
  return m;
}

/** The tasks of a module, by name; the types come from the module, its code only when one is called. */
export function tasksIn<T extends object>(module: string, names: Record<keyof T & string, true>): T {
  const call = (name: string) => async (params: unknown, ctx: TaskContext) => (await load(module))[name]!(params, ctx);
  return Object.fromEntries(Object.keys(names).map((n) => [n, call(n)])) as T;
}
