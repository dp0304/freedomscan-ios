/**
 * The heavy work behind documents, as the library asks for it: PDF, pictures, layers. The app runs
 * it in the engine (`src/native/doc-engine.ts`, tasks in `engine/src/tasks`); tests use a fake.
 * Files go in and out as uris; results lie in the cache and are taken into the library by the caller.
 */
import type { TextLayerWord } from "@freedomscan/pdf";
import type { DocumentMeta } from "@freedomscan/schema";
import type { Layer, PageInfo } from "@freedomscan/studio";
import type { Rotation } from "../pipeline/plan.ts";
import type { StoredSessionPage } from "./docs-api.ts";
import type { PageOcr } from "./pages.ts";

export interface EngineImage {
  uri: string;
  width: number;
  height: number;
}

/** A finished picture with its small version. */
export interface EnginePicture extends EngineImage {
  thumbUri: string;
}

export interface LayerPaint {
  layers: Layer[];
  /** Asset key → file uri. */
  assets: Record<string, string>;
  /** Values for {title} {page} {pages} {date}. */
  info: PageInfo;
}

/** Text of a page for the PDF's text layer: the stored `PageOcr` file and what changed since. */
export interface ComposeText {
  uri: string;
  turn?: Rotation;
  /** Layers that hide text (redactions). */
  hidden?: Layer[];
}

export type ComposePage =
  | {
      image: string;
      /** Upright pixels. */
      width: number;
      height: number;
      dpi: number;
      text?: ComposeText;
    }
  | {
      /** 0-based page of `sources[source ?? 0]`, kept as it is. */
      copy: number;
      source?: number;
      rotate?: Rotation;
      /** Painted on top. `width`/`height`: the page as shown, in px. */
      paint?: LayerPaint & { width: number; height: number };
      /** Text the file has itself (`PageOcr.from` "pdf") only goes to the index. */
      text?: ComposeText;
    };

export interface ComposeJob {
  /** Stem of the file in the cache. */
  name: string;
  title: string;
  language?: string;
  /** Embedded as document.json. */
  meta: DocumentMeta;
  /** Leave behind what the imported PDFs carry beside their pages (`ComposeInput.pagesOnly`). */
  pagesOnly?: boolean;
  /** Imported PDFs the `copy` pages come from; the first one keeps its outline, links and forms. */
  sources: string[];
  pages: ComposePage[];
}

export interface ComposeResult {
  uri: string;
  bytes: number;
  /** Text of all pages as it stands in the PDF, for the search index. */
  text: string;
}

export interface PdfFileInfo {
  /** Size as shown (rotation applied), in points. */
  pages: { widthPt: number; heightPt: number }[];
  title?: string;
  /** It has fields to be filled in. */
  fillable?: boolean;
}

export interface DocEngine {
  compose(job: ComposeJob): Promise<ComposeResult>;
  /** Throws `DocsError` encrypted / wrong_password / damaged. */
  pdfInfo(uri: string, password?: string): Promise<PdfFileInfo>;
  /** The same PDF without a password. */
  decrypt(uri: string, password: string): Promise<{ uri: string; bytes: number }>;
  encrypt(uri: string, password: string, name: string): Promise<{ uri: string; bytes: number }>;
  /** Pictures of PDF pages, upright and turned by `rotate`, long side ≤ `maxSide`. */
  drawPdf(uri: string, pages: { page: number; rotate?: Rotation }[], opts: { maxSide: number; urgent: boolean }): Promise<EnginePicture[]>;
  /** Throws `DocsError` undrawn when something on the page can't be drawn: a picture of it must not take its place. */
  wholePage(uri: string, page: number): Promise<void>;
  /** The same PDF with these answers in its fields (name of the field → text, option, or whether it is ticked). `flat`: they become part of the pages. */
  fillForm(uri: string, values: Record<string, string | boolean>, opts: { flat: boolean; name: string }): Promise<{ uri: string; bytes: number }>;
  /** The file's own text; pages without any come back empty. */
  pdfText(uri: string, pages: number[]): Promise<PageOcr[]>;
  /** A text or Markdown file as pages. */
  layoutText(uri: string, opts: { title: string; markdown: boolean }): Promise<(EnginePicture & { dpi: number; words: TextLayerWord[]; text: string })[]>;
  /**
   * An imported picture as a page: upright, long side ≤ 4096 px. A JPEG that already fits is not
   * encoded again (`uri` is then the given file).
   */
  readImage(uri: string, name: string): Promise<EnginePicture & { photo?: string }>;
  thumbs(uris: string[]): Promise<EngineImage[]>;
  /** The page with its layers burned in. */
  burn(base: EngineImage, paint: LayerPaint): Promise<EnginePicture>;
  /** Turns a picture that is not a JPEG. */
  turn(uri: string, degrees: Rotation): Promise<EngineImage>;
  /** The page at full resolution, from its photo; `page.full` is set. */
  renderPage(input: StoredSessionPage, opts?: { urgent: boolean }): Promise<StoredSessionPage["page"]>;
  /** A result that is not needed after all. */
  discard?(uri: string): void;
}
