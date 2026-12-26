/**
 * A page in another language: `@freedomscan/ocr/pieces` (shared with the browser) takes it apart and puts it
 * together again, `engine/src/tasks/translate.ts` sets the words on its picture. Here is only how the library keeps it.
 */
import type { DocPage } from "@freedomscan/ocr/documents";
import { pageIn, type Piece, type Place, type Texts, wordsIn } from "@freedomscan/ocr/pieces";
import type { PageOcr } from "../library/pages.ts";
import { plain, showText } from "../read/page-text.ts";

export * from "@freedomscan/ocr/pieces";

/** What can be read on the page after it was set: the new words where they stand, everything else where it was. */
export function ocrIn(ocr: PageOcr, page: DocPage, pieces: readonly Piece[], texts: Texts, places: readonly Place[], language: string): PageOcr {
  const words = wordsIn(page, pieces, places);
  const shown = showText({ ...ocr, layout: pageIn(page, pieces, texts) }, "flow");
  return { from: "ocr", text: shown ? plain(shown.text) : words.map((w) => w.text).join("\n"), words, languages: [language] };
}
