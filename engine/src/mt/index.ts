/** Entry of the engine's part for translation (`assets/engine/mt.bin`), loaded by `../modules.ts`. */
import type { ModuleStart } from "../modules.ts";
import { setHost } from "../runtime.ts";
import { mtTasks } from "./tasks.ts";

globalThis.__fsModule = (io) => {
  // This script has its own copy of `runtime.ts`.
  setHost(io);
  return mtTasks as unknown as ReturnType<ModuleStart>;
};
