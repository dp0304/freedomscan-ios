/**
 * "Copy in a phone folder": every PDF of the library is also kept in a folder the user has chosen, in
 * the same subfolders. It follows new documents, edits, names, moves and deletions a few seconds
 * later, looks through the folder at every start and repairs what is missing.
 *
 *   await mirror.choose();            // folder picker, then it runs by itself; false: went back
 *   const m = useMirror();            // { state, folder, done, total, left, … }
 *   mirror.turnOff();                 // the copies stay where they are
 *
 * Sensitive documents stay out unless the user says so: other apps can read that folder.
 */
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { checkMirror, emptyMirror, folderOf, foldersTo, parseMirror, planMirror, spareFolders, toMirror, type Listed, type MirrorDoc, type MirrorState } from "../lib/library/mirror.ts";
import { libraryChanges } from "../lib/library/changes.ts";
import { pdfPathOf } from "../lib/library/documents.ts";
import { systemPaths } from "../lib/library/files.ts";
import type { MirrorSettings, SaveFolder } from "../lib/settings.ts";
import type { AppContextValue } from "../state/app.tsx";
import { chooseFolder } from "./deliver.ts";
import { organizer } from "./organize.ts";
import { canCopyToTree, copyToTree, leaveTree, listTree, moveInTree, pruneTree, removeFromTree, ShareError, treeName } from "./fs-share.ts";

type App = Pick<AppContextValue, "library" | "settings" | "update">;

export interface MirrorStatus {
  /** `gone`: the folder was deleted, its card or stick is out or the permission was taken away. */
  state: "off" | "idle" | "working" | "gone" | "space" | "failed";
  folder: SaveFolder | null;
  /** PDFs that are in the folder, of `total`. */
  done: number;
  total: number;
  /** Sensitive documents that are not copied. */
  left: number;
  /** When everything was in place the last time. */
  at: string | null;
}

export const canMirror = canCopyToTree;

const FILE = `${systemPaths.dir}/mirror.json`;
const SOON_MS = 2500;
/** When a new document that was not read in time gets its turn. */
const LATER_MS = 60_000;
const OFF: MirrorStatus = { state: "off", folder: null, done: 0, total: 0, left: 0, at: null };

let app: App | null = null;
let status: MirrorStatus = OFF;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let again = false;
/** New documents that are still being read were left out of the last pass. */
let waiting = 0;
/** The folder was looked through in this run of the app. */
let checked = "";
/** Told once per run that the folder is gone. */
let onGone: (() => void) | null = null;

function set(next: Partial<MirrorStatus>): void {
  status = { ...status, ...next };
  for (const fn of listeners) fn();
}

const chosen = (): MirrorSettings | null => (canMirror ? (app?.settings.mirror ?? null) : null);

function soon(ms = SOON_MS): void {
  if (!chosen()) return;
  if (running) {
    again = true;
    return;
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void run(), ms);
}

async function run(): Promise<void> {
  timer = null;
  const to = chosen();
  const library = app?.library;
  if (running || !to || !library) return;
  running = true;
  again = false;
  try {
    await pass(to, library);
  } catch (e) {
    const code = e instanceof ShareError ? e.code : "failed";
    const lost = code === "gone" || code === "denied";
    if (lost && status.state !== "gone") onGone?.();
    if (chosen()?.uri === to.uri) set({ state: lost ? "gone" : code === "space" ? "space" : "failed" });
  } finally {
    running = false;
    if (again) soon();
    else if (waiting > 0) soon(LATER_MS);
  }
}

