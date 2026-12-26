import { describe, expect, it } from "vitest";
import { allThere, backupState, needsLook, notThere, stoppedBy, syncWord, type BackupView } from "../src/lib/backup-words.ts";
import { syncCause } from "../src/lib/causes.ts";
import { createAppI18n } from "../src/lib/i18n/index.ts";

const view = (over: Partial<BackupView> = {}, counts: Partial<BackupView["counts"]> = {}): BackupView => ({ state: "local", running: false, lastSyncAt: null, error: null, ...over, counts: { local: 0, syncing: 0, synced: 0, offline: 0, conflict: 0, failed: 0, ...counts } });

describe("the backup place", () => {
  it("is said to have the documents only when they are there", () => {
    // Connected a second ago, or the first pass went wrong.
    expect(backupState(view())).toBe("local");
    expect(backupState(view({ state: "failed" }))).toBe("failed");
    expect(backupState(view({ state: "synced", lastSyncAt: "2026-12-24T11:00:00Z" }, { synced: 95 }))).toBe("synced");
  });

  it("knows after a start what the last pass left", () => {
    const before = { state: "local", lastSyncAt: "2026-12-23T11:00:00Z" } as const;
    expect(backupState(view(before, { synced: 95 }))).toBe("synced");
    expect(backupState(view(before, { synced: 94, local: 1 }))).toBe("local");
    // Scanned after a pass that went well.
    expect(backupState(view({ ...before, state: "synced" }, { synced: 95, local: 1 }))).toBe("local");
    expect(notThere(view(before, { local: 1, failed: 2, offline: 3, synced: 9 }))).toBe(6);
  });

  it("does not take the backup back while the next pass looks", () => {
    const done = { state: "synced", lastSyncAt: "2026-12-24T11:00:00Z" } as const;
    expect(allThere(view(done, { synced: 95 }))).toBe(true);
    expect(allThere(view({ ...done, state: "syncing", running: true }, { synced: 95 }))).toBe(true);
    // The server cannot be reached: what was sent is there all the same. Something went wrong there: nobody knows.
    expect(allThere(view({ ...done, state: "offline" }, { synced: 95 }))).toBe(true);
    expect(allThere(view({ ...done, state: "failed" }, { synced: 95 }))).toBe(false);
    expect(allThere(view(done, { synced: 94, conflict: 1 }))).toBe(false);
    // The first pass is still on its way.
    expect(allThere(view({ state: "syncing", running: true }, { local: 95 }))).toBe(false);
  });

  it("calls for a look when only the user can help, not when the phone is offline", () => {
    const last = { lastSyncAt: "2026-12-24T11:00:00Z" } as const;
    expect(needsLook(backupState(view({ ...last, state: "failed", error: "webdav: HTTP 401 PROPFIND https://nas.example.com/dav/" })))).toBe(true);
    expect(needsLook(backupState(view(last, { conflict: 1, synced: 94 })))).toBe(true);
    const offline = view({ ...last, state: "failed", error: "fetch failed: java.net.UnknownHostException: Unable to resolve host" }, { synced: 95 });
    expect(backupState(offline)).toBe("offline");
    expect(needsLook(backupState(offline))).toBe(false);
    expect(allThere(offline)).toBe(true);
    expect(needsLook(null)).toBe(false);
  });

  it("always has a reason when it stopped", () => {
    const report = (events: { type: string; detail?: string }[]) => ({ lastReport: { events } });
    const refused = { ...view({ state: "failed" }), ...report([{ type: "auth_expired", detail: "webdav: HTTP 401 PROPFIND https://nas.example.com/dav/" }]) };
    expect(syncCause(stoppedBy(refused)).key).toBe("er.sync.auth");
    expect(syncCause(stoppedBy({ ...view({ state: "offline" }), ...report([]) })).key).toBe("er.sync.offline");
    expect(syncCause(stoppedBy({ ...view({ state: "failed" }), lastReport: null })).key).toBe("er.failed");
    expect(stoppedBy({ ...view({ state: "synced" }), ...report([]) })).toBeNull();
    expect(stoppedBy({ ...view({ state: "syncing", running: true }), ...report([]) })).toBeNull();
  });

  it("says that it works while it works, and nothing without a place", () => {
    expect(backupState(view({ state: "failed", running: true }))).toBe("syncing");
    expect(backupState(view({ state: "off" }))).toBeNull();
  });

  it("calls a document that is not there yet by that, not \"saved on this device\"", () => {
    const hant = createAppI18n("zh-Hant");
    expect(hant.t(syncWord("local"))).toBe("尚未同步");
    expect(hant.t(syncWord("synced"))).toBe("已同步");
  });
});
