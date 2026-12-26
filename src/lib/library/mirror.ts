/**
 * A second copy of every PDF in a folder of the phone, in the same subfolders: what has to be done
 * there. Only the decisions; `src/native/mirror.ts` carries them out.
 */
export interface MirrorFile {
  /** Path in the library when it was copied. */
  want: string;
  /** Path in the folder: a number is added when the name was taken by somebody else's file. */
  path: string;
  rev: string;
  bytes: number;
}

export interface MirrorState {
  /** The folder all this is about. */
  tree: string;
  files: Record<string, MirrorFile>;
  /** Folders used so far; removed again when nothing is in them. */
  folders: string[];
}

export interface MirrorDoc {
  id: string;
  path: string;
  /** Changes with the PDF. Null while it is being written: then the old copy stays as it is. */
  rev: string | null;
  bytes: number;
}

export interface MirrorPlan {
  remove: { id: string; path: string }[];
  move: { id: string; from: string; to: string }[];
  /** `over`: our own older copy at this path is replaced. */
  copy: { id: string; path: string; over: string | null }[];
}

/** How long a new document waits to be read at most: without its kind nothing is known to be sensitive. */
const READING_MS = 10 * 60_000;

/**
 * Which documents are copied. `left`: sensitive ones that are not. `waiting`: new ones that are still being read, and
 * may turn out to be a passport: in that folder every app could have taken it before it was removed again.
 */
export function toMirror<D extends { id: string; sensitivity: string; capturedAt: string }>(docs: readonly D[], o: { sensitive: boolean; unread: (id: string) => boolean; now: number }): { mine: D[]; left: number; waiting: number } {
  if (o.sensitive) return { mine: [...docs], left: 0, waiting: 0 };
  const open = docs.filter((d) => d.sensitivity !== "sensitive");
  const waits = (d: D) => {
    const age = o.now - Date.parse(d.capturedAt);
    return age >= 0 && age < READING_MS && o.unread(d.id);
  };
  const mine = open.filter((d) => !waits(d));
  return { mine, left: docs.length - open.length, waiting: open.length - mine.length };
}

export const emptyMirror = (tree: string): MirrorState => ({ tree, files: {}, folders: [] });

const same = (path: string) => path.normalize("NFC").toLowerCase();
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Steps in the order `remove`, `move`, `copy`: then no file is ever written over another one. */
export function planMirror(docs: readonly MirrorDoc[], state: MirrorState): MirrorPlan {
  const plan: MirrorPlan = { remove: [], move: [], copy: [] };
  const wanted = new Set(docs.map((d) => d.id));
  const taken = new Map<string, string>();
  for (const [id, f] of Object.entries(state.files)) {
    if (wanted.has(id)) taken.set(same(f.path), id);
    else plan.remove.push({ id, path: f.path });
  }
  for (const d of docs) {
    const f = state.files[d.id];
    if (!f) {
      if (d.rev !== null) plan.copy.push({ id: d.id, path: d.path, over: null });
      continue;
    }
    if (f.want !== d.path) {
      const other = taken.get(same(d.path));
      if (other !== undefined && other !== d.id) {
        // Two documents have changed names with each other: both go, both come again.
        if (d.rev === null) continue;
        plan.remove.push({ id: d.id, path: f.path });
        plan.copy.push({ id: d.id, path: d.path, over: null });
        continue;
      }
      plan.move.push({ id: d.id, from: f.path, to: d.path });
    }
    if (d.rev !== null && f.rev !== d.rev) plan.copy.push({ id: d.id, path: d.path, over: d.path });
  }
  return plan;
}

/** Folders that are not needed any more, deepest first. */
export function spareFolders(state: MirrorState): string[] {
  const used = new Set<string>();
  for (const f of Object.values(state.files)) for (let at = folderOf(f.path); at; at = folderOf(at)) used.add(same(at));
  return state.folders.filter((f) => !used.has(same(f))).sort((a, b) => b.split("/").length - a.split("/").length);
}

/** Every folder on the way to `path`. */
export function foldersTo(path: string): string[] {
  const out: string[] = [];
  for (let at = folderOf(path); at; at = folderOf(at)) out.push(at);
  return out;
}

export interface Listed {
  name: string;
  folder: boolean;
  size: number;
}

/**
 * What the folder really holds against what we remember: copies that somebody deleted come again,
 * copies that were cut off are written again.
 */
export function checkMirror(state: MirrorState, listed: ReadonlyMap<string, readonly Listed[] | null>): MirrorState {
  const files: Record<string, MirrorFile> = {};
  for (const [id, f] of Object.entries(state.files)) {
    const there = listed.get(folderOf(f.path));
    if (there === undefined) {
      files[id] = f;
      continue;
    }
    const name = same(f.path.slice(f.path.lastIndexOf("/") + 1));
    const found = there?.find((x) => !x.folder && same(x.name) === name);
    if (found) files[id] = found.size >= 0 && found.size !== f.bytes ? { ...f, rev: "" } : f;
  }
  return { ...state, files };
}

export function parseMirror(text: string, tree: string): MirrorState {
  try {
    const raw = JSON.parse(text) as Partial<MirrorState>;
    // Another folder starts from nothing.
    if (raw.tree === tree && raw.files && Array.isArray(raw.folders)) return { tree, files: raw.files, folders: raw.folders };
  } catch {
    // a damaged list is like none: copies that are there are recognised again
  }
  return emptyMirror(tree);
}
