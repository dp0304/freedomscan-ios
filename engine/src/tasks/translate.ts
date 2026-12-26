/**
 * Puts a translation on the page itself, set as the printed words were. `@freedomscan/studio/words` does the
 * setting, for the browser as well; `src/lib/translate/page.ts` says what goes where.
 */
import { setWords } from "@freedomscan/studio/words";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import type { Place, TranslateJob } from "../../../src/lib/translate/page.ts";
import { saveWithThumb } from "../pictures.ts";
import { checkpoint, ctx2d, decodeBitmap, makeCanvas, type Task, type TaskContext } from "../runtime.ts";

export interface TranslatedPage {
  picture: EnginePicture;
  places: Place[];
  /** Pieces whose words were not found on the page: they stay as they are. */
  failed: string[];
}

async function translate(p: { uri: string; jobs: TranslateJob[]; language: string; quality?: number }, ctx: TaskContext): Promise<TranslatedPage> {
  const bmp = await decodeBitmap(p.uri);
  const page = makeCanvas(bmp.width, bmp.height);
  const g = ctx2d(page);
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const { places, failed } = await setWords(g, p.jobs, p.language, { onProgress: (f) => ctx.progress(0.95 * f), pause: () => checkpoint(ctx) });
  return { picture: await saveWithThumb(page, "translated", p.quality ?? 0.92), places, failed };
}

export const translateTasks = { "words.translate": translate } satisfies Record<string, Task<never, unknown>>;
