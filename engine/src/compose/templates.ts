/**
 * Composed pages and templates (`@freedomscan/studio/compose`): collage, stamps, records, cards, résumés,
 * documents, ID sheets and codes. Files in, files out. What can be made, with form fields and sample content,
 * is in `@freedomscan/studio/compose/registry` (plain data, the app imports it directly).
 */
import {
  barcode,
  cameraStamp,
  cameraStampLayer,
  cardCopy,
  collageSheets,
  documentModel,
  documentPages,
  evidenceSheets,
  greetingCard,
  idSheet,
  qrCode,
  qrPoster,
  renderSample,
  resume,
  resumeModel,
  sha256Hex,
  TEMPLATES,
  templateInfo,
  type BarcodeData,
  type BarcodeStyle,
  type CardAspect,
  type CardContent,
  type CardCopyOptions,
  type CardId,
  type CardOptions,
  type CollageOptions,
  type DocBlock,
  type DocumentContent,
  type DocumentId,
  type DocumentOptions,
  type EvidenceInput,
  type EvidenceOptions,
  type EvidencePhoto,
  type IdPhotoSize,
  type IdSheetOptions,
  type Lang,
  type LazyPicture,
  type Picture,
  type QrData,
  type QrPosterOptions,
  type QrStyle,
  type ResumeData,
  type ResumeId,
  type ResumeOptions,
  type Sheet,
  type StampOptions,
  type TemplateGroup,
  type TemplateInfo,
} from "@freedomscan/studio/compose";
import type { EngineImage, EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import type { PageOcr } from "../../../src/lib/library/pages.ts";
import { saveWithThumb } from "../pictures.ts";
import { checkpoint, decodeBitmap, readBytes, saveJpeg, savePng, type OutImage, type Task, type TaskContext } from "../runtime.ts";
import { written } from "./written.ts";

/** A finished page and its real size: the page size for a PDF. */
export interface EngineSheet extends EnginePicture {
  widthMm: number;
  heightMm: number;
}

/** A page with the words on it: the text layer of its PDF. */
export interface WrittenSheet extends EngineSheet {
  ocr: PageOcr;
}

/** JPEG quality of pages and cards: small type stays clean. */
const QUALITY = 0.92;

/** Decode when the page is drawn, and give the pixels back right after. */
const lazy = (p: EngineImage, ctx: TaskContext): LazyPicture => ({
  width: p.width,
  height: p.height,
  async load() {
    await checkpoint(ctx);
    return decodeBitmap(p.uri);
  },
  free: (b: Picture) => (b as ImageBitmap).close(),
});

/** Run `fn` with decoded pictures; a missing uri gives null. */
async function withPictures<T>(uris: readonly (string | null | undefined)[], fn: (pictures: (ImageBitmap | null)[]) => T | Promise<T>): Promise<T> {
  const open: (ImageBitmap | null)[] = [];
  try {
    for (const uri of uris) open.push(uri ? await decodeBitmap(uri) : null);
    return await fn(open);
  } finally {
    for (const b of open) b?.close();
  }
}

async function saveSheet(s: Sheet, stem: string, quality = QUALITY): Promise<EngineSheet> {
  return { ...(await saveWithThumb(s.canvas, stem, quality)), widthMm: s.widthMm, heightMm: s.heightMm };
}

async function saveSheets(sheets: AsyncGenerator<Sheet> | readonly Sheet[], stem: string, ctx: TaskContext, quality?: number): Promise<EngineSheet[]> {
  const out: EngineSheet[] = [];
  for await (const s of sheets) {
    out.push(await saveSheet(s, stem, quality));
    ctx.progress(out.length / s.count);
    await checkpoint(ctx);
  }
  return out;
}

/** The pages of a template that writes, each with its words. */
async function saveWritten(draw: () => Sheet[], stem: string, ctx: TaskContext, quality?: number): Promise<WrittenSheet[]> {
  const { made, on } = written(draw);
  const texts = made.map((s) => on(s.canvas));
  return (await saveSheets(made, stem, ctx, quality)).map((s, i) => ({ ...s, ocr: texts[i] as PageOcr }));
}

// ---------------------------------------------------------------------------------------------
// What there is
// ---------------------------------------------------------------------------------------------

/** `TemplateInfo` without its function: the sample content comes along when a language is given. */
export interface TemplateEntry extends Omit<TemplateInfo, "sample"> {
  sample?: Record<string, unknown>;
}

function templates(p: { group?: TemplateGroup; lang?: Lang }): TemplateEntry[] {
  return TEMPLATES.filter((t) => !p.group || t.group === p.group).map(({ sample, ...t }) => ({ ...t, ...(p.lang ? { sample: sample(p.lang) } : {}) }));
}

export interface SampleCall {
  id: string;
  lang: Lang;
  /** Width in px. */
  width: number;
  aspect?: CardAspect;
  /** Texts and options in place of the sample's. */
  content?: Record<string, unknown>;
  /** For the photo slot; `null` leaves it empty, without it a drawn picture is used. */
  photo?: string | null;
  /** Résumés: a colour in place of the design's own. */
  accent?: string;
}

/** Any template as a picture for the picker, or a quick preview while its form is filled in. */
async function sample({ id, photo, ...options }: SampleCall): Promise<OutImage> {
  const canvas = await withPictures([photo], ([picture]) => renderSample(id, { ...options, ...(photo === null ? { photo: null } : picture ? { photo: picture } : {}) }));
  return saveJpeg(canvas, templateInfo(id).id, 0.88);
}

// ---------------------------------------------------------------------------------------------
// Pictures on pages
// ---------------------------------------------------------------------------------------------

export interface CollageCall {
  pictures: EngineImage[];
  options?: CollageOptions;
  quality?: number;
}
const collage = (p: CollageCall, ctx: TaskContext): Promise<EngineSheet[]> => saveSheets(collageSheets(p.pictures.map((i) => lazy(i, ctx)), p.options ?? {}), "collage", ctx, p.quality);

export interface StampCall {
  uri: string;
  options: StampOptions;
  quality?: number;
}
/** The photo with the stamp burned in, at its own resolution. */
const stamp = (p: StampCall): Promise<EnginePicture> => withPictures([p.uri], ([photo]) => saveWithThumb(cameraStamp(photo as ImageBitmap, p.options), "stamped", p.quality ?? QUALITY));

export interface StampLayerCall {
  /** Size of the preview the stamp lies on. */
  width: number;
  height: number;
  options: StampOptions;
}
/** The stamp alone: a clear PNG to show at (`x`, `y`) over the camera picture. */
async function stampLayer(p: StampLayerCall): Promise<OutImage & { x: number; y: number }> {
  const layer = cameraStampLayer({ width: p.width, height: p.height }, p.options);
  return { ...(await savePng(layer.canvas, "stamp")), x: layer.x, y: layer.y };
}

export interface RecordPhoto extends Omit<EvidencePhoto, "picture" | "sha256">, EngineImage {
  /** The file as the camera wrote it, when `uri` is an edited or smaller copy: its SHA-256 is printed. */
  original?: string;
  /** Known already; default: worked out from the file. */
  sha256?: string;
}
export interface EvidenceCall {
  input: Omit<EvidenceInput, "photos"> & { photos: RecordPhoto[] };
  options?: EvidenceOptions;
  quality?: number;
}
async function evidence(p: EvidenceCall, ctx: TaskContext): Promise<EngineSheet[]> {
  const photos: EvidencePhoto[] = [];
  for (const { uri, width, height, original, ...facts } of p.input.photos) {
    await checkpoint(ctx);
    const bytes = facts.sha256 && facts.bytes ? null : await readBytes(original ?? uri);
    photos.push({
      ...facts,
      picture: lazy({ uri, width, height }, ctx),
      sha256: facts.sha256 ?? sha256Hex(bytes as Uint8Array),
      ...(bytes && facts.bytes === undefined ? { bytes: bytes.length } : {}),
      ...(facts.pixels || original ? {} : { pixels: { width, height } }),
    });
  }
  return saveSheets(evidenceSheets({ ...p.input, photos }, p.options ?? {}), "record", ctx, p.quality);
}

// ---------------------------------------------------------------------------------------------
// Cards, résumés, documents
// ---------------------------------------------------------------------------------------------

export interface CardCall {
  template: CardId;
  content: CardContent;
  photo?: string;
  options?: Omit<CardOptions, "photo">;
  quality?: number;
}
const card = (p: CardCall): Promise<EnginePicture> => withPictures([p.photo], ([photo]) => saveWithThumb(greetingCard(p.template, p.content, { ...p.options, photo: photo ?? null }), "card", p.quality ?? QUALITY));

export interface ResumeCall {
  template: ResumeId;
  data: ResumeData;
  photo?: string;
  options?: Omit<ResumeOptions, "photo">;
  quality?: number;
}
const resumePages = (p: ResumeCall, ctx: TaskContext): Promise<WrittenSheet[]> => withPictures([p.photo], ([photo]) => saveWritten(() => resume(p.template, p.data, { ...p.options, photo: photo ?? null }), "resume", ctx, p.quality));

export interface DocumentCall {
  template: DocumentId;
  content: DocumentContent;
  /** Clear PNGs. */
  signature?: string;
  seal?: string;
  options?: Omit<DocumentOptions, "signature" | "seal">;
  quality?: number;
}
const documentSheets = (p: DocumentCall, ctx: TaskContext): Promise<WrittenSheet[]> =>
  withPictures([p.signature, p.seal], ([signature, seal]) => saveWritten(() => documentPages(p.template, p.content, { ...p.options, signature: signature ?? null, seal: seal ?? null }), "document", ctx, p.quality));

export type BlocksCall = { lang?: Lang } & ({ template: ResumeId; content: ResumeData; /** Leave room for the photo. */ photo?: boolean } | { template: DocumentId; content: DocumentContent; era?: DocumentOptions["era"] });

/** The same content as text blocks, for a Word file. */
function blocks(p: BlocksCall): DocBlock[] {
  const lang = p.lang ? { lang: p.lang } : {};
  if (templateInfo(p.template).group === "resume") return resumeModel(p.content as ResumeData, { ...lang, ...("photo" in p && p.photo !== undefined ? { photo: p.photo } : {}) });
  return documentModel(p.template as DocumentId, p.content as DocumentContent, { ...lang, ...("era" in p && p.era ? { era: p.era } : {}) });
}

// ---------------------------------------------------------------------------------------------
// ID photos, card copies, codes
// ---------------------------------------------------------------------------------------------

export interface IdSheetCall {
  /** One photo, or one for each size. */
  photos: string[];
  size: IdPhotoSize | IdPhotoSize[];
  options?: IdSheetOptions;
  quality?: number;
}
const idPhotos = (p: IdSheetCall): Promise<EngineSheet> => withPictures(p.photos, (photos) => saveSheet(idSheet(photos as ImageBitmap[], p.size, p.options ?? {}), "idphotos", p.quality ?? 0.95));

export interface CardCopyCall {
  front: string;
  back?: string;
  options?: CardCopyOptions;
  quality?: number;
}
const copy = (p: CardCopyCall): Promise<EngineSheet> => withPictures([p.front, p.back], ([front, back]) => saveSheet(cardCopy(front as ImageBitmap, back ?? null, p.options ?? {}), "cardcopy", p.quality));

export interface QrCall {
  data: QrData | string;
  style?: Omit<QrStyle, "logo">;
  /** A poster around the code instead of the code alone. */
  poster?: Omit<QrPosterOptions, "logo">;
  /** Picture in the middle. */
  logo?: string;
}
/** The code alone is a PNG (it can be see-through), a poster a JPEG. */
const qr = (p: QrCall): Promise<OutImage> =>
  withPictures([p.logo], ([logo]) => (p.poster ? saveJpeg(qrPoster(p.data, { ...p.poster, logo: logo ?? null }), "poster", QUALITY) : savePng(qrCode(p.data, { ...p.style, logo: logo ?? null }), "qr")));

export interface BarcodeCall {
  data: BarcodeData;
  style?: BarcodeStyle;
}

export const templateTasks = {
  "compose.templates": templates,
  "compose.sample": sample,
  "compose.collage": collage,
  "compose.stamp": stamp,
  "compose.stampLayer": stampLayer,
  "compose.evidence": evidence,
  "compose.card": card,
  "compose.resume": resumePages,
  "compose.document": documentSheets,
  "compose.blocks": blocks,
  "compose.idSheet": idPhotos,
  "compose.cardCopy": copy,
  "compose.qr": qr,
  "compose.barcode": (p: BarcodeCall): Promise<OutImage> => savePng(barcode(p.data, p.style ?? {}), "barcode"),
} satisfies Record<string, Task<never, unknown>>;
