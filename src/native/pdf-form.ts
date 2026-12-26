/** The form behind a document that came as a fillable PDF: its fields, and its pages without the answers in them. */
import type { FormField } from "@freedomscan/pdf";
import type { PagePicture } from "../lib/editor.ts";
import { emptyValues, isFillable } from "@freedomscan/core/sheet";
import type { PageState } from "../lib/library/pages.ts";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";

/** As large as pages of PDFs are drawn for the library. */
const SIDE = 2400;

export interface PdfForm {
  fields: FormField[];
  /** The document's pages when it was opened. */
  pages: readonly PageState[];
  /** A page with nothing in its fields. */
  bare(page: PageState, urgent: boolean): Promise<PagePicture>;
}

/** Null: its pages are pictures, or the file has no fields. */
export async function pdfFormOf(docId: string): Promise<PdfForm | null> {
  const { source, pages } = await docs.state(docId);
  if (!source || !pages.some((p) => p.pdfPage !== undefined && !p.pdfSource)) return null;
  const uri = docs.uri(source);
  const fields = await engine.call("forms.fields", { uri }, { lane: "ui" });
  if (!isFillable(fields)) return null;
  let empty: Promise<string> | null = null;
  return {
    fields,
    pages,
    async bare(page, urgent) {
      empty ??= engine.call("forms.write", { uri, values: emptyValues(fields), name: `empty-${docId}` }, { lane: "ui" }).then((r) => r.uri);
      const [pic] = await engine.call("pdf.render", { uri: await empty, pages: [{ page: page.pdfPage!, ...(page.pdfRotate ? { rotate: page.pdfRotate } : {}) }], maxSide: SIDE }, { lane: urgent ? "ui" : "bg" });
      if (!pic) throw new Error("the page was not drawn");
      return { uri: pic.uri, width: pic.width, height: pic.height };
    },
  };
}
