/** Files for the engine beyond reading and writing: its own parts, and copying file to file (scans into a PDF). */
import { File, FileMode } from "expo-file-system";
import { appFile } from "../app-files.ts";
import { engine, engineDir } from "./client.ts";

export const PAGE = require("../../../assets/engine/engine.html") as number;

/** Built by `node engine/build.mjs` next to engine.html. */
const PARTS: Record<string, number> = {
  pdf: require("../../../assets/engine/pdf.bin") as number,
  compose: require("../../../assets/engine/compose.bin") as number,
  ocr: require("../../../assets/engine/ocr.bin") as number,
  math: require("../../../assets/engine/math.bin") as number,
  mt: require("../../../assets/engine/mt.bin") as number,
  pdfdata: require("../../../assets/engine/pdfdata.bin") as number,
  imaging: require("../../../assets/engine/imaging.bin") as number,
};
export const ENGINE_FILES = [PAGE, ...Object.values(PARTS)];

/** Bytes that pass through this thread's memory at a time. */
const CHUNK = 1024 * 1024;

/**
 * Copy a file, or what lies between `start` and `end`, to the end of one in the engine's folder: the
 * pictures of a PDF never cross the bridge. `size`: how large the file it came from is by now.
 */
async function append(p: { name: string; from: string; start: number; end: number }): Promise<{ uri: string; bytes: number; size: number }> {
  const to = new File(engineDir(), p.name);
  if (!to.exists) to.create();
  const before = to.size;
  const source = new File(p.from).open(FileMode.ReadOnly);
  const target = to.open(FileMode.Append);
  const size = source.size ?? 0;
  let bytes = 0;
  try {
    if (p.start > 0) source.offset = p.start;
    while (p.start + bytes < p.end) {
      const part = await source.readBytes(Math.min(CHUNK, p.end - p.start - bytes));
      if (part.length === 0) break;
      await target.writeBytes(part);
      bytes += part.length;
    }
  } finally {
    source.close();
    target.close();
  }
  // On a full phone the last part can be cut short without an error, and every page after it would be broken.
  if (to.size !== before + bytes) throw new Error("ENOSPC: the picture did not fit");
  return { uri: to.uri, bytes, size };
}

async function asset(p: { name: string }): Promise<string> {
  const id = PARTS[p.name];
  if (id === undefined) throw new Error(`the engine has no part named ${p.name}`);
  return appFile(id);
}

engine.handle("file.append", (p) => append(p as Parameters<typeof append>[0]));
/** Changes whenever the file does. */
engine.handle("file.stamp", (p) => {
  const f = new File((p as { uri: string }).uri);
  return `${f.size}-${f.modificationTime}`;
});

engine.handle("asset", (p) => asset(p as { name: string }));
