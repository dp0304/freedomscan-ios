/** Task name → implementation. Names are `area.action`; the app calls them through `engine.call`, typed from here. */
import type { ComposeTasks } from "./compose/tasks.ts";
import type { MathTasks } from "./math/tasks.ts";
import { tasksIn } from "./modules.ts";
import type { MtTasks } from "./mt/tasks.ts";
import type { OcrTasks } from "./ocr/tasks.ts";
import type { OutputTasks } from "./pdf/output.ts";
import type { PdfTasks } from "./pdf/tasks.ts";
import { EngineFailure, type Task, type TaskContext } from "./runtime.ts";
import { captureTasks } from "./tasks/capture.ts";
import { cleanTasks } from "./tasks/clean.ts";
import { copyTasks } from "./tasks/copies.ts";
import { countTasks } from "./tasks/count.ts";
import { eraseTasks } from "./tasks/erase.ts";
import { formulaTasks } from "./tasks/formula.ts";
import { idPhotoTasks } from "./tasks/idphoto.ts";
import { imageTasks } from "./tasks/image.ts";
import { inkTasks } from "./tasks/ink.ts";
import { photoTasks } from "./tasks/photo.ts";
import { studyTasks } from "./tasks/study.ts";
import { tamperTasks } from "./tasks/tamper.ts";
import { translateTasks } from "./tasks/translate.ts";
import { wordTasks } from "./tasks/words.ts";

export const tasks = {
  "engine.ping": (p: unknown) => p,
  ...captureTasks,
  ...cleanTasks,
  ...copyTasks,
  ...countTasks,
  ...eraseTasks,
  ...formulaTasks,
  ...idPhotoTasks,
  ...imageTasks,
  ...inkTasks,
  ...photoTasks,
  ...studyTasks,
  ...tamperTasks,
  ...translateTasks,
  ...wordTasks,
  // The rest is loaded with the first call, from `assets/engine/<part>.bin`: tasks that need pdf-lib,
  // pdf.js or the templates go there, small ones into `tasks/`.
  ...tasksIn<PdfTasks & OutputTasks>("pdf", {
    "pdf.compose": true,
    "pdf.info": true,
    "pdf.meta": true,
    "pdf.same": true,
    "pdf.text": true,
    "pdf.render": true,
    "pdf.whole": true,
    "pdf.compress": true,
    "pdf.encrypt": true,
    "pdf.decrypt": true,
    "text.pages": true,
    "pdf.closeUp": true,
    "pdf.pictures": true,
    "pdf.traces": true,
    "pdf.print": true,
    "pdf.tone": true,
    "office.write": true,
    "office.page": true,
    "office.sheets": true,
    "finance.invoices": true,
    "finance.statement": true,
    "finance.book": true,
    "forms.fields": true,
    "forms.write": true,
  }),
  ...tasksIn<OcrTasks>("ocr", { "text.read": true, "text.turn": true, "differ.find": true, "forms.find": true }),
  ...tasksIn<MathTasks>("math", { "math.html": true, "math.ml": true }),
  ...tasksIn<MtTasks>("mt", { "mt.translate": true }),
  ...tasksIn<ComposeTasks>("compose", {
    "image.long": true,
    "compose.templates": true,
    "compose.sample": true,
    "compose.collage": true,
    "compose.stamp": true,
    "compose.stampLayer": true,
    "compose.evidence": true,
    "compose.card": true,
    "compose.resume": true,
    "compose.document": true,
    "compose.blocks": true,
    "compose.idSheet": true,
    "compose.cardCopy": true,
    "compose.qr": true,
    "compose.barcode": true,
  }),
};

export type EngineTasks = typeof tasks;

export async function runTask(name: string, params: unknown, ctx: TaskContext): Promise<unknown> {
  const task = (tasks as unknown as Record<string, Task<unknown, unknown>>)[name];
  if (!task) throw new EngineFailure("unknown_task", `unknown engine task: ${name}`);
  return task(params, ctx);
}
