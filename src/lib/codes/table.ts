/** Scanned codes as a table for Excel, Numbers and WPS. Invoices get columns of their own. */
import { tableBook } from "../office/table-book.ts";
import { lineOf, readCode, type CodeContent, type CodeKind } from "./content.ts";
import type { CodeRecord } from "./history.ts";

export interface CodeEntry {
  record: CodeRecord;
  content: CodeContent;
}
export const readEntry = (record: CodeRecord): CodeEntry => ({ record, content: readCode(record.text, record.type, record.more ? { others: [record.more] } : {}) });

export interface CodeWords {
  sheet: string;
  time: string;
  kind: string;
  content: string;
  number: string;
  date: string;
  code: string;
  seller: string;
  buyer: string;
  amount: string;
  total: string;
  kindName: (kind: CodeKind) => string;
}

const minute = (at: string): string => at.slice(0, 16).replace("T", " ");

export function codeWorkbook(list: readonly CodeEntry[], w: CodeWords): Uint8Array {
  const invoices = list.flatMap((e) => (e.content.kind === "invoice" ? [{ at: e.record.at, v: e.content.invoice }] : []));
  if (invoices.length > 0 && invoices.length === list.length) {
    const sum = invoices.reduce((n, i) => n + Math.round((i.v.amount ?? 0) * 100), 0) / 100;
    return tableBook({
      sheet: w.sheet,
      columns: [
        { title: w.number, width: 24 },
        { title: w.date, width: 12 },
        { title: w.amount, width: 12 },
        { title: w.seller, width: 22 },
        { title: w.buyer, width: 22 },
        { title: w.code, width: 16 },
        { title: w.time, width: 18 },
      ],
      rows: invoices.map(({ at, v }) => [v.number ?? null, v.date ?? null, v.amount ?? null, v.sellerTaxId ?? null, v.buyerTaxId ?? null, v.code ?? null, minute(at)]),
      last: [w.total, null, { formula: `SUM(C2:C${invoices.length + 1})`, value: sum }],
    });
  }
  return tableBook({
    sheet: w.sheet,
    columns: [
      { title: w.time, width: 18 },
      { title: w.kind, width: 12 },
      { title: w.content, width: 48 },
      { title: w.code, width: 48 },
    ],
    rows: list.map((e) => [minute(e.record.at), w.kindName(e.content.kind), lineOf(e.content) || e.record.text.trim(), e.record.text]),
  });
}

/** One code a line, as it was read. */
export const codeText = (list: readonly CodeEntry[]): string => list.map((e) => (e.record.text.includes("\n") ? lineOf(e.content) || e.record.text.replace(/\s*\n\s*/g, " ") : e.record.text)).join("\n");
