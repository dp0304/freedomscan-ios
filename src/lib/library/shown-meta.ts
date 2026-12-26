/**
 * What a PDF tells about itself. The details of a document are read from its pages, some of them before the user
 * blackened a spot, and they travel in the file as data: what stands under the black must not be in there. The
 * index keeps it. It is the user's own, and once the spot is uncovered the file has it again.
 */
import { isUnder, said, type Said } from "@freedomscan/pdf/said";
import type { DocumentMeta, Field } from "@freedomscan/schema";
import { hiddenOf, hides, turnWords, visibleText } from "./page-geometry.ts";
import type { PageOcr, PageState } from "./pages.ts";

/** Reads each page once, and only when somebody asks. */
class Pages {
  private readonly read = new Map<PageState, Promise<PageOcr | null>>();
  constructor(
    readonly all: readonly PageState[],
    private readonly readOcr: (path: string) => Promise<PageOcr | null>,
  ) {}

  private ocr(p: PageState): Promise<PageOcr | null> {
    let r = this.read.get(p);
    if (!r) this.read.set(p, (r = p.ocr ? this.readOcr(p.ocr) : Promise.resolve(null)));
    return r;
  }
  /** What stands under the redactions of a page; null: nobody has read it. */
  async hidden(p: PageState): Promise<Said | null> {
    const ocr = await this.ocr(p);
    return ocr && said(hiddenOf(p.ocrTurn ? turnWords(ocr.words, p.ocrTurn) : ocr.words, p.layers, p.width, p.height));
  }
  /** Some page shows it. */
  async some(test: (shown: Said) => boolean): Promise<boolean> {
    for (const p of this.all) {
      const ocr = await this.ocr(p);
      if (!ocr) continue;
      const shown = visibleText(ocr, p.ocrTurn, p.layers, p.width, p.height);
      if (test(said(shown.words, shown.text))) return true;
    }
    return false;
  }
}

/** document.json as it goes into the PDF, and into the files next to it. */
export async function shownMeta(meta: DocumentMeta, pages: readonly PageState[], readOcr: (path: string) => Promise<PageOcr | null>): Promise<DocumentMeta> {
  const covered = pages.filter((p) => p.layers.some(hides));
  if (covered.length === 0) return meta;
  const all = new Pages(pages, readOcr);
  const under = await Promise.all(covered.map((p) => all.hidden(p)));
  const unread = under.includes(null);
  const known = under.filter((u) => u !== null);

  const isHidden = async (value: Field["value"], at?: Pick<Field, "page" | "box">): Promise<boolean> => {
    const page = at?.page ? pages[at.page - 1] : undefined;
    const onCovered = page !== undefined && covered.includes(page);
    const place = onCovered && at?.box ? hiddenOf([{ box: at.box }], page.layers, page.width, page.height).length > 0 : null;
    // A covered page nobody has read: what may have come from it stays out until it is read.
    const unsure = unread && at !== undefined && (page === undefined || (onCovered && place === null));
    return isUnder(value, known, (test) => all.some(test), Boolean(place) || unsure);
  };

  const fields: Field[] = [];
  const gone = new Set<string>();
  for (const f of meta.fields) {
    if (await isHidden(f.value, f)) gone.add(f.key);
    else fields.push(f);
  }
  const { contentHash: _all, fingerprint: _like, ...rest } = meta; // of the whole text: who knows the rest of it could find out the hidden part
  return {
    ...rest,
    fields,
    reminders: meta.reminders.filter((r) => !r.fieldKey || !gone.has(r.fieldKey)),
    ...(meta.documentDate && (await isHidden(meta.documentDate)) ? { documentDate: null } : {}),
  };
}
