/**
 * Reading text. The networks run in the app (`src/native/read-text.ts` answers `infer.*`), which
 * samples the lines from the full picture by itself; boxes, characters, order and layout are worked
 * out here, from a smaller copy.
 */
import { createOcrEngine, documentText, documentWords, type LineTokens, type OcrRuntime, type PageSource, type ScriptId } from "@freedomscan/ocr";
import { turnWords } from "../../../src/lib/library/page-geometry.ts";
import type { PageOcr } from "../../../src/lib/library/pages.ts";
import type { Rotation } from "../../../src/lib/pipeline/plan.ts";
import { checkpoint, EngineFailure, hostIo, loadPixels, readBytes, savePng, type TaskContext } from "../runtime.ts";
import { compareTasks } from "./compare.ts";
import { formTasks } from "./forms.ts";

/** Longest side of the copy the layout is worked out from: the same result as the full picture on nearly every page. */
const LAYOUT_SIDE = 2000;

/** How well the probed lines have to read for a page to be turned by them. */
const SURE = 0.7;

let serial = 0;
/** One request to the networks; aborting the task stops it in the app as well. */
async function infer<T>(what: "detect" | "recognize", params: object, signal?: AbortSignal): Promise<T> {
  const job = `${Date.now().toString(36)}-${serial++}`;
  const stop = () => void hostIo().ask("infer.stop", { job }).catch(() => undefined);
  signal?.addEventListener("abort", stop);
  try {
    return (await hostIo().ask(`infer.${what}`, { ...params, job })) as T;
  } catch (e) {
    throw signal?.aborted ? new EngineFailure("cancelled") : e;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/** The file of a page; parts of one are written to a file first. */
const fileOf = async (page: PageSource): Promise<string> => (typeof page.ref === "string" ? page.ref : (await savePng(page.pixels, "part")).uri);
const sizeOf = (page: PageSource) => ({ width: page.width ?? page.pixels.width, height: page.height ?? page.pixels.height });

const runtime: OcrRuntime = {
  async detectText({ page, maxSide, signal }) {
    const map = await infer<{ uri: string; width: number; height: number }>("detect", { image: await fileOf(page), side: maxSide }, signal);
    const { width, height } = sizeOf(page);
    return { data: await readBytes(map.uri), width: map.width, height: map.height, scaleX: width / map.width, scaleY: height / map.height };
  },
  async recognizeText({ page, quads, script, signal }) {
    return (await infer<{ lines: LineTokens[] }>("recognize", { image: await fileOf(page), quads, size: sizeOf(page), ...(script ? { script } : {}) }, signal)).lines;
  },
};
const ocr = createOcrEngine({ runtime });

const SHARES = new Set(["spans", "scores", "confidence"]);
/** Numbers as fine as they mean something: the page is stored as JSON, and most of it is numbers. */
function trim(v: unknown, digits: number, key = ""): unknown {
  if (typeof v === "number") return Number(v.toFixed(SHARES.has(key) ? 3 : digits));
  if (Array.isArray(v)) return v.map((x) => trim(x, digits, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x, digits, k)]));
  return v;
}

export interface ReadTextParams {
  uri: string;
  /** Readers for other scripts that are on the phone. */
  scripts?: ScriptId[];
  /** Somebody said what the page is written in; "base": Chinese, Japanese or Latin letters. */
  script?: ScriptId | "base";
}

/** What is written on a picture. Words are on the picture as it is, the layout is of the upright page. */
async function read({ uri, scripts = [], script }: ReadTextParams, ctx: TaskContext): Promise<PageOcr> {
  const { image, width, height } = await loadPixels(uri, LAYOUT_SIDE);
  await checkpoint(ctx);
  const doc = await ocr.read({ ref: uri, width, height, pixels: image }, { signal: ctx.signal, scripts, ...(script && script !== "base" ? { main: script } : {}), onProgress: (f) => ctx.progress(f) });
  const { timings: _timings, wants, ...page } = doc.pages[0]!;
  const layout = wants && script !== "base" ? { ...page, wants } : page;
  return {
    from: "ocr",
    text: documentText(doc),
    words: trim(turnWords(documentWords(doc)[0] ?? [], ((360 - layout.rotation) % 360) as Rotation), 4) as PageOcr["words"],
    languages: doc.languages,
    confidence: trim(doc.confidence, 3) as number,
    layout: trim(layout, 1) as NonNullable<PageOcr["layout"]>,
  };
}

export interface TurnParams {
  uri: string;
  width: number;
  height: number;
  /** As in `ReadTextParams`. */
  scripts?: ScriptId[];
}

/** Which way is up on a picture: the clockwise turn that makes it upright, 0 too when nobody can tell. */
async function turn({ uri, width, height, scripts = [] }: TurnParams, ctx: TaskContext): Promise<{ rotation: Rotation }> {
  // Only the networks look at the picture, and they take the file.
  const pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  const { rotation, confidence } = await ocr.uprightTurn({ ref: uri, width, height, pixels }, { signal: ctx.signal, scripts });
  return { rotation: confidence >= SURE ? rotation : 0 };
}

export const ocrTasks = { "text.read": read, "text.turn": turn, ...compareTasks, ...formTasks };
export type OcrTasks = typeof ocrTasks;
