/** Photo records in the library: the sheet as pages, the record, the originals and the time stamps as files beside it. */
import { File, Paths } from "expo-file-system";
import { originalAsset, readRecord, RECORD_ASSET, tokenAsset, type EvidenceRecord } from "../lib/pictures/evidence.ts";
import type { NewPage } from "../lib/library/pages.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import type { AppContextValue } from "../state/app.tsx";
import { docs } from "./docs.ts";
import { keepPictures, newPages, type OutPicture } from "./picture-out.ts";

export interface SavedEvidence {
  doc: DocumentRecord;
  record: EvidenceRecord;
  /** Files as they were when the record was made; null: not kept. */
  originals: (string | null)[];
  tokens: (string | null)[];
  /** Small picture of the first sheet. */
  sheet: string | null;
}

const temp = (name: string, data: string | Uint8Array): string => {
  const f = new File(Paths.cache, name);
  if (f.exists) f.delete();
  f.create({ intermediates: true });
  // At once: the library copies it next.
  f.writeSync(data);
  return f.uri;
};

/** Everything goes into one document; the PDF shows the sheet, the exact files stay next to it. */
export async function saveEvidence(app: AppContextValue, record: EvidenceRecord, sheets: readonly OutPicture[], files: readonly { original: string; token: Uint8Array | null }[]): Promise<{ id: string; destination: string }> {
  const stamp = Date.now();
  const assets: Record<string, string> = { [RECORD_ASSET]: temp(`evidence-${stamp}.json`, JSON.stringify(record)) };
  const mine = [assets[RECORD_ASSET] as string];
  files.forEach((f, i) => {
    assets[originalAsset(i)] = f.original;
    if (f.token) mine.push((assets[tokenAsset(i)] = temp(`evidence-${stamp}-${i}.tsr`, f.token)));
  });
  const pages: NewPage[] = newPages(sheets).map((p, i) => (i === 0 ? { ...p, assets } : p));
  try {
    return await keepPictures(app, { title: record.title, type: "other", pages, source: "camera" });
  } finally {
    for (const uri of mine) {
      const f = new File(uri);
      if (f.exists) f.delete();
    }
  }
}

/** The record as it was first saved: later edits of the pages don't touch it. Null: not a photo record, or gone. */
export async function loadEvidence(app: AppContextValue, id: string): Promise<SavedEvidence | null> {
  const doc = await app.library?.repo.getDocument(id);
  if (!doc) return null;
  for (const get of [() => docs.versionState(id, 1), () => docs.state(id)]) {
    const state = await get().catch(() => null);
    const assets = state?.pages[0]?.assets ?? {};
    if (!assets[RECORD_ASSET]) continue;
    const text = await new File(docs.uri(assets[RECORD_ASSET])).text().catch(() => "");
    const record = readRecord(text);
    if (!record) continue;
    const at = (key: string) => (assets[key] ? docs.uri(assets[key]) : null);
    const first = state?.pages[0];
    return { doc, record, sheet: first ? docs.uri(first.thumb ?? first.image) : null, originals: record.items.map((_, i) => at(originalAsset(i))), tokens: record.items.map((_, i) => at(tokenAsset(i))) };
  }
  return null;
}
