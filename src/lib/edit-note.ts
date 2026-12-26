/**
 * Edits that were cut off, or left for later. Android may end the app while somebody looks up an account number in
 * another one, and it builds its screens anew after a change of font size. So what an edit has put on the pages is
 * written down as it changes (`native/edit-notes.ts`); the next time the editor opens, it is there again.
 */
import type { Doubt } from "@freedomscan/core";
import type { Layer } from "@freedomscan/studio/types";
import { change, changedKeys, undo, type EditState, type PagePicture } from "./editor.ts";
import type { DocState, PageOcr, PageState } from "./library/pages.ts";
import { shelfName } from "./unfinished.ts";

/** The page editor, or a form that is being filled in: each has its own. */
export type EditKind = "edit" | "fill";
export const EDIT_KINDS: readonly EditKind[] = ["edit", "fill"];

export interface NotedPage {
  key: string;
  /** The page it was changed from (`markOf`). */
  from: string;
  layers: Layer[];
  assets: Record<string, string>;
  /** Its picture, when that was changed too, with what is written on it (null: to be read again). */
  image?: PagePicture;
  text?: PageOcr | null;
}

/** What belongs to the answers of a form: which of them deserve another look, and whose card they came from. */
export interface FormAside {
  doubts: (readonly [string, Doubt])[];
  card: string | null;
}

export interface EditNote {
  v: 1;
  docId: string;
  kind: EditKind;
  /** When it was last changed. */
  at: string;
  /** When somebody last looked at it without changing anything: from then on it is kept as long as a new one. */
  seen?: string;
  /** The page that was on the screen. */
  page: string;
  pages: NotedPage[];
  aside?: FormAside;
}

export const isEditNote = (x: unknown): x is EditNote => {
  const n = x as EditNote;
  return typeof n === "object" && n !== null && n.v === 1 && EDIT_KINDS.includes(n.kind) && typeof n.docId === "string" && Number.isFinite(Date.parse(n.at)) && Array.isArray(n.pages) && n.pages.length > 0 && n.pages.every((p) => typeof p.key === "string" && typeof p.from === "string" && Array.isArray(p.layers) && typeof p.assets === "object");
};

/** Two notes of one edit that say the same: it was only opened again. */
export const sameEdit = (a: EditNote, b: EditNote): boolean => JSON.stringify([a.pages, a.aside]) === JSON.stringify([b.pages, b.aside]);

/** What a page is, in a few letters. A page of a PDF is the same before and after its picture was drawn. */
export const markOf = (p: PageState): string => shelfName(JSON.stringify([p.pdfPage === undefined ? (p.base ?? p.image) : [p.pdfPage, p.pdfSource ?? "", p.pdfRotate ?? 0], p.layers, p.assets]));
export type Marks = Readonly<Record<string, string>>;
export const marksOf = (s: Pick<DocState, "pages">): Marks => Object.fromEntries(s.pages.map((p) => [p.key, markOf(p)]));

/** What there is to keep of an edit; null: every page is as it was. */
export function noteOf(s: EditState, marks: Marks, about: Omit<EditNote, "v" | "pages">): EditNote | null {
  const pages = changedKeys(s).flatMap((key): NotedPage[] => {
    const now = s.draft[key]!;
    const from = marks[key];
    return from === undefined ? [] : [{ key, from, layers: now.layers, assets: now.assets, ...(now.image.uri === s.start[key]!.image.uri ? {} : { image: now.image, text: now.text ?? null }) }];
  });
  return pages.length > 0 ? { v: 1, ...about, pages } : null;
}

/** The pages of a note that are still what they were changed from. */
const fitting = (n: EditNote, marks: Marks): NotedPage[] => n.pages.filter((p) => marks[p.key] === p.from);
export const stillFits = (n: EditNote, marks: Marks): boolean => fitting(n, marks).length > 0;

/** The pages as the note has them, as one step that can be taken back. */
export function resumed(s: EditState, note: EditNote, marks: Marks, at: string): EditState {
  const pages = new Map(fitting(note, marks).map((p) => [p.key, p]));
  return change(s, at, [...pages.keys()], (p) => {
    const n = pages.get(p.key)!;
    return { ...p, layers: n.layers, assets: { ...p.assets, ...n.assets }, ...(n.image ? { image: n.image, text: n.text ?? null } : {}) };
  });
}

/** Back to the pages as they were opened; what was done since can be done again. */
export function fromTheStart(s: EditState): { state: EditState; page: string } | null {
  let back = undo(s);
  for (let next = back; next; next = undo(next.state)) back = next;
  return back;
}
