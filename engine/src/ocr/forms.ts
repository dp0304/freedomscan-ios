/** Forms on paper: which places of a page are left open, from the text that was read and the picture. */
import type { TextLine } from "@freedomscan/ocr";
import { findBlanks, type PageBlanks, type PdfField } from "@freedomscan/ocr/blanks";
import { checkpoint, loadPixels, type TaskContext } from "../runtime.ts";

export interface FindFormParams {
  /** The page as a picture, without what was filled in already. */
  uri: string;
  /** Number of the page, 1-based. */
  page: number;
  /** The lines of its text and the size of the picture they were measured on. */
  width: number;
  height: number;
  lines: TextLine[];
  /** The fields of a fillable PDF: known places that still need their labels. */
  fields?: PdfField[];
  region?: string;
}

/** Thin lines and small boxes have to be seen, so it is not made smaller than this. */
const SIDE = 2000;

async function find({ uri, page, width, height, lines, fields, region }: FindFormParams, ctx: TaskContext): Promise<PageBlanks> {
  const { image } = await loadPixels(uri, SIDE);
  await checkpoint(ctx);
  return findBlanks({ page, width, height, lines, pixels: image, ...(fields ? { fields } : {}) }, region ? { region } : {});
}

export const formTasks = { "forms.find": find };
