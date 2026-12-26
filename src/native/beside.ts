/**
 * What was worked out about a document, kept beside it: translations, formulas with their corrections,
 * what an AI said about traces of editing. In the app's own folder like the library, because an emptied
 * cache would cost the user the same questions to their AI account once more. Gone when the document is
 * gone for good.
 */
import { Directory, File, Paths } from "expo-file-system";
import { dropSmall, noteSmall, readSmall } from "./small-files.ts";

const KINDS = ["translate", "formulas", "tamper"] as const;
export type BesideKind = (typeof KINDS)[number];

const folder = (kind: BesideKind) => new Directory(Paths.document, "beside", kind);
const place = (kind: BesideKind, docId: string) => new File(folder(kind), `${docId}.json`);
const writing = new Map<string, ReturnType<typeof setTimeout>>();

export async function readBeside<T>(kind: BesideKind, docId: string): Promise<T | null> {
  try {
    return JSON.parse(readSmall(place(kind, docId)) ?? "null") as T | null;
  } catch {
    return null;
  }
}

/** Written a moment later, so that pieces that arrive one by one make one file. */
export function keepBeside(kind: BesideKind, docId: string, value: unknown): void {
  const id = `${kind}/${docId}`;
  clearTimeout(writing.get(id));
  writing.set(
    id,
    setTimeout(() => {
      writing.delete(id);
      noteSmall(place(kind, docId), JSON.stringify(value));
    }, 400),
  );
}

export function forgetBeside(docId: string): void {
  for (const kind of KINDS) {
    clearTimeout(writing.get(`${kind}/${docId}`));
    writing.delete(`${kind}/${docId}`);
    dropSmall(place(kind, docId));
  }
}
