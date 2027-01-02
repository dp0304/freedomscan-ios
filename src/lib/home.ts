/**
 * What the use somebody chose sets up, and what the home screen shows (§3.1, §7.4, §13.3).
 * - Shortcuts: each chosen use's 4 shortcuts in selection order, de-duplicated. They lead the list of
 *   "What do you want to do?" (`commonTools`). Skipped → generic set + document mode.
 * - Camera default mode: the first chosen use's mode (applications → ID card).
 */
import {
  CaptureMode,
  USE_CASE_CAMERA_MODE,
  USE_CASE_SHORTCUTS,
  type DocumentType,
  type Field,
  type Shortcut,
  type UseCase,
  type UseProfile,
} from "@freedomscan/schema";

export const GENERIC_SHORTCUTS: Shortcut[] = ["scan", "id_front_back", "extract_text", "compress_to_size"];

const ALL_SHORTCUTS: Shortcut[] = (["study", "work", "household", "applications"] as UseCase[]).flatMap(
  (u) => USE_CASE_SHORTCUTS[u],
);

function dedupe<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

export function buildUseProfile(uses: readonly UseCase[]): UseProfile {
  const ordered = dedupe(uses);
  if (ordered.length === 0) {
    return {
      uses: [],
      shortcuts: [...GENERIC_SHORTCUTS],
      moreShortcuts: dedupe(ALL_SHORTCUTS).filter((s) => !GENERIC_SHORTCUTS.includes(s)),
      cameraDefaultMode: "document",
    };
  }
  const all = dedupe(ordered.flatMap((u) => USE_CASE_SHORTCUTS[u]));
  const first = ordered[0] as UseCase;
  return {
    uses: ordered,
    shortcuts: all.slice(0, 4),
    moreShortcuts: all.slice(4),
    cameraDefaultMode: USE_CASE_CAMERA_MODE[first],
  };
}

// ---------------------------------------------------------------------------
// The home screen: one paper in front, the others below it
// ---------------------------------------------------------------------------

/** What is due within a month stands on the home screen, however long ago it was scanned. */
export const SOON_DAYS = 30;
/** How many papers stand below the first one; the rest is behind "all files". Three, two or four go into a row. */
export const SHELF = 24;
/** So many scans and edits that wait have a row of their own; the others come out with one tap. */
export const ROWS = 3;

export interface HomeView<W, D> {
  /** The paper in front: what came in or was left last. Null: there is nothing at all. */
  first: { kind: "waiting"; item: W } | { kind: "doc"; doc: D } | null;
  /** The other scans and edits that wait, the latest first. All of them: none may be forgotten. */
  waiting: W[];
  /** The papers below. */
  shelf: D[];
}

/**
 * `waiting`: scans and edits nobody has saved yet. `recent`: the library, what came in last first. `due`: documents with
 * a day that is near, the soonest first; they stand right behind the newest paper, because nobody scrolls for a bill.
 */
export function homeView<W extends { at: string }, D extends { id: string; capturedAt: string }>({ waiting, recent, due }: { waiting: readonly W[]; recent: readonly D[]; due: readonly D[] }): HomeView<W, D> {
  const open = [...waiting].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const [newest] = recent;
  // What was left later than the last paper came in is what somebody was just doing.
  const goOn = open[0] && (!newest || Date.parse(open[0].at) >= Date.parse(newest.capturedAt)) ? open[0] : null;
  const first: HomeView<W, D>["first"] = goOn ? { kind: "waiting", item: goOn } : newest ? { kind: "doc", doc: newest } : null;
  const shown = first?.kind === "doc" ? first.doc.id : null;
  const papers = recent.filter((d) => d.id !== shown);
  const soon = due.filter((d) => d.id !== shown);
  const near = new Set(soon.map((d) => d.id));
  const lead = papers.slice(0, 1).filter((d) => !near.has(d.id));
  const rest = papers.slice(lead.length).filter((d) => !near.has(d.id));
  return { first, waiting: goOn ? open.slice(1) : open, shelf: [...lead, ...soon, ...rest].slice(0, SHELF) };
}

/** "Just scanned" is true for an hour. */
export const isJustNow = (capturedAt: string, now: Date): boolean => {
  const ago = now.getTime() - Date.parse(capturedAt);
  return ago > -60_000 && ago < 3_600_000;
};

/** The sum on a paper that is about one: what was paid, what has to be paid. Salaries and balances stay inside. */
const AMOUNT: Partial<Record<DocumentType, string>> = { receipt: "total", invoice: "amount", bill: "amountDue" };
export function amountOf(doc: { type: DocumentType; sensitivity: string; meta: { fields: readonly Field[] } }): Field | null {
  const key = AMOUNT[doc.type];
  if (!key || doc.sensitivity === "sensitive") return null;
  const f = doc.meta.fields.find((x) => x.key === key);
  const value = typeof f?.value === "string" ? Number(f.value.replace(/,/g, "")) : f?.value;
  return f && typeof value === "number" && Number.isFinite(value) && value !== 0 ? { ...f, value } : null;
}

/**
 * The home screen says one thing at a time, in one line: somebody who waits for an answer comes first, a proposal last.
 * What is not said now is said when this one is dealt with.
 */
export const WORDS = ["requests", "arriving", "basic", "news", "remind"] as const;
export type Word = (typeof WORDS)[number];
export const firstWord = (has: Record<Word, boolean>): Word | null => WORDS.find((w) => has[w]) ?? null;

const CAPTURE_MODES: ReadonlySet<string> = new Set<string>(CaptureMode.options);

export function isCaptureMode(v: unknown): v is CaptureMode {
  return typeof v === "string" && CAPTURE_MODES.has(v);
}

export interface FolderPreview<F, D> {
  folder: F;
  /** Documents in the folder and its subfolders (same rule as the folder screen). */
  count: number;
  /** Up to three newest documents for the paper fan. */
  previews: D[];
}

/**
 * Folder cards for Documents: top-level folders with their document count and the three
 * most recently captured documents (subfolders included), in the repository's folder order, the empty ones last.
 */
export function folderPreviews<F extends { path: string; parentId: string | null }, D extends { id: string; folderPath: string; capturedAt: string }>(
  folders: readonly F[],
  docs: readonly D[],
): FolderPreview<F, D>[] {
  const newest = [...docs].sort((a, b) => (a.capturedAt < b.capturedAt ? 1 : a.capturedAt > b.capturedAt ? -1 : 0));
  return folders
    .filter((f) => f.parentId === null)
    .map((folder) => {
      const inside = newest.filter((d) => d.folderPath === folder.path || d.folderPath.startsWith(`${folder.path}/`));
      return { folder, count: inside.length, previews: inside.slice(0, 3) };
    })
    .sort((a, b) => Number(b.count > 0) - Number(a.count > 0));
}
