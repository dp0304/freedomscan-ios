/** Opens the on-device library: files under Documents/<root>, SQLite index (expo-sqlite). */
import type { Locale } from "@freedomscan/schema";
import { Directory, File } from "expo-file-system";
import { defaultDatabaseDirectory, openDatabaseAsync } from "expo-sqlite";
import { initLibraryLayout, type FileStore } from "../lib/library/files.ts";
import { isMarkedDamaged, markDamaged, needsRebuild } from "../lib/library/rebuild.ts";
import { SqliteLibraryRepository, type SqlDb } from "../lib/library/sqlite.ts";
import type { LibraryRepository } from "../lib/library/types.ts";
import { sqlDirtyQueue, trackLibraryChanges, type DirtyQueue } from "../lib/sync/bridge.ts";
import { ExpoFileStore } from "./files.ts";

export interface Library {
  /** Tracks document writes for sync (`sync_dirty`); use this one everywhere in the app. */
  repo: LibraryRepository;
  /** Untracked repository, for the sync bridge's own writes. */
  rawRepo: LibraryRepository;
  files: FileStore;
  rootName: string;
  sql: SqlDb;
  dirty: DirtyQueue;
  /** The index knows nothing of what lies on the disk: it has to be made anew before anybody works with it. */
  blank: boolean;
}

const NAME = "freedomscan-library.db";

/** SQLITE_CORRUPT and SQLITE_NOTADB: the file itself is broken, and neither waiting nor more room helps. */
const isDamaged = (e: unknown): boolean => /malformed|not a database/i.test(e instanceof Error ? e.message : String(e));

/**
 * Throws when the index can't be opened (the storage is full, the file is in use). Never goes on without it: the
 * library would look empty, and what is scanned meanwhile would be gone at the next start. A damaged index is
 * replaced by a new one (`blank`).
 */
export async function openLibrary(rootName: string, locale: Locale): Promise<Library> {
  const files = new ExpoFileStore(rootName);
  await initLibraryLayout(files, locale);
  if (await isMarkedDamaged(files)) setAside();
  const index = await openIndex(files).catch(async (e: unknown) => {
    if (!isDamaged(e)) throw e;
    // Written down first: without its log the old file might look sound.
    await markDamaged(files);
    setAside();
    return openIndex(files);
  });
  return { ...index, files, rootName };
}

async function openIndex(files: FileStore): Promise<Omit<Library, "files" | "rootName">> {
  const db = await openDatabaseAsync(NAME);
  // Damage may only show in the rows of one document, long after the start: the next start puts it right.
  const watch = <T,>(work: Promise<T>): Promise<T> =>
    work.catch((e: unknown) => {
      if (isDamaged(e)) void markDamaged(files).catch(() => undefined);
      throw e;
    });
  try {
    const sql: SqlDb = {
      execAsync: (s) => watch(db.execAsync(s)),
      runAsync: (s, p) => watch(db.runAsync(s, p)),
      getAllAsync: <T,>(s: string, p: (string | number | null)[]) => watch(db.getAllAsync<T>(s, p)),
      getFirstAsync: <T,>(s: string, p: (string | number | null)[]) => watch(db.getFirstAsync<T>(s, p)),
    };
    const rawRepo = new SqliteLibraryRepository(sql);
    await rawRepo.init();
    const dirty = await sqlDirtyQueue(sql);
    return { repo: trackLibraryChanges(rawRepo, dirty), rawRepo, sql, dirty, blank: await needsRebuild(rawRepo, files) };
  } catch (e) {
    await db.closeAsync().catch(() => undefined);
    throw e;
  }
}

/** The broken file stays beside the new one, under another name. Its log goes first: it must not be played into the new file. */
function setAside(): void {
  const dir = new Directory(`file://${defaultDatabaseDirectory as string}`);
  for (const end of ["-shm", "-wal", ""]) {
    const file = new File(dir, NAME + end);
    if (file.exists) file.moveSync(new File(dir, `damaged-${NAME}${end}`), { overwrite: true });
  }
}
