/** The scans that wait to be finished (`lib/unfinished.ts`), in the app's own folder. */
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { sessionStore, type CaptureSession } from "../lib/session.ts";
import { shelfName, UnfinishedScans, type ScanShelf } from "../lib/unfinished.ts";
import { placed, placeless } from "./places.ts";
import { dropSmall, readSmall, writeSmall } from "./small-files.ts";

const root = () => new Directory(Paths.document, "scans");
const note = (id: string) => new File(root(), `${id}.json`);
const folder = (id: string) => new Directory(root(), id);

/** Where earlier versions put a picture: under its own name. */
function moved(dir: Directory, uri: string): string | null {
  const f = new File(dir, uri.split("/").pop() ?? "");
  return f.exists ? f.uri : null;
}

const shelf: ScanShelf = {
  read() {
    const out: CaptureSession[] = [];
    try {
      const dir = root();
      if (!dir.exists) return out;
      // (When a new note was about to replace it, the old one has its name with ".old".)
      const ids = new Set(dir.list().flatMap((f) => (f instanceof Directory ? [] : (/^(.+)\.json(\.old)?$/.exec(f.name)?.[1] ?? []))));
      const known = new Set<string>();
      for (const id of ids) {
        // Until it was read nobody knows that there is nothing to keep.
        known.add(id);
        let text: string;
        try {
          text = readSmall(note(id)) ?? "";
        } catch {
          continue; // at the next start
        }
        try {
          const { session } = JSON.parse(placed(text)) as { session: CaptureSession };
          if (session.id !== id || !Array.isArray(session.pages)) throw new Error("not a scan");
          out.push(session);
        } catch {
          dropSmall(note(id));
          known.delete(id);
        }
      }
      // Pictures of a scan that was over, or half a note, when the app ended before they could go.
      for (const f of dir.list()) if (f instanceof Directory ? !known.has(f.name) : f.name.endsWith(".part")) f.delete();
    } catch {
      // A folder that can't be read has nothing to offer.
    }
    return out;
  },
  write(session) {
    try {
      writeSmall(note(session.id), placeless(JSON.stringify({ v: 1, session: { ...session, copySheet: null } })));
    } catch {
      // A full phone: the scan is still there as long as the app runs.
    }
  },
  drop(id) {
    dropSmall(note(id));
  },
  clear(id) {
    try {
      const d = folder(id);
      if (d.exists) d.delete();
    } catch {
      // the next start gets it
    }
  },
  keep(id, uri) {
    try {
      const dir = folder(id);
      const from = new File(uri);
      const home = Paths.cache.uri;
      if (!uri.startsWith(home)) return from.exists ? uri : null;
      const at = new File(dir, shelfName(uri.slice(home.length)));
      // The app ended after the picture was moved and before that was written down; or two pages share a photo.
      if (!from.exists) return at.exists ? at.uri : moved(dir, uri);
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      // (Moving makes `from` point to the new place.)
      from.moveSync(at, { overwrite: true });
      return from.uri;
    } catch {
      return uri;
    }
  },
};

export const unfinished = new UnfinishedScans(sessionStore, shelf);

AppState.addEventListener("change", (state) => {
  if (state !== "active") unfinished.flush();
});

export const useUnfinished = (): readonly CaptureSession[] => useSyncExternalStore(unfinished.subscribe, unfinished.list);
