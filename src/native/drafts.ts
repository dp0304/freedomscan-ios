/**
 * Résumés and letters that are being written. They lie in the app's own folder and not in the
 * library: only a finished page is a document. Nothing of it leaves the phone.
 */
import { Directory, File, Paths } from "expo-file-system";
import { useMemo, useSyncExternalStore } from "react";
import type { PageLang } from "../lib/pictures/lang.ts";
import { kindOf, type PaperKind, type Values } from "../lib/papers/form.ts";
import { newId } from "../lib/ids.ts";
import { noteSmall, readSmall } from "./small-files.ts";

export interface DraftPicture {
  /** File name in the folder of the drafts. */
  file: string;
  width: number;
  height: number;
}

export interface PaperDraft {
  id: string;
  template: string;
  /** Language of the page, not of the app. */
  lang: PageLang;
  values: Values;
  /** `whole` is the photo as it was chosen, `used` the part that is printed. */
  photo?: { whole: DraftPicture; used: DraftPicture };
  /** Colour in place of the design's own. */
  accent?: string;
  paper?: "a4" | "letter";
  /** Years as 民國. */
  era?: "roc";
  /** Ids of the signature and the stamp on it (`ink-store`). */
  sign?: string;
  seal?: string;
  /** First page as it was last seen. */
  thumb?: string;
  updatedAt: string;
  /** The document made of it last. */
  docId?: string;
}

const dir = () => new Directory(Paths.document, "drafts");
const index = () => new File(dir(), "papers.json");

let items: readonly PaperDraft[] = [];
let loaded = false;
let wait: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const isDraft = (x: unknown): x is PaperDraft => {
  const d = x as PaperDraft;
  return typeof d === "object" && d !== null && typeof d.id === "string" && /^(resume|doc)-/.test(d.template) && typeof d.values === "object" && d.values !== null && typeof d.updatedAt === "string";
};

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    items = ((JSON.parse(readSmall(index()) ?? "{}") as { items?: unknown[] }).items ?? []).filter(isDraft);
  } catch {
    items = [];
  }
}

function folder(): Directory {
  const d = dir();
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

/** Writes what is still waiting. */
export function flushDrafts(): void {
  if (!wait) return;
  clearTimeout(wait);
  wait = null;
  noteSmall(index(), JSON.stringify({ v: 1, items }));
}

function set(next: readonly PaperDraft[]): void {
  items = next;
  if (wait) clearTimeout(wait);
  wait = setTimeout(flushDrafts, 400);
  for (const fn of listeners) fn();
}

const drop = (names: readonly (string | undefined)[]): void => {
  for (const n of names) {
    if (!n || items.some((d) => [d.thumb, d.photo?.whole.file, d.photo?.used.file].includes(n))) continue;
    try {
      new File(dir(), n).delete();
    } catch {
      // already gone
    }
  }
};
const filesOf = (d: PaperDraft | undefined): (string | undefined)[] => [d?.thumb, d?.photo?.whole.file, d?.photo?.used.file];

/** Keeps a draft; the one written last comes first. */
export function putDraft(d: PaperDraft): void {
  load();
  const was = items.find((x) => x.id === d.id);
  set([d, ...items.filter((x) => x.id !== d.id)]);
  drop(filesOf(was));
}

export function dropDraft(id: string): void {
  load();
  const was = items.find((d) => d.id === id);
  set(items.filter((d) => d.id !== id));
  drop(filesOf(was));
}

export const draftFile = (name: string): string => new File(dir(), name).uri;

/** A picture for a draft as a file of its own. */
export async function draftPicture(p: { uri: string; width: number; height: number }): Promise<DraftPicture> {
  const file = `${newId()}.${/\.png$/i.test(p.uri) ? "png" : "jpg"}`;
  await new File(p.uri).copy(new File(folder(), file));
  return { file, width: p.width, height: p.height };
}

/** The same once more, for another job or in another language. */
export function copyDraft(d: PaperDraft): PaperDraft {
  const { docId: _made, thumb: _thumb, ...rest } = d;
  return { ...rest, id: newId(), updatedAt: new Date().toISOString() };
}

export function drafts(kind: PaperKind): readonly PaperDraft[] {
  load();
  return items.filter((d) => kindOf(d.template) === kind);
}

export function useDrafts(kind: PaperKind): readonly PaperDraft[] {
  load();
  const all = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => items,
  );
  return useMemo(() => all.filter((d) => kindOf(d.template) === kind), [all, kind]);
}
