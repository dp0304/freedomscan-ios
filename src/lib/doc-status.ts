/**
 * The one status a document shows in lists and grids (spec › Document thumbnail): most urgent first.
 * Sync trouble (conflict, failed) beats "to sort", which beats "PDF pending", which beats routine sync
 * states (local, syncing, offline). Synced documents show nothing.
 */
import type { SyncState } from "@freedomscan/schema";
import type { DocumentRecord } from "./library/types.ts";

export type DocStatusKind = { kind: "sync"; state: SyncState } | { kind: "toSort" } | { kind: "pendingPdf" };

export function docStatusOf(doc: Pick<DocumentRecord, "needsReview" | "fileStatus">, sync: SyncState | null): DocStatusKind | null {
  if (sync === "conflict" || sync === "failed") return { kind: "sync", state: sync };
  if (doc.needsReview) return { kind: "toSort" };
  if (doc.fileStatus === "pending_pdf") return { kind: "pendingPdf" };
  if (sync && sync !== "synced") return { kind: "sync", state: sync };
  return null;
}
