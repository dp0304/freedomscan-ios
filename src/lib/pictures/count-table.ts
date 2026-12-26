/** The list of counts as a table for Excel, Numbers and WPS, and as text. */
import { tableBook } from "../office/table-book.ts";
import { entryTotal, listTotal, type CountEntry } from "./tally.ts";

export interface TableWords {
  time: string;
  name: string;
  count: string;
  note: string;
  total: string;
  sheet: string;
}

/** "2026-12-23T09:15:02+08:00" → "2026-12-23 09:15" */
const minute = (at: string): string => at.slice(0, 16).replace("T", " ");

/** One row for each kind in each photo, the sum below. */
export function countWorkbook(list: readonly CountEntry[], w: TableWords): Uint8Array {
  const rows = list.flatMap((e) => e.kinds.map((k) => [minute(e.at), k.name, k.count, e.note]));
  return tableBook({
    sheet: w.sheet,
    columns: [
      { title: w.time, width: 18 },
      { title: w.name, width: 20 },
      { title: w.count, width: 10 },
      { title: w.note, width: 32 },
    ],
    rows,
    last: [w.total, null, { formula: `SUM(C2:C${Math.max(2, rows.length + 1)})`, value: listTotal(list) }],
  });
}

/** For a message: one line for each photo, the sum below. */
export function countText(list: readonly CountEntry[], total: (n: number) => string): string {
  const lines = list.map((e) => [e.note, e.kinds.map((k) => `${k.name} ${k.count}`.trim()).join(", "), ...(e.kinds.length > 1 ? [`= ${entryTotal(e)}`] : [])].filter(Boolean).join("  "));
  return [...lines, ...(list.length > 1 ? [total(listTotal(list))] : [])].join("\n");
}
