/** The library's heavy work (`DocEngine`), done by the engine page. */
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import type { DocEngine, EnginePicture } from "../lib/library/doc-engine.ts";
import { DocsError, type DocsErrorCode } from "../lib/library/pages.ts";
import { renderFull } from "./capture.ts";
import { engine, engineDir, EngineCallError, type CallOptions } from "./engine/index.ts";

/** Codes of `PdfError` and of the engine → what the library and its screens know. */
const CODES: Record<string, DocsErrorCode> = {
  encrypted: "encrypted",
  wrong_password: "wrong_password",
  invalid_pdf: "damaged",
  damaged: "damaged",
  bad_image: "damaged",
  unsupported_image: "undrawn",
  cancelled: "cancelled",
};

export function docsError(e: unknown): DocsError {
  if (e instanceof DocsError) return e;
  const code = e instanceof EngineCallError ? e.code : undefined;
  return new DocsError((code && CODES[code]) || "failed", e instanceof Error ? e.message : String(e));
}

async function run<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    throw docsError(e);
  }
}

const BG: CallOptions = { lane: "bg" };

/** Pictures the WebView can't decode (HEIC on Android) go through the system's decoder first. */
async function asJpeg(uri: string): Promise<string> {
  const ref = await ImageManipulator.manipulate(uri).renderAsync();
  return (await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 })).uri;
}

async function readImage(uri: string, name: string): Promise<EnginePicture & { photo?: string }> {
  try {
    return await engine.call("image.read", { uri, name });
  } catch (e) {
    if (!(e instanceof EngineCallError) || e.code !== "bad_image") throw e;
    return engine.call("image.read", { uri: await asJpeg(uri).catch(() => Promise.reject(e)), name });
  }
}

export const docEngine: DocEngine = {
  compose: (job) => run(engine.call("pdf.compose", job, BG)),
  pdfInfo: (uri, password) => run(engine.call("pdf.info", { uri, ...(password !== undefined ? { password } : {}) })),
  decrypt: (uri, password) => run(engine.call("pdf.decrypt", { uri, password })),
  encrypt: (uri, password, name) => run(engine.call("pdf.encrypt", { uri, password, name })),
  drawPdf: (uri, pages, opts) => run(engine.call("pdf.render", { uri, pages, maxSide: opts.maxSide }, { lane: opts.urgent ? "ui" : "bg" })),
  wholePage: async (uri, page) => void (await run(engine.call("pdf.whole", { uri, page }, { lane: "ui" }))),
  fillForm: (uri, values, opts) => run(engine.call("forms.write", { uri, values, ...opts }, { lane: "ui" })),
  pdfText: (uri, pages) => run(engine.call("pdf.text", { uri, pages }, BG)),
  layoutText: (uri, opts) => run(engine.call("text.pages", { uri, ...opts })),
  readImage: (uri, name) => run(readImage(uri, name)),
  thumbs: (uris) => run(engine.call("image.thumbs", { uris })),
  burn: (base, paint) => run(engine.call("layers.burn", { base, paint })),
  turn: (uri, degrees) => run(engine.call("image.turn", { uri, degrees })),
  renderPage: async ({ mode, options, page }, o) => (await run(renderFull(mode, options, [page], o?.urgent ? { lane: "ui" } : {})))[0]!,
  discard(uri) {
    // Only what the engine wrote: `readImage` may have given the caller's own file back.
    if (!uri.startsWith(engineDir().uri)) return;
    try {
      new File(uri).delete();
    } catch {
      // cleaned with the cache
    }
  },
};
