/** Corrections to invoices and statements: kept on this phone, so that nobody has to check the same page twice. */
import type { InvoiceEdit, StatementEdit } from "@freedomscan/ocr/finance";
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { noteSmall, readSmall } from "./small-files.ts";

interface Notes {
  /** `docId/pageKey` of the first page → what was changed or confirmed. */
  invoices: Readonly<Record<string, InvoiceEdit>>;
  /** `docId` → rows by place. */
  rows: Readonly<Record<string, StatementEdit>>;
}
const NONE: Notes = { invoices: {}, rows: {} };
const file = () => new File(Paths.document, "finance.json");
let notes: Notes | null = null;
const listeners = new Set<() => void>();

function load(): Notes {
  if (notes) return notes;
  try {
    const saved = JSON.parse(readSmall(file()) ?? "{}") as Partial<Notes>;
    notes = { invoices: saved.invoices ?? {}, rows: saved.rows ?? {} };
  } catch {
    notes = NONE;
  }
  return notes;
}
function set(next: Notes): void {
  notes = next;
  noteSmall(file(), JSON.stringify(next));
  for (const fn of listeners) fn();
}

export function noteInvoice(id: string, e: InvoiceEdit): void {
  const n = load();
  set({ ...n, invoices: { ...n.invoices, [id]: { ...n.invoices[id], ...e } } });
}
export function noteRow(docId: string, row: string, e: StatementEdit[string]): void {
  const n = load();
  set({ ...n, rows: { ...n.rows, [docId]: { ...n.rows[docId], [row]: { ...n.rows[docId]?.[row], ...e } } } });
}
/** The document is gone for good: its numbers too. */
export function forgetFinance(docId: string): void {
  const n = load();
  if (!n.rows[docId] && !Object.keys(n.invoices).some((k) => k.startsWith(`${docId}/`))) return;
  const { [docId]: _, ...rows } = n.rows;
  set({ rows, invoices: Object.fromEntries(Object.entries(n.invoices).filter(([k]) => !k.startsWith(`${docId}/`))) });
}
export function useFinanceNotes(): Notes {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, load);
}
