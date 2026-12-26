/**
 * Messages between the app (React Native, Hermes) and the engine page (WebView: a JIT, canvas
 * codecs, workers). Files travel as URIs; the engine reads them itself and hands results back as
 * base64 chunks, which the app writes to its cache.
 *
 * App → page: `window.__fs(json)`.
 * Page → app: one string. JSON, optionally followed by "\n" and a base64 body.
 */

/** Where a call runs. `ui`: answers a tap. `bg`: saves and batches. `live`: camera frames. `dom`: the page itself. */
export type Lane = "ui" | "bg" | "live" | "dom";

export interface EngineError {
  message: string;
  code?: string;
}

export type ToEngine =
  | { k: "call"; id: number; m: string; p: unknown; lane: Lane }
  | { k: "cancel"; id: number }
  | { k: "io"; id: number; ok: true; v: unknown; }
  | { k: "io"; id: number; ok: false; e: EngineError };

export type FromEngine =
  | { k: "ready"; ua: string; missing: string[] }
  | { k: "done"; id: number; v: unknown; ms: number }
  | { k: "fail"; id: number; e: EngineError }
  | { k: "prog"; id: number; f: number; n?: string }
  /** Write `body` to `<cache>/engine/<name>`; the reply is the file's uri. */
  | { k: "write"; id: number; name: string; append: boolean }
  /** Any other request to the app (native inference, assets…). `body` is optional. */
  | { k: "ask"; id: number; what: string; p: unknown }
  | { k: "log"; s: string };
