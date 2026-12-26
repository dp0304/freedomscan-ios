/**
 * The user's signatures and stamps: see-through pictures in the app's own folder. They stay on this
 * phone: not part of the library, never synced, not in the system's backup.
 */
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { newId } from "@freedomscan/studio/create";
import { noteSmall, readSmall } from "./small-files.ts";

export type InkKind = "signature" | "stamp";

export interface InkItem {
  id: string;
  kind: InkKind;
  file: string;
  width: number;
  height: number;
  createdAt: string;
}

const dir = () => new Directory(Paths.document, "ink");
const index = () => new File(dir(), "index.json");

let items: readonly InkItem[] = [];
let loaded = false;
const listeners = new Set<() => void>();

const isItem = (x: unknown): x is InkItem => {
  const i = x as InkItem;
  return typeof i === "object" && i !== null && typeof i.id === "string" && (i.kind === "signature" || i.kind === "stamp") && typeof i.file === "string" && i.width > 0 && i.height > 0;
};

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const data = JSON.parse(readSmall(index()) ?? "{}") as { items?: unknown[] };
    items = (data.items ?? []).filter(isItem).filter((i) => new File(dir(), i.file).exists);
  } catch {
    items = [];
  }
}

/** False: a full phone, and it is only there as long as the app runs. */
function set(next: readonly InkItem[]): boolean {
  const kept = noteSmall(index(), JSON.stringify({ v: 1, items: next }));
  items = next;
  for (const fn of listeners) fn();
  return kept;
}

export const inkUri = (i: InkItem): string => new File(dir(), i.file).uri;

/** Keeps a picture made by the engine; the newest comes first. */
export async function keepInk(kind: InkKind, picture: { uri: string; width: number; height: number }): Promise<InkItem> {
  load();
  const d = dir();
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  const id = newId(kind);
  const file = `${id}.png`;
  await new File(picture.uri).copy(new File(d, file));
  const item: InkItem = { id, kind, file, width: picture.width, height: picture.height, createdAt: new Date().toISOString() };
  if (!set([item, ...items])) {
    dropInk(id);
    throw new Error("ENOSPC: the signature could not be kept");
  }
  return item;
}

/** Documents that already carry it keep their own copy. */
export function dropInk(id: string): void {
  load();
  const item = items.find((i) => i.id === id);
  if (!item) return;
  set(items.filter((i) => i.id !== id));
  try {
    new File(dir(), item.file).delete();
  } catch {
    // already gone
  }
}

export function useInk(kind: InkKind): readonly InkItem[] {
  load();
  const all = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => items,
  );
  return all.filter((i) => i.kind === kind);
}
