import type { SyncState } from "@freedomscan/schema";
import { syncWord } from "../lib/backup-words.ts";
import { useApp } from "../state/app.tsx";
import type { IconName } from "./icons.tsx";
import { StatusPill } from "./kit.tsx";

export const SYNC_TONE: Record<SyncState, "neutral" | "info" | "warning" | "success" | "danger"> = {
  local: "neutral",
  syncing: "info",
  synced: "success",
  offline: "neutral",
  conflict: "warning",
  failed: "danger",
};

const ICON: Record<SyncState, IconName> = {
  local: "clock",
  syncing: "sync",
  synced: "checkCircle",
  offline: "cloud",
  conflict: "warning",
  failed: "error",
};

/** Per-document sync state (§14.3): local / syncing / synced / offline / conflict / failed. */
export function SyncBadge({ state }: { state: SyncState }) {
  const { t } = useApp();
  return <StatusPill tone={SYNC_TONE[state]} icon={ICON[state]} label={t(syncWord(state))} />;
}
