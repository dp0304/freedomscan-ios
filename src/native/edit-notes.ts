/** Edits that wait (`lib/edit-note.ts`), in the app's own folder: they hold what was typed into forms. */
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { EDIT_KINDS, isEditNote, sameEdit, type EditNote, type NotedPage } from "../lib/edit-note.ts";
import { shelfName } from "../lib/unfinished.ts";
import { placed, placeless } from "./places.ts";
import { dropSmall, readSmall, writeSmall } from "./small-files.ts";

/** What is on the disk is never older than this. */
const WRITE_AFTER = 800;
/** Whoever has not come back by then does not miss it. */
const KEEP_DAYS = 60;
/** As long as throwing one away can be undone. */
const GONE_AFTER = 60_000;

type Of = Pick<EditNote, "docId" | "kind">;
const root = () => new Directory(Paths.document, "edits");
const nameOf = (o: Of) => `${o.docId}.${o.kind}`;
const file = (name: string) => new File(root(), `${name}.json`);
/** The engine draws into the cache, which is emptied: a picture that was changed itself gets a copy here. */
const folder = (name: string) => new Directory(root(), name);

let notes: Map<string, EditNote> | null = null;
let view: readonly EditNote[] = [];
const listeners = new Set<() => void>();
const going = new Map<string, ReturnType<typeof setTimeout>>();
let next: { name: string; make: () => EditNote | null } | null = null;
let wait: ReturnType<typeof setTimeout> | null = null;

function tell(): void {
  view = [...(notes?.values() ?? [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  for (const fn of listeners) fn();
}

const there = (uri: string): boolean => {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
};

/** A note without what is gone: a signature that was thrown away meanwhile, a picture that was not kept. */
function usable(n: EditNote): EditNote | null {
  const pages = n.pages.flatMap((p): NotedPage[] => {
    if (p.image && !there(p.image.uri)) return [];
    const assets = Object.fromEntries(Object.entries(p.assets).filter(([, uri]) => there(uri)));
    return [{ ...p, assets, layers: p.layers.filter((l) => l.kind !== "image" || assets[l.asset] !== undefined) }];
  });
  return pages.length > 0 ? { ...n, pages } : null;
}

/** What earlier runs left, read once: before an editor opens, so that what nobody needs can go. */
function load(now = Date.now()): Map<string, EditNote> {
  if (notes) return notes;
  notes = new Map();
  try {
    const dir = root();
    if (!dir.exists) return notes;
    const unread = new Set<string>();
    for (const name of new Set(dir.list().flatMap((f) => (f instanceof Directory ? [] : (/^(.+\.(?:edit|fill))\.json(?:\.old)?$/.exec(f.name)?.[1] ?? []))))) {
      let text: string | null;
      try {
        text = readSmall(file(name));
      } catch {
        unread.add(name); // at the next start
        continue;
      }
      let note: unknown = null;
      try {
        note = JSON.parse(placed(text ?? "null"));
      } catch {
        // not one of ours
      }
      const kept = isEditNote(note) && nameOf(note) === name && now - Date.parse(note.seen ?? note.at) < KEEP_DAYS * 86_400_000 ? usable(note) : null;
      if (kept) notes.set(name, kept);
      else dropSmall(file(name));
    }
    for (const f of dir.list()) {
      if (f instanceof Directory) unread.has(f.name) || clear(f.name);
      else if (f.name.endsWith(".part")) f.delete();
    }
  } catch {
    // A folder that can't be read has nothing to offer.
  }
  tell();
  return notes;
}

/** Removes the pictures of a note but those it still shows. */
function clear(name: string): void {
  try {
    const dir = folder(name);
    if (!dir.exists) return;
    const used = new Set(notes?.get(name)?.pages.flatMap((p) => p.image?.uri ?? []) ?? []);
    if (used.size === 0) dir.delete();
    else for (const f of dir.list()) if (!used.has(f.uri)) f.delete();
  } catch {
    // the next start gets it
  }
}

/** Where a picture is safe. */
function keep(name: string, uri: string): string {
  const dir = folder(name);
  if (uri.startsWith(dir.uri)) return uri;
  const at = new File(dir, shelfName(uri));
  if (at.exists) return at.uri;
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  // It has its name only once it is whole.
  const part = new File(dir, `${shelfName(uri)}.part`);
  new File(uri).copySync(part, { overwrite: true });
  part.moveSync(at);
  return new File(dir, shelfName(uri)).uri;
}

/** False: a full phone. The edit is still there as long as the app runs. */
function write(): boolean {
  if (wait) clearTimeout(wait);
  wait = null;
  if (!next) return true;
  const { name, make } = next;
  next = null;
  const all = load();
  const note = make();
  if (!note) {
    if (all.delete(name)) {
      dropSmall(file(name));
      tell();
    }
    return true;
  }
  try {
    const was = all.get(name);
    let kept: EditNote = { ...note, pages: note.pages.map((p) => (p.image ? { ...p, image: { ...p.image, uri: keep(name, p.image.uri) } } : p)) };
    // The editor writes it down as soon as it is on the pages again: the word about it goes on saying when it was changed.
    if (was && sameEdit(was, kept)) kept = { ...kept, at: was.at, seen: note.at };
    writeSmall(file(name), placeless(JSON.stringify(kept)));
    all.set(name, kept);
    // The screens under the editor hear of it when it closes (`flushEdits`).
    if (!was) tell();
    return true;
  } catch {
    return false;
  }
}

/** Writes down how an edit stands, a moment after a change. `make` returning null: there is nothing to keep any more. */
export function noteEdit(of: Of, make: () => EditNote | null): void {
  const name = nameOf(of);
  if (next && next.name !== name) write();
  next = { name, make };
  wait ??= setTimeout(write, WRITE_AFTER);
}

/** Writes what is still waiting. False: it could not be kept. */
export function flushEdits(): boolean {
  const ok = write();
  if (notes) tell();
  return ok;
}

/** An edit is over: it was saved, or thrown away. The function it returns brings it back as long as a message about it stands. */
export function dropEdit(of: Of): () => void {
  const name = nameOf(of);
  if (next?.name === name) next = null;
  const all = load();
  const note = all.get(name);
  dropSmall(file(name));
  if (all.delete(name)) tell();
  clearTimeout(going.get(name));
  going.set(
    name,
    setTimeout(() => {
      going.delete(name);
      clear(name);
    }, GONE_AFTER),
  );
  return () => {
    if (!note || !going.has(name) || all.has(name)) return;
    clearTimeout(going.get(name));
    going.delete(name);
    noteEdit(of, () => note);
    flushEdits();
  };
}

/** The document is gone for good. */
export function forgetEdits(docId: string): void {
  for (const kind of EDIT_KINDS) {
    const name = nameOf({ docId, kind });
    if (!load().has(name)) continue;
    dropEdit({ docId, kind });
    clear(name);
  }
}

export function leftEdit(of: Of): EditNote | null {
  if (next?.name === nameOf(of)) write();
  return load().get(nameOf(of)) ?? null;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
/** All that wait, the latest first. */
export const useLeftEdits = (): readonly EditNote[] =>
  useSyncExternalStore(subscribe, () => {
    load();
    return view;
  });

AppState.addEventListener("change", (state) => {
  if (state !== "active") write();
});
