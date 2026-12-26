/**
 * P 圖檢測 on the pages of a document. What came in is checked, not what the app made of it: the photo
 * as it was imported, the PDF as a file, and of a scanned PDF the pictures inside. Everything on the phone.
 */
import type { PdfTraces } from "@freedomscan/pdf/traces";
import type { DocumentRecord } from "../lib/library/types.ts";
import { pdfPathOf } from "../lib/library/documents.ts";
import { ofPdfFile, ofPdfPage, ofPicture, strongest, turnBox, turnBy, type PageReport, type Turn } from "../lib/tamper/report.ts";
import { docs, type DocState, type PageState } from "./docs.ts";
import { engine } from "./engine/index.ts";

/** What was found while the app runs: coming back to the screen costs nothing. */
const known = new Map<string, PageReport>();
const MOST = 300;
const pdfs = new Map<string, Promise<PdfTraces>>();

const fileOf = (doc: DocumentRecord, state: DocState, p: PageState): string => p.pdfSource ?? state.source ?? pdfPathOf(doc);
const nameOf = (doc: DocumentRecord, state: DocState, p: PageState): string =>
  `${doc.id}/${p.key}/${p.pdfPage !== undefined ? `${fileOf(doc, state, p)}#${p.pdfPage}@${p.pdfRotate ?? 0}` : (p.photo?.file ?? p.base ?? p.image)}`;

export const knownReport = (doc: DocumentRecord, state: DocState, p: PageState): PageReport | undefined => known.get(nameOf(doc, state, p));

export async function checkPage(doc: DocumentRecord, state: DocState, p: PageState, signal: AbortSignal): Promise<PageReport> {
  const name = nameOf(doc, state, p);
  const old = known.get(name);
  if (old) return old;
  const report = p.pdfPage !== undefined ? await ofPdf(docs.uri(fileOf(doc, state, p)), p, p.pdfPage, signal) : await ofPhoto(doc, p, signal);
  if (known.size >= MOST) known.delete(known.keys().next().value as string);
  known.set(name, report);
  return report;
}

async function ofPhoto(doc: DocumentRecord, p: PageState, signal: AbortSignal): Promise<PageReport> {
  if (p.photo) {
    const { file, width, height } = p.photo;
    const uri = docs.uri(file);
    return { key: p.key, source: "photo", shown: { uri, width, height }, ...ofPicture(await engine.call("tamper.check", { uri }, { signal })) };
  }
  // Drawn by a tool, or its photo is gone: the page without what was laid on it here.
  const uri = p.base ? docs.uri(p.base) : (await docs.ensurePageImage(doc.id, p.key)).uri;
  const found = await engine.call("tamper.check", { uri }, { signal });
  return { key: p.key, source: "page", shown: { uri, width: found.width, height: found.height }, ...ofPicture(found) };
}

async function ofPdf(uri: string, p: PageState, page: number, signal: AbortSignal): Promise<PageReport> {
  const turn = (p.pdfRotate ?? 0) as Turn;
  const traces = await tracesOf(uri, signal);
  const own = ofPdfPage(traces, page, turn);
  const notes = ofPdfFile(traces);
  const scan = traces.scans.find((s) => s.page === page);
  const [picture] = scan ? await engine.call("pdf.pictures", { uri, pages: [page] }, { signal }) : [];
  if (!scan || !picture) return { key: p.key, source: "pdf", shown: null, ...own, notes, heat: null };
  const found = ofPicture(await engine.call("tamper.check", { uri: picture.uri, turn: turnBy(scan.turn, turn) }, { signal }), turnBox([...scan.box], turn));
  return { key: p.key, source: "pdf", shown: null, level: strongest([own.level, found.level]), signs: [...own.signs, ...found.signs], notes: [...notes, ...found.notes], heat: found.heat };
}

/** One look at the whole file; its pages come one by one, all with the same answer. */
function tracesOf(uri: string, signal: AbortSignal): Promise<PdfTraces> {
  const old = pdfs.get(uri);
  if (old) return old;
  const made = engine.call("pdf.traces", { uri }, { signal });
  pdfs.set(uri, made);
  // Stopped or failed: the next look starts again.
  made.catch(() => pdfs.delete(uri));
  return made;
}
