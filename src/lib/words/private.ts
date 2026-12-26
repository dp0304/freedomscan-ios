/**
 * Personal data on the pages of a document, for the redaction tool: what kind, what it says and where it
 * stands. Found on the phone by its form and by what stands before it.
 */
import { detectPrivate, PRIVATE_KINDS, privateMayHide, type OcrPage, type PrivateKind } from "@freedomscan/core";
import type { Box, Field, RegionCode } from "@freedomscan/schema";
import type { PageOcr } from "../library/pages.ts";
import { spotsOf } from "./plan.ts";
import { peopleIn } from "./values.ts";

export type { PrivateKind };

export interface PrivateSpot {
  /** Key of the page. */
  page: string;
  /** Fractions of the page. A number over a line break has two. */
  boxes: Box[];
}
export interface PrivateGroup {
  kind: PrivateKind;
  /** What is written there, each once. */
  texts: string[];
  spots: PrivateSpot[];
}

export interface ReadPage {
  key: string;
  ocr: PageOcr | null;
  /** The same text in the shape of `@freedomscan/core`. */
  core: OcrPage;
}

/** Papers in a script in which more of it goes unseen: whoever passes one on has to look at every page. */
export const mayHide = (pages: readonly ReadPage[]): boolean => privateMayHide(pages.map((p) => p.core));

/** In the order of how much harm they do in wrong hands. `fields`: what is known of the document already, the people in it for one. */
export function findPrivate(pages: readonly ReadPage[], fields: readonly Pick<Field, "key" | "value">[], o: { region?: RegionCode; now?: Date } = {}): PrivateGroup[] {
  const written = pages.filter((p) => p.core.text.trim());
  if (written.length === 0) return [];
  const found = detectPrivate(written.map((p) => p.core), { ...o, names: peopleIn(fields) });
  const spot = new Map<(typeof found)[number], PrivateSpot>();
  for (const p of written) {
    const here = found.filter((f) => f.page === p.core.page);
    const exact = p.ocr?.layout ? spotsOf(p.ocr.layout, here.map((f, i) => ({ id: String(i), start: f.start, end: f.end }))) : [];
    here.forEach((f, i) => {
      const own = exact.filter((x) => x.id === String(i)).map((x) => x.box);
      const boxes = own.length > 0 ? own : f.box ? [f.box] : [];
      if (boxes.length > 0) spot.set(f, { page: p.key, boxes });
    });
  }
  return PRIVATE_KINDS.flatMap((kind) => {
    const all = found.filter((f) => f.kind === kind && spot.has(f));
    return all.length > 0 ? [{ kind, texts: [...new Set(all.map((f) => f.text.replace(/\s+/g, " ").trim()))], spots: all.map((f) => spot.get(f)!) }] : [];
  });
}