async function pass(to: MirrorSettings, library: NonNullable<App["library"]>): Promise<void> {
  if ((await treeName(to.uri)) === null) throw new ShareError("the folder is gone", "gone");
  const all = await library.repo.listDocuments();
  const { mine, left, ...rest } = toMirror(all, { sensitive: to.sensitive, unread: organizer.pending, now: Date.now() });
  waiting = rest.waiting;
  const want = new Map<string, MirrorDoc>(mine.map((d) => [d.id, { id: d.id, path: pdfPathOf(d), rev: d.fileStatus === "ready" ? `${d.versionNumber}:${d.sizeBytes}` : null, bytes: d.sizeBytes }]));
  let state: MirrorState = parseMirror(await library.files.readText(FILE).catch(() => ""), to.uri);

  const listed = new Map<string, Listed[] | null>();
  const look = async (folder: string) => {
    if (!listed.has(folder)) listed.set(folder, await listTree(to.uri, folder));
    return listed.get(folder)!;
  };
  if (checked !== to.uri) {
    for (const folder of new Set(Object.values(state.files).map((f) => folderOf(f.path)))) await look(folder);
    state = checkMirror(state, listed);
    checked = to.uri;
  }

  const plan = planMirror([...want.values()], state);
  const steps = plan.remove.length + plan.move.length + plan.copy.length;
  const count = () => Object.keys(state.files).length;
  set({ folder: to, state: steps > 0 ? "working" : "idle", done: count(), total: want.size, left });

  let stored = Date.now();
  const store = async (force: boolean) => {
    if (!force && Date.now() - stored < 1500) return;
    stored = Date.now();
    await library.files.write(FILE, JSON.stringify(state));
    set({ done: count() });
  };
  /** Turned off or pointed elsewhere meanwhile. */
  const over = () => chosen()?.uri !== to.uri || chosen()?.sensitive !== to.sensitive;
  let failed = false;

  if (steps > 0) {
    try {
      for (const s of plan.remove) {
        if (over()) return;
        await removeFromTree(to.uri, s.path);
        delete state.files[s.id];
        await store(false);
      }
      for (const s of plan.move) {
        if (over()) return;
        const f = state.files[s.id]!;
        const path = await moveInTree(to.uri, s.from, s.to);
        if (path) state.files[s.id] = { ...f, want: s.to, path };
        else {
          // Not every folder's app can move files.
          await removeFromTree(to.uri, s.from);
          delete state.files[s.id];
          if (want.get(s.id)!.rev !== null && !plan.copy.some((c) => c.id === s.id)) plan.copy.push({ id: s.id, path: s.to, over: null });
        }
        note(state, s.to);
        await store(false);
      }
      for (const s of plan.copy) {
        if (over()) return;
        const d = want.get(s.id)!;
        // Our copy from before the app was installed again: known by its name and size.
        const old = s.over === null ? (await look(folderOf(s.path)))?.find((x) => !x.folder && x.name === s.path.slice(folderOf(s.path).length).replace(/^\//, "")) : undefined;
        try {
          const path = old && old.size === d.bytes ? s.path : await copyToTree(library.files.uri(s.path), to.uri, state.files[s.id]?.path ?? s.path, "application/pdf", { replace: s.over !== null && state.files[s.id] !== undefined });
          state.files[s.id] = { want: d.path, path, rev: d.rev!, bytes: d.bytes };
          note(state, path);
        } catch (e) {
          // Moved or changed a moment ago: the next pass has it.
          if (!(e instanceof ShareError) || e.code !== "failed") throw e;
          failed = true;
        }
        await store(false);
      }
      for (const folder of spareFolders(state)) {
        if (over()) return;
        if (await pruneTree(to.uri, folder)) state.folders = state.folders.filter((f) => f !== folder);
      }
    } finally {
      await store(true);
    }
  }
  if (!over()) set({ state: failed ? "failed" : "idle", done: count(), ...(failed ? {} : { at: new Date().toISOString() }) });
}

/** Exports may go to the same folder: then the permission stays. */
function release(uri: string): void {
  if (app?.settings.saveFolder?.uri !== uri) leaveTree(uri);
}

function note(state: MirrorState, path: string): void {
  for (const f of foldersTo(path)) if (!state.folders.includes(f)) state.folders.push(f);
}

export const mirror = {
  /**
   * Bound by the root layout whenever the library or the settings change. `gone` is called once when
   * the folder can't be reached any more.
   */
  bind(next: App, gone: () => void): void {
    const before = chosen();
    app = next;
    onGone = gone;
    const now = chosen();
    if (!now) {
      if (status.state !== "off") {
        status = OFF;
        set({});
      }
      return;
    }
    if (status.state === "off" || before?.uri !== now.uri) set({ ...OFF, folder: now, state: "idle" });
    soon(before ? SOON_MS : 1200);
  },
  /** Follows the documents; returns the function that stops it. */
  watch(): () => void {
    const stop = libraryChanges.subscribe(() => soon());
    // The card may be back, or room was made.
    const sub = AppState.addEventListener("change", (s) => (s === "active" && status.state !== "idle" ? soon(500) : undefined));
    return () => {
      stop();
      sub.remove();
    };
  },
  /** Asks for the folder and starts. False: the user went back. */
  async choose(): Promise<boolean> {
    const folder = await chooseFolder();
    if (!folder || !app) return false;
    const old = chosen();
    if (old && old.uri !== folder.uri) release(old.uri);
    checked = "";
    app.update((s) => ({ ...s, mirror: { ...folder, sensitive: old?.sensitive ?? false } }));
    return true;
  },
  setSensitive(sensitive: boolean): void {
    app?.update((s) => (s.mirror ? { ...s, mirror: { ...s.mirror, sensitive } } : s));
  },
  /** Looks through the whole folder again, now. */
  runNow(): void {
    checked = "";
    set({ state: "working" });
    soon(0);
  },
  /** The copies stay where they are. */
  turnOff(): void {
    const old = chosen();
    if (!old) return;
    app?.update((s) => ({ ...s, mirror: null }));
    release(old.uri);
    void app?.library?.files.write(FILE, JSON.stringify(emptyMirror(""))).catch(() => undefined);
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: (): MirrorStatus => status,
};

export const useMirror = (): MirrorStatus => useSyncExternalStore(mirror.subscribe, mirror.get);
