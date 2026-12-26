/** The pictures of a scanned PDF, byte for byte as they are stored in it. */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "@cantoo/pdf-lib";
import { checkpoint, readBytes, writeOut, type OutImage, type TaskContext } from "../runtime.ts";

/** One per page (`pages`: 0-based, default all); null where a page is anything else than one JPEG with maybe text over it. */
export async function storedPictures(p: { uri: string; pages?: readonly number[] }, ctx: TaskContext): Promise<(OutImage | null)[]> {
  const doc = await PDFDocument.load(await readBytes(p.uri), { updateMetadata: false });
  const out: (OutImage | null)[] = [];
  const all = doc.getPages();
  for (const page of p.pages ? p.pages.map((n) => all[n]!) : all) {
    await checkpoint(ctx);
    const parts = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const pictures = (parts?.keys() ?? []).map((k) => parts!.lookup(k)).filter((s): s is PDFRawStream => s instanceof PDFRawStream && s.dict.lookup(PDFName.of("Subtype")) === PDFName.of("Image"));
    const one = pictures.length === 1 ? pictures[0]! : null;
    const filter = one?.dict.lookup(PDFName.of("Filter"));
    const jpeg = (filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter) === PDFName.of("DCTDecode");
    const side = (name: string) => one!.dict.lookup(PDFName.of(name), PDFNumber).asNumber();
    out.push(one && jpeg ? { uri: await writeOut("page", "jpg", one.contents), width: side("Width"), height: side("Height") } : null);
  }
  return out;
}
