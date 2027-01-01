/**
 * Connected again to the folder that was left: what had been the same on both sides then is still known, so a document
 * that was renamed or changed on one side since is no conflict.
 *
 * But while nobody was syncing, a file that isn't there is no order to delete the other one: somebody made room on the
 * phone and trusted the copy in the cloud, or the other way round. Whatever is missing on one side is forgotten here,
 * and the first pass then brings it from the side that has it.
 */
import { SYSTEM_DIR } from "@freedomscan/schema";
import type { StorageProvider } from "@freedomscan/sync";
import type { LibraryRepository } from "../library/types.ts";
import type { SqlSyncStore } from "./store.ts";

export async function comeBack(from: SqlSyncStore, to: SqlSyncStore, drive: Pick<StorageProvider, "changes">, repo: Pick<LibraryRepository, "listPlaces">): Promise<void> {
  const there = new Set<string>();
  for (let cursor: string | null = null, more = true; more; ) {
    const set = await drive.changes(cursor);
    for (const c of set.changes) {
      // In the app's own folder lie its trash and the earlier versions.
      if (c.type === "upsert" && c.entry.kind === "file" && !c.entry.path.startsWith(`/${SYSTEM_DIR}/`)) there.add(c.entry.id);
      else if (c.type === "delete" && c.id) there.delete(c.id);
    }
    [cursor, more] = [set.cursor, set.hasMore];
  }
  const here = new Set((await repo.listPlaces()).filter((p) => !p.trashed).map((p) => p.id));
  for (const rec of await from.all()) {
    if (here.has(rec.documentId) && !rec.trashedAt && (rec.remoteId === undefined || there.has(rec.remoteId))) await to.put(rec);
  }
}
