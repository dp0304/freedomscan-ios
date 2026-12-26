/** Entry of the engine's PDF part (`assets/engine/pdf.bin`), loaded by `../modules.ts`. */
import type { ModuleStart } from "../modules.ts";
import { setHost } from "../runtime.ts";
import { outputTasks } from "./output.ts";
import { pdfTasks } from "./tasks.ts";

globalThis.__fsModule = (io) => {
  // This script has its own copy of `runtime.ts`.
  setHost(io);
  return { ...pdfTasks, ...outputTasks } as unknown as ReturnType<ModuleStart>;
};
