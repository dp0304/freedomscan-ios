/** Whether a document is read as invoices or as a bank statement. */
import type { DocumentType } from "@freedomscan/schema";

export type FinanceKind = "invoice" | "statement";

/** What the document is known to be counts more than the tool that was tapped: a statement read as an invoice gives sums that mean nothing. Only the user (`own`) knows better. */
export function financeKind(asked: string | undefined, type: DocumentType | undefined, own: FinanceKind | null = null): FinanceKind {
  if (own) return own;
  if (type === "bank_statement") return "statement";
  if (type === "invoice" || type === "receipt") return "invoice";
  return asked === "statement" ? "statement" : "invoice";
}
