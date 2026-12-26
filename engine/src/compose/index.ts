/** Entry of the part for composed pages (`assets/engine/compose.bin`), loaded by `../modules.ts`. */
import type { ModuleStart } from "../modules.ts";
import { setHost } from "../runtime.ts";
import { composeTasks } from "./tasks.ts";

globalThis.__fsModule = (io) => {
  // This script has its own copy of `runtime.ts`.
  setHost(io);
  return composeTasks as unknown as ReturnType<ModuleStart>;
};
