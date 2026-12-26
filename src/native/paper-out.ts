/** Pages of a draft, and what becomes of them: a document of the library, a PDF for another app or the printer, a Word file. */
import type { Quad } from "@freedomscan/imaging";
import type { DocumentContent, DocumentId, ResumeData, ResumeId } from "@freedomscan/studio/compose";
import { File } from "expo-file-system";
import { cleaned, isSensitive, kindOf, placeOf } from "../lib/papers/form.ts";
import { blocksToDocx, type DocxPicture } from "../lib/office/blocks-docx.ts";
import type { AppContextValue } from "../state/app.tsx";
import { MIME, type OutFile } from "./deliver.ts";
import { draftFile, draftPicture, type DraftPicture, type PaperDraft } from "./drafts.ts";
import { engine, type EngineResult } from "./engine/index.ts";
import { writeCacheFile } from "./files.ts";
import { keepPictures, pdfOf } from "./picture-out.ts";

export type PaperPage = EngineResult<"compose.resume">[number];

/** The printer gets every pixel it can use; on the screen a third of that is sharp. */
export const PRINT_DPI = 300;

export interface PaperInk {
  sign?: string;
  seal?: string;
}

/** `ink`: files of the signature and the stamp. */
export function drawPaper(d: PaperDraft, ink: PaperInk, o: { dpi: number; quality: number; paper: "a4" | "letter"; signal?: AbortSignal }): Promise<PaperPage[]> {
  const options = { lang: d.lang, paper: d.paper ?? o.paper, dpi: o.dpi };
  if (kindOf(d.template) === "resume")
    return engine.call(
      "compose.resume",
      { template: d.template as ResumeId, data: cleaned(d.values) as unknown as ResumeData, ...(d.photo ? { photo: draftFile(d.photo.used.file) } : {}), options: { ...options, ...(d.accent ? { accent: d.accent } : {}) }, quality: o.quality },
      { signal: o.signal },
    );
  return engine.call(
    "compose.document",
    { template: d.template as DocumentId, content: cleaned(d.values) as DocumentContent, ...(ink.sign ? { signature: ink.sign } : {}), ...(ink.seal ? { seal: ink.seal } : {}), options: { ...options, ...(d.era ? { era: d.era } : {}) }, quality: o.quality },
    { signal: o.signal },
  );
}

/** On paper the photo is six centimetres high at most: more pixels only make the files heavy. */
const PHOTO_SIDE = 1200;

/** The part of a photo that is printed; without `quad` all of it. */
export async function paperPhoto(uri: string, quad?: Quad): Promise<DraftPicture> {
  return draftPicture(await engine.call("photo.cut", { uri, ...(quad ? { quad } : {}), maxSide: PHOTO_SIDE, quality: 0.93 }));
}

const sheets = (pages: readonly PaperPage[]) => pages.map((p) => ({ ...p, dpi: Math.round((p.width / p.widthMm) * 25.4) }));

/** The text can be selected in it. */
export const paperPdf = (app: AppContextValue, title: string, pages: readonly PaperPage[], signal?: AbortSignal): Promise<string> => pdfOf(app, title, sheets(pages), signal);

export function keepPaper(app: AppContextValue, d: PaperDraft, title: string, pages: readonly PaperPage[]): Promise<{ id: string; destination: string }> {
  const { type, folder } = placeOf(d.template);
  return keepPictures(app, { title, type, folderKey: folder, source: "import", pages: sheets(pages), sensitive: isSensitive(d.values) });
}

/** Colour and face of the headings in Word, close to the design. */
const WORD: Partial<Record<string, { accent: string; serif?: boolean }>> = {
  "resume-classic": { accent: "1F3A5F", serif: true },
  "resume-two-column": { accent: "2B3656" },
  "resume-timeline": { accent: "0F766E" },
  "resume-minimal": { accent: "101828" },
  "resume-academic": { accent: "8A2B3A", serif: true },
  "resume-graduate": { accent: "1E9E6A" },
  "resume-creative": { accent: "101828" },
  "resume-europass": { accent: "1D4F91" },
};

const picture = async (uri: string | undefined): Promise<DocxPicture | undefined> => (uri ? { bytes: await new File(uri).bytes(), mime: /\.png$/i.test(uri) ? "image/png" : "image/jpeg" } : undefined);

export async function paperWord(d: PaperDraft, ink: PaperInk, title: string, paper: "a4" | "letter", signal?: AbortSignal): Promise<OutFile> {
  const content = cleaned(d.values);
  const resume = kindOf(d.template) === "resume";
  const blocks = await engine.call(
    "compose.blocks",
    resume ? { template: d.template as ResumeId, content: content as unknown as ResumeData, lang: d.lang, photo: Boolean(d.photo) } : { template: d.template as DocumentId, content: content as DocumentContent, lang: d.lang, ...(d.era ? { era: d.era } : {}) },
    { signal },
  );
  const [photo, signature, seal] = await Promise.all([picture(d.photo ? draftFile(d.photo.used.file) : undefined), picture(ink.sign), picture(ink.seal)]);
  const look = WORD[d.template];
  const bytes = blocksToDocx(blocks, {
    title,
    lang: d.lang,
    paper: d.paper ?? paper,
    ...(look || d.accent ? { accent: d.accent?.replace("#", "") ?? look?.accent } : {}),
    serif: look?.serif ?? (!resume && d.lang !== "en"),
    pictures: { ...(photo ? { photo } : {}), ...(signature ? { signature } : {}), ...(seal ? { seal } : {}) },
  });
  return { uri: await writeCacheFile(bytes, "papers", `${Date.now()}.docx`), name: `${title}.docx`, mime: MIME.docx };
}
