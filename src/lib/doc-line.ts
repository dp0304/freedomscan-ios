/**
 * What the line of a document says in a list: its name, and the day the list is sorted by. Most names begin with a
 * day ("2026-01-01 Lease Example Ltd"): that day is left out where the line under the name tells it, and stands back
 * where it does not, so that the eye finds the word that tells two documents apart.
 */
import { documentSortDate as docDate, type ListedDocument, type SortKey } from "./library/types.ts";
import { dayOf } from "./time.ts";

export { docDate };

/** "2026-01-01 Lease" → its day and the rest. A name that is nothing but a day stays whole. */
export function splitName(title: string): { day: string; name: string } {
  const m = /^(\d{4}-\d{2}-\d{2})[\s_·,-]+(?=\S)(.+)$/s.exec(title);
  return m ? { day: m[1] as string, name: m[2] as string } : { day: "", name: title };
}

/** The day a list in this order shows. By name, the day a document came in: the names have their own. */
export const sortDay = (doc: Pick<ListedDocument, "documentDate" | "capturedAt">, sort: SortKey): string => (sort === "document_date" ? docDate(doc) : dayOf(doc.capturedAt));

export interface DocLineText {
  /** The day at the start of the name, where nothing else tells it; "" otherwise. */
  lead: string;
  name: string;
  /** `YYYY-MM-DD` to show under the name. */
  day: string;
  /** `day` is when the document came in (its time is known), not what it says itself. */
  added: boolean;
}

export function docLineText(doc: Pick<ListedDocument, "title" | "documentDate" | "capturedAt">, sort: SortKey): DocLineText {
  const { day: own, name } = splitName(doc.title);
  const day = sortDay(doc, sort);
  // Sorted by name, every name is shown as it is sorted.
  return { lead: own === day && sort !== "title" ? "" : own, name, day, added: sort !== "document_date" };
}
