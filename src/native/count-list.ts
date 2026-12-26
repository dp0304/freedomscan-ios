/** The running list of counts with their pictures. It stays on this phone until it is cleared. */
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { readEntries, type CountEntry } from "../lib/pictures/tally.ts";
import { noteSmall, readSmall } from "./small-files.ts";

const dir = () => new Directory(Paths.document, "counts");
const index = () => new File(dir(), "index.json");
const MOST = 500;

let items: readonly CountEntry[] = [];
let loaded = false;
const listeners = new Set<() => void>();

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    items = readEntries(readSmall(index()) ?? "[]").filter((e) => new File(dir(), e.picture).exists);
  } catch {
    items = [];
  }
}

function set(next: readonly CountEntry[]): void {
  const kept = new Set(next.map((e) => e.picture));
  const gone = items.filter((e) => !kept.has(e.picture));
  items = next;
  noteSmall(index(), JSON.stringify(items));
  // Without its picture an entry is gone, even when the list could not be written.
  for (const e of gone) {
    const p = new File(dir(), e.picture);
    if (p.exists) p.delete();
  }
  for (const fn of listeners) fn();
}

export const countedUri = (e: Pick<CountEntry, "picture">): string => new File(dir(), e.picture).uri;

/** Newest first. The picture is copied: what the engine made does not stay. */
export async function noteCount(entry: Omit<CountEntry, "picture">, pictureUri: string): Promise<void> {
  load();
  const d = dir();
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  const to = new File(d, `${entry.id}.jpg`);
  if (to.exists) to.delete();
  await new File(pictureUri).copy(to);
  set([{ ...entry, picture: to.name }, ...items].slice(0, MOST));
}
export const changeNote = (id: string, note: string): void => set(items.map((e) => (e.id === id ? { ...e, note: note.trim() } : e)));
export const dropCount = (id: string): void => set(items.filter((e) => e.id !== id));
export const clearCounts = (): void => set([]);

export function useCounts(): readonly CountEntry[] {
  load();
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => items,
  );
}
