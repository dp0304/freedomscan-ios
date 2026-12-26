/** Where a document is one invoice: the values it was filed with, for what the reader of invoices didn't find. */
import { isEmpty, withFiled, type Filed } from "@freedomscan/ocr/finance";
import type { PageSize, ReadInvoiceResult } from "./types.ts";

/** `pages`: all that were read, document by document. `metaOf`: what is known of a document since it was filed. */
export function fillIn(invoices: readonly ReadInvoiceResult[], pages: readonly { docId: string; size: PageSize }[], metaOf: (docId: string) => Filed | undefined): ReadInvoiceResult[] {
  const docOf = (r: ReadInvoiceResult): string => pages[r.pages[0]!]!.docId;
  return invoices.map((r) => {
    const docId = docOf(r);
    const filed = metaOf(docId);
    // Several invoices in one document: filing knows one of them, and nobody knows which. Pages without any don't count.
    if (!filed || invoices.some((x) => x !== r && docOf(x) === docId && (isEmpty(r.invoice) || !isEmpty(x.invoice)))) return r;
    const first = pages.findIndex((p) => p.docId === docId);
    // Pages are counted from the first one of the invoice.
    const fields = filed.fields.flatMap((x) => {
      const page = r.pages.indexOf(first + (x.page ?? 1) - 1) + 1;
      return page ? [{ ...x, page }] : [];
    });
    return { ...r, invoice: withFiled(r.invoice, { type: filed.type, fields }, r.pages.map((i) => pages[i]!.size)) };
  });
}
