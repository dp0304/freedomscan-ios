/** Invoices and bank statements: what the screen asks the engine for (`engine/src/pdf/finance.ts`). */
import type { BankStatement, Invoice } from "@freedomscan/ocr";
import type { OfficePage } from "../office/types.ts";

/** A page with the texts of the QR codes on it. */
export interface FinancePage {
  page: OfficePage;
  qr?: string[];
}

/** The page the boxes of the values refer to: upright; `rotation` is the turn from the picture to it, clockwise. */
export interface PageSize {
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
}

/** One invoice and the pages it was read from (indexes into the list that was sent). */
export interface ReadInvoiceResult {
  invoice: Invoice;
  pages: number[];
}
export interface InvoicesRead {
  invoices: ReadInvoiceResult[];
  sizes: PageSize[];
}
export interface StatementRead {
  statement: BankStatement;
  sizes: PageSize[];
}

export interface FinanceBook {
  invoices?: Invoice[];
  statements?: BankStatement[];
  title: string;
  language: "en" | "zh-Hant" | "zh-Hans";
}
