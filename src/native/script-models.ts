/**
 * Readers for further scripts: Korean, Cyrillic, Thai, Arabic, Greek, Devanagari. Each is one network of 8 to 13 MB
 * (PaddleOCR, Apache-2.0), downloaded once when a page needs it (`PageOcr.layout.wants`). From then on the engine asks
 * it about every line that the reader of the app itself can't read; nobody has to choose a language.
 */
import { SCRIPT_IDS, SCRIPT_READERS, type ScriptId } from "@freedomscan/ocr/scripts";
import { docs } from "./docs.ts";
import { isAvailable, loadModel, releaseModel } from "./inference.ts";
import { filePack, offlineModels, packUri } from "./models.ts";

export const packOf = (id: ScriptId): string => `read-${id}`;
const modelOf = (id: ScriptId): string => `rec-${id}`;

if (isAvailable) offlineModels.register(...SCRIPT_IDS.map((id) => filePack({ id: packOf(id), group: "text", label: `rd.pack.${id}`, desc: `rd.pack.${id}.d`, files: [SCRIPT_READERS[id].net] })));

/** The scripts whose readers are on the phone. */
export const scriptsHere = (): ScriptId[] => SCRIPT_IDS.filter((id) => offlineModels.state(packOf(id)).kind === "ready");

const loaded = new Map<ScriptId, Promise<unknown>>();

/** Name of the network that reads the script, made known to the native side. */
export async function scriptModel(id: ScriptId): Promise<string> {
  let known = loaded.get(id);
  if (!known) {
    const file = packUri(packOf(id), SCRIPT_READERS[id].net.name);
    if (!file) throw new Error(`no reader for ${id} on this phone`);
    // Lines are read side by side: one thread each.
    known = loadModel(modelOf(id), file, { threads: 1 });
    loaded.set(id, known);
    known.catch(() => loaded.delete(id));
  }
  await known;
  return modelOf(id);
}

// A reader that arrived reads the pages that asked for it, wherever the download was started.
let here = new Set(scriptsHere());
offlineModels.subscribe(() => {
  const now = new Set(scriptsHere());
  for (const id of now) if (!here.has(id)) void docs.readFor(id);
  for (const id of here) {
    if (now.has(id) || !loaded.delete(id)) continue;
    void releaseModel(modelOf(id)).catch(() => undefined);
  }
  here = now;
});
