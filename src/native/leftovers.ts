/**
 * Pictures that exist for one task only: what the camera took, what the pickers copied, what the engine drew.
 * They show IDs and contracts, so they don't wait until the system needs the space:
 *  - soon after the start, everything an earlier run left behind goes;
 *  - a minute after a scan was saved or thrown away, its files go.
 * Nothing in these folders outlives a run on purpose: the library has its own copies, and a scan that
 * is not finished yet moves its pictures out of here (`unfinished.ts`).
 */
import { Image } from "expo-image";
import { Directory, File, Paths } from "expo-file-system";
import { sessionStore } from "../lib/session.ts";
import { picturesOf } from "../lib/unfinished.ts";
import { sweepAppFiles } from "./app-files.ts";
import { unfinished } from "./unfinished.ts";

const STARTED = Date.now();
/** Folders in the cache that only hold work in progress. */
const WORK = ["engine", "scan-camera", "Camera", "ImageManipulator", "ImagePicker", "DocumentPicker", "received"] as const;
/** Exports, and letters and papers the system printed into a PDF: another app may still be reading what it was given. */
const SHARED = ["freedomscan", "Print"] as const;
const HOUR = 3600_000;

/** Pictures of the scan that is running and of those that wait. */
const wanted = () => new Set([sessionStore.get(), ...unfinished.list()].flatMap(picturesOf));

function sweep(dir: Directory, before: number, kept: ReadonlySet<string>): void {
  if (!dir.exists) return;
  for (const f of dir.list()) {
    try {
      if (f instanceof Directory) sweep(f, before, kept);
      else if ((f.modificationTime ?? STARTED) < before && !kept.has(f.uri)) f.delete();
    } catch {
      // in use, or gone already
    }
  }
}

/** What earlier runs and versions left behind. One folder at a time, so that the first screens stay smooth. */
export function sweepOldRuns(appFiles: readonly number[]): void {
  const folder = (name: string, before: number) => () => sweep(new Directory(Paths.cache, name), before, wanted());
  const steps = [...WORK.map((d) => folder(d, STARTED - 5000)), ...SHARED.map((d) => folder(d, STARTED - HOUR)), () => sweepAppFiles(appFiles), () => void Image.clearDiskCache().catch(() => false)];
  const next = () => {
    try {
      steps.shift()?.();
    } catch {
      // the system cleans the cache in the end
    }
    if (steps.length > 0) setTimeout(next, 120);
  };
  next();
}

/** Removes the files of each scan once it is over. Returns the unsubscribe function. */
export function watchScans(delay = 60_000): () => void {
  let id: string | null = null;
  let seen = new Set<string>();
  const roots = WORK.map((d) => new Directory(Paths.cache, d).uri);
  const look = () => {
    const s = sessionStore.get();
    if (s?.id !== (id ?? undefined)) {
      const gone = seen;
      seen = new Set();
      id = s?.id ?? null;
      if (gone.size > 0)
        setTimeout(() => {
          const kept = wanted();
          for (const uri of gone) {
            // Only our own scratch files: a picture that was opened from another folder is the user's.
            if (kept.has(uri) || !roots.some((r) => uri.startsWith(r))) continue;
            try {
              const f = new File(uri);
              if (f.exists) f.delete();
            } catch {
              // the next start gets it
            }
          }
        }, delay);
    }
    for (const uri of picturesOf(s)) seen.add(uri);
  };
  look();
  return sessionStore.subscribe(look);
}
