/**
 * Reading text on the phone. The engine's `text.read` works out order, paragraphs and tables; the
 * networks behind it run here. The library gets the reader at start and reads every scan by itself.
 */
import type { ScriptId } from "@freedomscan/ocr/scripts";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";
import { detectText, isAvailable, recognizeText, type DetectTextOptions, type RecognizeTextOptions } from "./inference.ts";
import { scriptModel, scriptsHere } from "./script-models.ts";

/** Goes up when networks or layout read pages noticeably better. 2: a page says which script it is in when nobody here can read it. */
export const READER = 2;

const jobs = new Map<string, AbortController>();

/** The engine can't send a signal along: it names its request and may ask to stop it. */
async function stoppable<T>(id: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const c = new AbortController();
  jobs.set(id, c);
  try {
    return await run(c.signal);
  } finally {
    jobs.delete(id);
  }
}

engine.handle("infer.detect", (p) => {
  const { job, ...o } = p as DetectTextOptions & { job: string };
  return stoppable(job, (signal) => detectText({ ...o, file: true, signal }));
});
engine.handle("infer.recognize", (p) => {
  const { job, script, ...o } = p as RecognizeTextOptions & { job: string; script?: ScriptId };
  return stoppable(job, async (signal) => {
    if (!script) return recognizeText({ ...o, signal });
    // A pack that is damaged or was just deleted reads nothing: the page keeps what the app's own reader found.
    const model = await scriptModel(script).catch(() => null);
    return model ? recognizeText({ ...o, model, signal }) : { lines: o.quads.map(() => ({ ids: [], probs: [], at: [], steps: 1 })) };
  });
});
engine.handle("infer.stop", (p) => jobs.get((p as { job: string }).job)?.abort());

if (isAvailable) {
  docs.setOcr({
    page: async (uri, { urgent, signal, script }) => ({
      ...(await engine.call("text.read", { uri, scripts: script === "base" ? [] : scriptsHere(), ...(script ? { script } : {}) }, { lane: urgent ? "ui" : "bg", ...(signal ? { signal } : {}) })),
      reader: READER,
    }),
  });
}
