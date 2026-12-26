/** Entry of the engine's part for reading text (`assets/engine/ocr.bin`), loaded by `../modules.ts`. */
import type { ModuleStart } from "../modules.ts";
import { setHost } from "../runtime.ts";
import { ocrTasks } from "./tasks.ts";

globalThis.__fsModule = (io) => {
  // This script has its own copy of `runtime.ts`.
  setHost(io);
  return ocrTasks as unknown as ReturnType<ModuleStart>;
};
