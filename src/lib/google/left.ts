/**
 * A Google Drive that was left with "Stop syncing". The sign-in is deleted; what stays is which folder it was, and what
 * had been the same on both sides (`SqlSyncStore.rest`). So the same account goes on in the same folder later, also when
 * the folder was renamed, and no document looks as if both sides had changed it.
 */
import type { AppSettings } from "../settings.ts";

export interface GoogleLeft {
  accountId: string;
  folderId: string;
  /** What is noted about it lies under this id. */
  targetId: string;
}

/** The settings after "Stop syncing". `again` false: that folder is gone, nobody comes back to it. */
export function leftPlace(s: AppSettings, { again = true }: { again?: boolean } = {}): AppSettings {
  const { sync } = s;
  const others = s.googleLeft.filter((l) => l.accountId !== sync?.google?.accountId);
  return {
    ...s,
    sync: null,
    onboarding: { ...s.onboarding, storage: "device" },
    ...(sync?.google ? { googleLeft: again ? [...others, { ...sync.google, targetId: sync.targetId }] : others } : {}),
  };
}
