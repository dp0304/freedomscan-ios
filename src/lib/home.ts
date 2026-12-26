/**
 * Use profile & home screen model (§3.1, §7.4, §8.3, §13.3).
 * - Shortcuts: concatenate each chosen use's 4 shortcuts in selection order, de-duplicate,
 *   first 4 on the home screen, the rest under "More". Skipped → generic set + document mode.
 * - Camera default mode: the first chosen use's mode (applications → ID card).
 * - Sections: per use (§7.4) + search and "recent" for everyone; "to review" appears for everyone
 *   whenever a document carries a "please confirm" (§8.3).
 */
import {
  CaptureMode,
  USE_CASE_CAMERA_MODE,
  USE_CASE_SHORTCUTS,
  type DocumentType,
  type Shortcut,
  type UseCase,
  type UseProfile,
} from "@freedomscan/schema";
import { daysBetween, parseIsoDate } from "./time.ts";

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

export type HomeSectionId =
  | "review_today"
  | "recent_handouts"
  | "to_review"
  | "expiring"
  | "family_recent"
  | "active_packets"
  | "id_expiring"
  | "recent";

export const USE_CASE_SECTIONS: Record<UseCase, HomeSectionId[]> = {
  study: ["review_today", "recent_handouts"],
  work: ["to_review", "recent"],
  household: ["expiring", "to_review", "family_recent"],
  applications: ["active_packets", "id_expiring"],
};

/** Section order for the home screen. "recent" is always last; "to_review" always present. */
export function homeSectionOrder(uses: readonly UseCase[]): HomeSectionId[] {
  const base = uses.length === 0 ? (["to_review", "expiring"] as HomeSectionId[]) : uses.flatMap((u) => USE_CASE_SECTIONS[u]);
  const order: HomeSectionId[] = dedupe(base).filter((s) => s !== "recent");
  if (!order.includes("to_review")) order.push("to_review");
  order.push("recent");
  return order;
}

// ---------------------------------------------------------------------------
// Home model: which sections have something to show
// ---------------------------------------------------------------------------

export interface HomeDocument {
  id: string;
  title: string;
  type: DocumentType;
  folderPath: string;
  documentDate: string | null;
  capturedAt: string;
  needsReview: boolean;
  thumbnailUri?: string;
}

export interface HomeReminder {
  id: string;
  documentId: string | null;
  title: string;
  dueDate: string;
  documentType?: DocumentType;
}

export interface HomeInput {
  uses: readonly UseCase[];
  recent: HomeDocument[];
  toReview: HomeDocument[];
  reminders: HomeReminder[];
  mistakesDueToday: number;
  activePackets: { id: string; title: string; missing: number }[];
  familyRecent: HomeDocument[];
  today: Date;
  /** "Expiring" window in days (default 90). */
  expiringWithinDays?: number;
}

export interface ExpiringItem extends HomeReminder {
  daysLeft: number;
}

export type HomeSection =
  | { id: "review_today"; count: number }
  | { id: "recent_handouts"; items: HomeDocument[] }
  | { id: "to_review"; items: HomeDocument[] }
  | { id: "expiring"; items: ExpiringItem[] }
  | { id: "id_expiring"; items: ExpiringItem[] }
  | { id: "family_recent"; items: HomeDocument[] }
  | { id: "active_packets"; items: { id: string; title: string; missing: number }[] }
  | { id: "recent"; items: HomeDocument[] };

const ID_TYPES: ReadonlySet<DocumentType> = new Set<DocumentType>(["id_card", "passport", "drivers_license", "insurance_card"]);
const HANDOUT_TYPES: ReadonlySet<DocumentType> = new Set<DocumentType>(["notes", "exam_paper", "other"]);

export function expiringItems(reminders: HomeReminder[], today: Date, withinDays: number): ExpiringItem[] {
  return reminders
    .map((r) => {
      const due = parseIsoDate(r.dueDate);
      return due ? { ...r, daysLeft: daysBetween(today, due) } : null;
    })
    .filter((r): r is ExpiringItem => r !== null && r.daysLeft >= 0 && r.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

/**
 * Sections to render, in order. Empty sections are dropped except "recent", which shows the
 * §13.17 empty state ("No documents yet…") when the library is empty.
 */
export function buildHomeModel(input: HomeInput): HomeSection[] {
  const within = input.expiringWithinDays ?? 90;
  const expiring = expiringItems(input.reminders, input.today, within);
  const out: HomeSection[] = [];
  for (const id of homeSectionOrder(input.uses)) {
    switch (id) {
      case "review_today":
        if (input.mistakesDueToday > 0) out.push({ id, count: input.mistakesDueToday });
        break;
      case "recent_handouts": {
        const items = input.recent.filter((d) => HANDOUT_TYPES.has(d.type) && d.folderPath !== "").slice(0, 3);
        if (items.length > 0) out.push({ id, items });
        break;
      }
      case "to_review":
        if (input.toReview.length > 0) out.push({ id, items: input.toReview.slice(0, 6) });
        break;
      case "expiring":
        if (expiring.length > 0) out.push({ id, items: expiring.slice(0, 5) });
        break;
      case "id_expiring": {
        const items = expiring.filter((e) => e.documentType && ID_TYPES.has(e.documentType));
        // Avoid listing the same reminders twice when "expiring" is already shown.
        const shownAlready = out.some((s) => s.id === "expiring");
        if (items.length > 0 && !shownAlready) out.push({ id, items: items.slice(0, 5) });
        break;
      }
      case "family_recent":
        if (input.familyRecent.length > 0) out.push({ id, items: input.familyRecent.slice(0, 5) });
        break;
      case "active_packets":
        if (input.activePackets.length > 0) out.push({ id, items: input.activePackets });
        break;
      case "recent":
        out.push({ id, items: input.recent.slice(0, 10) });
        break;
    }
  }
  return out;
}

/** Mode preselected on the camera: explicit request (long-press menu / shortcut) wins, then the use profile. */
export function initialCameraMode(profile: UseProfile, requested?: string | null): CaptureMode {
  return isCaptureMode(requested) ? requested : profile.cameraDefaultMode;
}

const CAPTURE_MODES: ReadonlySet<string> = new Set<string>(CaptureMode.options);

export function isCaptureMode(v: unknown): v is CaptureMode {
  return typeof v === "string" && CAPTURE_MODES.has(v);
}

// ---------------------------------------------------------------------------------------------
// Home layout helpers (visual language › Mobile screens › Home)
// ---------------------------------------------------------------------------------------------

export type Greeting = "morning" | "afternoon" | "evening";

/** Large-title greeting by local time: 05–11 morning, 12–17 afternoon, otherwise evening. */
export function greetingFor(now: Date): Greeting {
  const h = now.getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 18) return "afternoon";
  return "evening";
}

export interface FolderPreview<F, D> {
  folder: F;
  /** Documents in the folder and its subfolders (same rule as the folder screen). */
  count: number;
  /** Up to three newest documents for the paper fan. */
  previews: D[];
}

/**
 * Folder cards for home and Documents: top-level folders with their document count and the three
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
