/** Pages of a document as picture files with names people recognise. */
import { File } from "expo-file-system";
import type { EngineImage } from "../lib/library/doc-engine.ts";
import { sharedJpeg } from "../lib/library/jpeg-turn.ts";
import { fileName } from "../lib/pictures/names.ts";
import { mimeOf, type OutFile } from "./deliver.ts";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";
import { cacheFile } from "./files.ts";

export interface PictureOptions {
  format: "jpg" | "png";
  /** Longest side in pixels; missing: as large as the page is. */
  maxSide?: number;
  /** 0..1 for JPG; missing: the page's own picture, not encoded again where that is a JPG already. */
  quality?: number;
}
export interface Progress {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** A fresh folder per job: files of the last one may still be read by another app. */
let job = 0;
const place = (name: string): File => {
  const f = cacheFile("pictures", `${Date.now().toString(36)}-${++job}`, name);
  if (f.exists) f.delete();
  return f;
};
const stopped = () => Object.assign(new Error("stopped"), { name: "AbortError" });

/** `pages`: keys with their place in the document (from 0), which goes into the file name. */
export async function pageFiles(docId: string, title: string, pages: readonly { key: string; index: number }[], total: number, o: PictureOptions, on: Progress = {}): Promise<OutFile[]> {
  const digits = String(total).length;
  const out: OutFile[] = [];
  for (const [i, p] of pages.entries()) {
    if (on.signal?.aborted) throw stopped();
    const pic = await docs.ensurePageImage(docId, p.key);
    const small = o.maxSide === undefined || Math.max(pic.width, pic.height) <= o.maxSide;
    const asIs = o.format === "jpg" && o.quality === undefined && small && /\.jpe?g$/i.test(pic.uri);
    const from = asIs
      ? pic.uri
      : (await engine.call("image.convert", { uris: [pic.uri], format: o.format, ...(small ? {} : { maxSide: o.maxSide }), quality: o.quality ?? 0.92 }, { lane: "bg", signal: on.signal }))[0]!.uri;
    const name = `${fileName(title)}${total > 1 ? ` ${String(p.index + 1).padStart(digits, "0")}` : ""}.${o.format}`;
    const to = place(name);
    if (asIs) await to.write(sharedJpeg(await new File(from).bytes()));
    else await new File(from).move(to);
    out.push({ uri: to.uri, name, mime: mimeOf(name) });
    on.onProgress?.(i + 1, pages.length);
  }
  return out;
}

/** The pages as the engine takes them, drawn first where they are still pages of a PDF. */
export async function pagePictures(docId: string, keys: readonly string[], on: Progress = {}): Promise<EngineImage[]> {
  const out: EngineImage[] = [];
  for (const key of keys) {
    if (on.signal?.aborted) throw stopped();
    const p = await docs.ensurePageImage(docId, key);
    out.push({ uri: p.uri, width: p.width, height: p.height });
    on.onProgress?.(out.length, keys.length);
  }
  return out;
}

/** Results of the engine under the names they should have outside. */
export async function named(uris: readonly string[], title: string): Promise<OutFile[]> {
  const out: OutFile[] = [];
  for (const [i, uri] of uris.entries()) {
    const ext = (uri.split(".").pop() ?? "jpg").toLowerCase();
    const name = `${fileName(title)}${uris.length > 1 ? ` ${String(i + 1).padStart(String(uris.length).length, "0")}` : ""}.${ext}`;
    const to = place(name);
    await new File(uri).move(to);
    out.push({ uri: to.uri, name, mime: mimeOf(name) });
  }
  return out;
}
