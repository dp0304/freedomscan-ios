/** Tasks behind "convert", "compress" and "print": files made from finished documents. */
import type { Task } from "../runtime.ts";
import { closeUp } from "./closeup.ts";
import { financeTasks } from "./finance.ts";
import { formTasks } from "./forms.ts";
import { officeTasks } from "./office.ts";
import { storedPictures } from "./pictures.ts";
import { printSheets, tonedPicture } from "./print.ts";
import { traces } from "./traces.ts";

export const outputTasks = {
  ...officeTasks,
  ...financeTasks,
  ...formTasks,
  "pdf.closeUp": closeUp,
  "pdf.pictures": storedPictures,
  "pdf.print": printSheets,
  "pdf.tone": tonedPicture,
  "pdf.traces": traces,
} satisfies Record<string, Task<never, unknown>>;

export type OutputTasks = typeof outputTasks;
