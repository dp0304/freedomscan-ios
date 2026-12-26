/** Pages as Word, Excel, PowerPoint and text: what the screen asks the engine for (`engine/src/pdf/office.ts`). */
import type { Layer } from "@freedomscan/studio";
import type { ComposeText } from "../library/doc-engine.ts";
import type { Rotation } from "../pipeline/plan.ts";

export const OFFICE_FORMATS = ["docx", "xlsx", "pptx", "txt", "md", "html", "csv"] as const;
export type OfficeFormat = (typeof OFFICE_FORMATS)[number];

/** Where a page comes from. */
export type OfficePage =
  | {
      /** The page as shown, with everything that was put on it. */
      image: string;
      width: number;
      height: number;
      /** What was read on it; missing: it goes in as a picture. */
      text?: ComposeText;
      /** Signatures and pictures laid on the page: they come along as pictures of their own. */
      added?: Layer[];
    }
  | {
      /** A page of a PDF that carries its own text. */
      pdf: string;
      /** 0-based. */
      page: number;
      /** The same page as a picture with the layers on it, when there are any… */
      image?: string;
      /** …and how far that is turned from the page in the file, clockwise. */
      turn?: Rotation;
      added?: Layer[];
    };

export type WordMode = "flow" | "exact";
export type SheetMode = "tables" | "pages" | "single";

export interface OfficeJob {
  pages: OfficePage[];
  format: OfficeFormat;
  title: string;
  word?: WordMode;
  sheets?: SheetMode;
  /** Slides: the page's own background, or white. */
  ground?: "auto" | "none";
  /** Names of sheets. */
  language?: "en" | "zh-Hant" | "zh-Hans";
}

export interface OfficeFile {
  uri: string;
  bytes: number;
  /** Found on the pages. */
  lines: number;
  tables: number;
}

/** One page as it will look in the file. */
export interface OfficePreview {
  uri: string;
  width: number;
  height: number;
  /** Lines of text on it; 0: it goes in as a picture. */
  lines: number;
  tables: number;
}

/** A cell as the spreadsheet shows it. */
export interface SheetCell {
  text: string;
  bold?: true;
  align?: "left" | "center" | "right";
  /** RRGGBB */
  color?: string;
  fill?: string;
  /** Covers this many columns and rows. */
  across?: number;
  down?: number;
}

export interface SheetPreview {
  name: string;
  /** Opens from the right, as Arabic ones do: column A is the rightmost. */
  fromRight?: true;
  /** Characters. */
  widths: number[];
  /** Null: empty, or covered by a merged cell. */
  rows: (SheetCell | null)[][];
  /** Rows in the file; `rows` holds the first ones. */
  total: number;
}
