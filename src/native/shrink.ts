/** Makes the pictures of a document smaller, as a new version of it. */
import { docs, type DocState } from "./docs.ts";
import { engine } from "./engine/index.ts";

/** Only pages that are pictures can be stored smaller; pages of an imported PDF stay that PDF's. */
export const canShrink = (state: DocState): boolean => state.pages.length > 0 && state.pages.every((p) => p.image !== "" && p.pdfPage === undefined);

export interface Shrunk {
  /** The file `pdf.compress` made of the document. */
  uri: string;
  dpi: number;
  quality: number;
}

/** Takes over the pictures of the smaller file, so the document gets the size that was shown. The old pages stay in its versions. */
export async function shrinkDocument(docId: string, by: Shrunk, o: { label: string; signal?: AbortSignal; onProgress?: (done: number, total: number) => void }): Promise<void> {
  const { pages } = await docs.state(docId);
  const stored = await engine.call("pdf.pictures", { uri: by.uri }, { lane: "bg", signal: o.signal });
  // First all pictures, then all pages: stopping half-way changes nothing.
  const small: { uri: string; width: number; height: number }[] = [];
  for (const [i, p] of pages.entries()) {
    const own = stored.length === pages.length ? stored[i] : null;
    // A picture that lies on its side in the file is not the page as people see it.
    const upright = own && Math.abs(own.width / own.height / (p.width / p.height) - 1) < 0.02;
    const pic = upright ? own : (await engine.call("image.convert", { uris: [docs.uri(p.image)], format: "jpg", maxSide: Math.round(Math.max(p.width, p.height) * Math.min(1, by.dpi / p.dpi)), quality: by.quality }, { lane: "bg", signal: o.signal }))[0];
    if (!pic) throw new Error("no picture");
    small.push(pic);
    o.onProgress?.(i + 1, pages.length);
  }
  await docs.beginEdit(docId, { label: o.label });
  try {
    for (const [i, p] of pages.entries()) {
      const pic = small[i]!;
      const ocr = p.ocr && !p.ocrTurn ? await docs.pageText(docId, p.key).catch(() => null) : null;
      await docs.replaceImage(docId, p.key, { uri: pic.uri, width: pic.width, height: pic.height, render: p.render, ...(ocr ? { ocr } : {}) });
    }
  } finally {
    await docs.endEdit(docId);
  }
}
