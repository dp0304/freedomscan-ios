/** What is said about the place the documents are backed up to. That they are there is said only when it is so. */
import type { SyncState } from "@freedomscan/schema";
import { syncCause } from "./causes.ts";

export interface BackupView {
  state: SyncState | "off";
  running: boolean;
  lastSyncAt: string | null;
  /** What the last pass stumbled over, in the words of the library that did it. */
  error: string | null;
  counts: Record<SyncState, number>;
}

/** The catalogue has "saved on this device" for "local". Beside a connected place what counts is that a document is not there yet. */
export const syncWord = (state: SyncState): string => (state === "local" ? "m.sync.never" : `sync.${state}`);

/** Documents that are not there, or not in their last version. */
export const notThere = (b: Pick<BackupView, "counts">): number => b.counts.local + b.counts.failed + b.counts.offline;

/** The state of the whole library; null without a place. Between two passes, and after a start, what the last one left counts. */
export function backupState(b: BackupView): SyncState | null {
  if (b.state === "off") return null;
  if (b.running) return "syncing";
  // A phone without a connection has no trouble with its backup: the next pass makes up for it.
  if (b.state === "offline" || (b.state === "failed" && b.error !== null && syncCause(b.error).key === "er.sync.offline")) return "offline";
  if (b.state === "failed") return "failed";
  if (b.state === "conflict" || b.counts.conflict > 0) return "conflict";
  return b.lastSyncAt !== null && notThere(b) === 0 ? "synced" : "local";
}

/** Something only the user can put right: a wrong password, a full disk, two versions of a document. */
export const needsLook = (state: SyncState | null): boolean => state === "failed" || state === "conflict";

/** What stopped the last pass, for `syncCause`; null when nothing did. A refused password is no error in the engine's report but an event of its own, and "offline" is a state without a word. */
export function stoppedBy(b: BackupView & { lastReport: { events: readonly { type: string; detail?: string }[] } | null }): string | null {
  if (b.error !== null) return b.error;
  if (b.state === "offline") return "network unavailable";
  return b.state === "failed" ? (b.lastReport?.events.find((e) => e.type === "auth_expired")?.detail ?? "") : null;
}

/** Every document is there, as far as the last pass knows: stays so while the next one looks, so that no sentence comes and goes with each pass. */
export const allThere = (b: BackupView): boolean => b.lastSyncAt !== null && notThere(b) === 0 && b.counts.conflict === 0 && b.state !== "off" && !needsLook(b.running ? null : backupState(b));
