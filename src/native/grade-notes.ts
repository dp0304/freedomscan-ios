/**
 * Marks on the pages of a document, kept as they are made, in the app's own folder: leaving the screen
 * in the middle of a pile of papers, the system closing the app or an emptied cache loses nothing.
 */
import type { GradeItem } from "@freedomscan/core";
import { Directory, File, Paths } from "expo-file-system";
import type { Mark } from "../lib/study/marks.ts";
import { dropSmall, noteSmall, readSmall } from "./small-files.ts";

export interface GradeNotes {
  /** What the AI said, by page key. */
  ai: ReadonlyMap<string, GradeItem[]>;
  hand: readonly Mark[];
  /** Marks whose question is in the notebook. */
  added: ReadonlySet<string>;
}
const NONE: GradeNotes = { ai: new Map(), hand: [], added: new Set() };
const kept = new Map<string, GradeNotes>();
const writing = new Map<string, ReturnType<typeof setTimeout>>();
const folder = () => new Directory(Paths.document, "marks");
const place = (docId: string) => new File(folder(), `${docId}.json`);

export async function gradeNotes(docId: string): Promise<GradeNotes> {
  const known = kept.get(docId);
  if (known) return known;
  try {
    const text = readSmall(place(docId));
    if (text === null) return NONE;
    const n = JSON.parse(text) as { ai: [string, GradeItem[]][]; hand: Mark[]; added: string[] };
    return { ai: new Map(n.ai), hand: n.hand, added: new Set(n.added) };
  } catch {
    return NONE;
  }
}

export function keepGradeNotes(docId: string, n: GradeNotes): void {
  if (n === NONE) return;
  kept.set(docId, n);
  clearTimeout(writing.get(docId));
  writing.set(
    docId,
    setTimeout(() => {
      writing.delete(docId);
      noteSmall(place(docId), JSON.stringify({ ai: [...n.ai], hand: n.hand, added: [...n.added] }));
    }, 600),
  );
}

/** The document is gone for good: its marks too. */
export function forgetGradeNotes(docId: string): void {
  clearTimeout(writing.get(docId));
  writing.delete(docId);
  kept.delete(docId);
  dropSmall(place(docId));
}
