/** Invoices of a pile as they are shown: what was read, with the corrections of this phone on top. */
import { checkInvoices, type CheckedInvoice as Checked, type InvoiceEdit } from "@freedomscan/ocr/finance";
import type { FinanceRead, PageRef } from "../../state/finance.ts";

export interface CheckedInvoice extends Checked {
  /** By this its corrections are kept: `docId/pageKey` of its first page. */
  id: string;
  pages: PageRef[];
  /** Its first page, counted through the whole pile from 1. */
  at: number;
  /** What money it may be in, the likeliest first. */
  currencies: readonly string[];
}

/** `home`: the money of a paper here. */
export function checkedInvoices({ invoices, pages }: Pick<FinanceRead, "invoices" | "pages">, edits: Readonly<Record<string, InvoiceEdit>>, home: string): CheckedInvoice[] {
  const own = invoices.map((r) => {
    const list = r.pages.map((i) => pages[i]!);
    return { id: `${list[0]!.docId}/${list[0]!.key}`, pages: list, at: r.pages[0]! + 1 };
  });
  const { invoices: checked, currencies } = checkInvoices(invoices.map((r, i) => ({ read: r.invoice, edit: edits[own[i]!.id] })), home);
  return own.map((x, i) => ({ ...x, ...checked[i]!, currencies }));
}
