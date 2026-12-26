/**
 * Pages written as HTML become a PDF: practice papers, letters in a new layout. The page is printed by
 * the system's browser without scripts, so pictures go in as data URIs (`dataUri`).
 *
 *   const pdf = await htmlToPdf(html);            // { uri, pages }
 *   const [first] = await pdfPictures(pdf.uri, [0]);
 */
import { File } from "expo-file-system";
import * as Print from "expo-print";
import { engine } from "./engine/index.ts";
import type { Picture } from "./mistakes.ts";

export interface MadePdf {
  uri: string;
  pages: number;
}
/** In points. */
const SHEET = { a4: { width: 595, height: 842 }, letter: { width: 612, height: 792 } };

export async function htmlToPdf(html: string, paper: keyof typeof SHEET = "a4"): Promise<MadePdf> {
  const { uri } = await Print.printToFileAsync({ html, ...SHEET[paper] });
  // The number of pages `expo-print` gives on Android is a guess of a view nobody laid out.
  const { pages } = await engine.call("pdf.info", { uri }, { lane: "ui" });
  return { uri, pages: pages.length };
}

/** Pages as pictures for a preview. */
export const pdfPictures = (uri: string, pages: readonly number[], o: { maxSide?: number; signal?: AbortSignal } = {}): Promise<Picture[]> =>
  engine.call("pdf.render", { uri, pages: pages.map((page) => ({ page })), maxSide: o.maxSide ?? 1100 }, { lane: "ui", signal: o.signal });

/** A picture for a printed page, not larger than print needs. */
export async function dataUri(uri: string, maxSide: number, signal?: AbortSignal): Promise<string> {
  const [r] = (await engine.call("image.convert", { uris: [uri], format: "jpg", maxSide, quality: 0.84, name: "print" }, { signal })) as Picture[];
  if (!r) throw new Error("no picture");
  const file = new File(r.uri);
  const data = await file.base64();
  try {
    file.delete();
  } catch {
    // The cache is emptied by the system.
  }
  return `data:image/jpeg;base64,${data}`;
}
