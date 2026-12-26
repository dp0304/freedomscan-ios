/** Entry of the engine's part for formulas (`assets/engine/math.bin`), loaded by `../modules.ts`. */
import type { ModuleStart } from "../modules.ts";
import { setHost } from "../runtime.ts";
import { mathTasks } from "./tasks.ts";

globalThis.__fsModule = (io) => {
  // This script has its own copy of `runtime.ts`.
  setHost(io);
  return mathTasks as unknown as ReturnType<ModuleStart>;
};
