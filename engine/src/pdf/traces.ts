/** P 圖檢測 for PDFs: what the file itself still knows of its past. */
import { inspectPdf, type PdfTraces } from "@freedomscan/pdf/traces";
import { checkpoint, readBytes, type TaskContext } from "../runtime.ts";

export async function traces(p: { uri: string }, ctx: TaskContext): Promise<PdfTraces> {
  return inspectPdf(await readBytes(p.uri), { checkpoint: () => checkpoint(ctx), onProgress: (f) => ctx.progress(f) });
}
