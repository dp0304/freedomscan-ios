/**
 * Cloud sync on device (§8.9): one SyncEngine for the storage target the user connected.
 * Runs on app foreground, after each saved capture, and from "Sync now". The device stays the
 * default storage: nothing runs unless `settings.sync` names a target.
 * Credentials live in the keychain / keystore (expo-secure-store), never in the settings file.
 */
import type { DocumentMeta, Locale, RegionCode, SyncState } from "@freedomscan/schema";
import { createProvider, defaultContentHash, isSyncError, SyncEngine, SyncError, type FetchLike, type StorageProvider, type SyncProgress, type SyncReport } from "@freedomscan/sync";
import { File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { folderProvider } from "../lib/google/drive.ts";
import type { GoogleLeft } from "../lib/google/left.ts";
import { GoogleSession } from "../lib/google/session.ts";
import { newId } from "../lib/ids.ts";
import { signOut, type ServerFetch } from "../lib/server/client.ts";
import type { SyncSettings } from "../lib/settings.ts";
import { afterPass, libraryView, summarizeStates, syncPass, type PullDeps } from "../lib/sync/bridge.ts";
import { comeBack } from "../lib/sync/come-back.ts";
import { knownAgain } from "../lib/sync/known-again.ts";
import { leavable, type Leavable } from "../lib/sync/leavable.ts";
import { SqlSyncStore } from "../lib/sync/store.ts";
import { isGoogle, isServerKind, pdfOnly, type Credentials } from "../lib/sync/targets.ts";
import { fileHash } from "./digest.ts";
import { engine } from "./engine/client.ts";
import { writeCacheFile } from "./files.ts";
import { withdrawGoogle } from "./google.ts";
import type { Library } from "./library.ts";
import { netFetch, plainFetch } from "./net.ts";
import { deviceName } from "./platform.ts";

const credKey = (targetId: string) => `freedomscan.sync.${targetId}`;

export async function saveCredentials(targetId: string, c: Credentials): Promise<void> {
  sessions.delete(targetId);
  await SecureStore.setItemAsync(credKey(targetId), JSON.stringify(c));
}
export async function loadCredentials(targetId: string): Promise<Credentials | null> {
  const raw = await SecureStore.getItemAsync(credKey(targetId));
  return raw ? (JSON.parse(raw) as Credentials) : null;
}
export async function deleteCredentials(targetId: string): Promise<void> {
  sessions.delete(targetId);
  await SecureStore.deleteItemAsync(credKey(targetId)).catch(() => undefined);
}

/** One for each Google Drive that is connected: a sync pass and the filing rules share its token. */
const sessions = new Map<string, GoogleSession>();
function googleSession(targetId: string, c: Credentials): GoogleSession {
  if (!c.clientId || !c.refreshToken) throw new Error("missing credentials");
  const known = sessions.get(targetId);
  if (known) return known;
  const session: GoogleSession = new GoogleSession(plainFetch, { clientId: c.clientId, refreshToken: c.refreshToken }, {
    onRenewed: async (refreshToken) => {
      // Disconnected, or signed in again, meanwhile: these keys are nobody's any more.
      if (sessions.get(targetId) !== session) return;
      await SecureStore.setItemAsync(credKey(targetId), JSON.stringify({ ...c, refreshToken }));
    },
  });
  sessions.set(targetId, session);
  return session;
}

/** For what the app asks a Freedomscan server besides files. */
export const serverFetch = netFetch as unknown as ServerFetch;

export function buildProvider(target: Pick<SyncSettings, "kind" | "rootPath"> & Partial<Pick<SyncSettings, "targetId" | "google">>, credentials: Credentials): StorageProvider {
  if (isGoogle(target.kind)) {
    if (!target.targetId || !target.google) throw new Error("missing credentials");
    return folderProvider(googleSession(target.targetId, credentials).fetch, target.google.folderId);
  }
  return createProvider({ kind: target.kind, rootPath: target.rootPath }, credentials, { fetch: plainFetch });
}

/** Check address, account and the right to write before they are saved: makes the library's folder there. */
export async function testConnection(provider: StorageProvider, rootPath: string): Promise<void> {
  await provider.mkdir(rootPath);
  await provider.list(rootPath);
}

/**
 * A new password for the place that is connected. The library's folder is not made here: one that is gone is for the
 * next pass to tell, and an empty one in its place would look as if everything had been deleted.
 */
export async function testAgain(provider: StorageProvider, rootPath: string): Promise<void> {
  await provider.list(rootPath).catch((e: unknown) => {
    if (!isSyncError(e, "not_found")) throw e;
  });
}

/** Two files that are larger together are not compared: the engine would need several times as much memory. */
const COMPARE_MAX = 80 * 1024 * 1024;

/** The engine reads files: bytes that are none yet lie in the cache as long as it looks at them. */
async function asFile<T>(pdf: Uint8Array, look: (uri: string) => Promise<T>): Promise<T> {
  const uri = await writeCacheFile(pdf, "sync", `${newId()}.pdf`);
  try {
    return await look(uri);
  } finally {
    const f = new File(uri);
    if (f.exists) f.delete();
  }
}

const metas = new WeakMap<Uint8Array, Promise<DocumentMeta | null>>();
/**
 * What this app once wrote into a PDF from the cloud, null for files of others. Read by the engine: such a file
 * can be large, and this thread draws the screen. Asked twice for each file (its id, then its details).
 */
function readMeta(pdf: Uint8Array): Promise<DocumentMeta | null> {
  const known = metas.get(pdf);
  if (known) return known;
  const asked = asFile(pdf, (uri) =>
    engine.call("pdf.meta", { uri }, { lane: "bg" }).catch((e: unknown) => {
      metas.delete(pdf);
      throw new SyncError("server", "The PDF engine did not answer", { cause: e });
    }),
  );
  metas.set(pdf, asked);
  return asked;
}

export interface SyncStatus {
  /** "off": no cloud target (device only). */
  state: SyncState | "off";
  running: boolean;
  /** Files done in this pass; null while there is nothing to fetch or to send. */
  progress: SyncProgress | null;
  lastSyncAt: string | null;
  lastReport: SyncReport | null;
  error: string | null;
  counts: Record<SyncState, number>;
  /** documentId → state, for list badges. */
  states: Record<string, SyncState>;
}

const OFF: SyncStatus = {
  state: "off",
  running: false,
  progress: null,
  lastSyncAt: null,
  lastReport: null,
  error: null,
  counts: { local: 0, syncing: 0, synced: 0, offline: 0, conflict: 0, failed: 0 },
  states: {},
};

interface Context {
  target: SyncSettings;
  library: Library;
  region: RegionCode;
  locale: Locale;
  onPassDone: (target: SyncSettings, report: SyncReport) => void;
  /** Documents came in while the pass goes on: lists show them now. */
  onArrived: () => void;
  /** Another file is in the document's place now: its pages are those of that file. */
  onReplaced: NonNullable<PullDeps["onReplaced"]>;
  /** The document is back and its PDF was never finished. */
  onUnfinished: (documentId: string) => void;
}

interface Ready {
  engine: SyncEngine;
  store: SqlSyncStore;
  ctx: Context;
}

const sameTarget = (a: Context | null, b: Context | null): boolean => a !== null && b !== null && a.target.targetId === b.target.targetId && a.library === b.library;

class SyncController {
  private status: SyncStatus = OFF;
  private listeners = new Set<() => void>();
  private trashListeners = new Set<(count: number) => void>();
  private ctx: Context | null = null;
  private engine: SyncEngine | null = null;
  private store: SqlSyncStore | null = null;
  private drive: Leavable | null = null;
  private starting: Promise<Ready | null> | null = null;
  private running: Promise<SyncReport | null> | null = null;
  private again = false;
  /** The place that is being disconnected: nothing is asked of it any more, and nothing written down about it. */
  private going: string | null = null;

  get = (): SyncStatus => this.status;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** Tells how many documents went into the trash here because they were deleted in the cloud. */
  onTrashed = (fn: (count: number) => void): (() => void) => {
    this.trashListeners.add(fn);
    return () => void this.trashListeners.delete(fn);
  };
  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l();
  }

  /** Called by AppProvider whenever the target or the library changes. */
  configure(ctx: Context | null): void {
    const same = sameTarget(ctx, this.ctx);
    this.ctx = ctx;
    if (same) return;
    this.leave();
    this.going = null;
    if (!ctx || !ctx.library.sql) {
      this.set({ ...OFF });
      return;
    }
    this.set({ ...OFF, state: "local", lastSyncAt: ctx.target.lastSyncAt });
    void this.refreshStates();
  }

  /** A pass that is under way brings nothing more to the place it was for. */
  private leave(): void {
    this.drive?.leave();
    this.drive = null;
    this.engine = null;
    this.store = null;
    this.starting = null;
  }

  /** Signed in again to the same account: its new session is read before the next pass. */
  renew(): void {
    this.leave();
    this.set({ error: null, lastReport: null, state: "local" });
    void this.syncNow();
  }

  get active(): boolean {
    return Boolean(this.ctx?.library.sql);
  }

  /** One engine for a target: two callers at once get the same. */
  private ensureEngine(): Promise<Ready | null> {
    const ctx = this.ctx;
    if (!ctx || !ctx.library.sql || ctx.target.targetId === this.going) return Promise.resolve(null);
    if (this.engine && this.store) return Promise.resolve({ engine: this.engine, store: this.store, ctx });
    if (this.starting) return this.starting;
    const starting = this.start(ctx).finally(() => {
      if (this.starting === starting) this.starting = null;
    });
    return (this.starting = starting);
  }

  private async start(ctx: Context): Promise<Ready | null> {
    const credentials = await loadCredentials(ctx.target.targetId);
    if (!credentials) throw new Error("missing credentials");
    const { library } = ctx;
    const store = await new SqlSyncStore(library.sql as NonNullable<Library["sql"]>, library.files, ctx.target.targetId, libraryView(library.rawRepo, library.files)).init();
    const drive = leavable(buildProvider(ctx.target, credentials));
    const { files } = library;
    const syncer = new SyncEngine({
      provider: isServerKind(ctx.target.kind)
        ? knownAgain(drive.provider, {
            store,
            repo: library.rawRepo,
            readMeta,
            samePages: async (path, pdf) => (await files.size(path)) + pdf.length <= COMPARE_MAX && asFile(pdf, (as) => engine.call("pdf.same", { uri: files.uri(path), as }, { lane: "bg" })),
          })
        : drive.provider,
      local: store,
      root: ctx.target.rootPath,
      deviceName,
      locale: ctx.locale,
      readDocumentId: async (pdf) => (await readMeta(pdf))?.id ?? null,
      // The bridge hashes local changes with the same function, so both sides agree.
      hash: defaultContentHash,
      importFilter: pdfOnly,
    });
    // Disconnected, or another place, while the key was looked up.
    if (!sameTarget(ctx, this.ctx)) return null;
    this.drive = drive;
    this.engine = syncer;
    this.store = store;
    return { engine: syncer, store, ctx };
  }

  private pullDeps(store: SqlSyncStore, ctx: Context): PullDeps {
    return {
      store,
      repo: ctx.library.rawRepo,
      files: ctx.library.files,
      dirty: ctx.library.dirty,
      hash: defaultContentHash,
      hashFile: (path) => fileHash(ctx.library.files.uri(path)),
      readMeta,
      samePages: async (path, other) => {
        const { files } = ctx.library;
        if ((await files.size(path)) + (await files.size(other)) > COMPARE_MAX) return false;
        return engine.call("pdf.same", { uri: files.uri(path), as: files.uri(other) }, { lane: "bg" });
      },
      region: ctx.region,
      deviceName,
      onReplaced: ctx.onReplaced,
      onUnfinished: ctx.onUnfinished,
    };
  }

  /** Serialized: a request during a pass runs once more right after it. */
  syncNow(): Promise<SyncReport | null> {
    if (!this.active) return Promise.resolve(null);
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.pass().finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        void this.syncNow();
      }
    });
    return this.running;
  }

  private async pass(): Promise<SyncReport | null> {
    this.set({ running: true, state: "syncing", error: null });
    try {
      const ready = await this.ensureEngine();
      if (!ready) return null;
      const { engine, store, ctx } = ready;
      const deps = this.pullDeps(store, ctx);
      const report = await syncPass(deps, engine, {
        adoptAll: !ctx.target.adopted,
        onProgress: (progress) => this.set({ progress }),
        onSent: (id) => this.set({ states: { ...this.status.states, [id]: "synced" } }),
        onArrived: ctx.onArrived,
        onTrashed: (ids) => this.trashListeners.forEach((fn) => fn(ids.length)),
      });
      if (store.owed.size > 0) this.again = true;
      ctx.target = afterPass(ctx.target, report, new Date());
      this.set({ lastReport: report, lastSyncAt: ctx.target.lastSyncAt, state: report.state, error: report.errors[0] ?? null });
      ctx.onPassDone(ctx.target, report);
      await this.refreshStates();
      return report;
    } catch (e) {
      this.set({ state: "failed", error: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      this.set({ running: false, progress: null });
    }
  }

  async refreshStates(): Promise<void> {
    const ready = await this.ensureEngine().catch(() => null);
    if (!ready) return;
    const records = await ready.store.all();
    const states: Record<string, SyncState> = {};
    for (const r of records) if (!r.trashedAt) states[r.documentId] = r.syncState;
    this.set({ counts: summarizeStates(records), states });
  }

  /** The documents of this phone that are these over there. */
  async localIds(remoteIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const ready = remoteIds.length > 0 ? await this.ensureEngine().catch(() => null) : null;
    return ready ? ready.store.localIds(remoteIds) : new Map();
  }

  /** What is noted about this place, for whoever else works with it; null once the library isn't synced with it any more. */
  async records(targetId: string): Promise<SqlSyncStore | null> {
    const ready = await this.ensureEngine().catch(() => null);
    return ready?.store.target === targetId ? ready.store : null;
  }

  /** Conflict screen: the user kept both, or removed one copy (§8.9.3, §14.3). */
  async resolveConflict(documentId: string): Promise<void> {
    const ready = await this.ensureEngine();
    if (!ready) return;
    await ready.engine.resolveConflict(documentId);
    await this.refreshStates();
  }

  /** The two documents of a conflict (§8.9.3): the original and the copy saved from the drive. */
  async conflictPair(documentId: string): Promise<{ original: string; copy: string } | null> {
    const ready = await this.ensureEngine().catch(() => null);
    if (!ready) return null;
    const recs = await ready.store.all();
    const self = recs.find((r) => r.documentId === documentId);
    if (self?.conflictOf) return { original: self.conflictOf, copy: self.documentId };
    const copy = recs.find((r) => r.conflictOf === documentId && !r.trashedAt);
    return copy ? { original: documentId, copy: copy.documentId } : null;
  }

  /**
   * Disconnect: this device is signed out, files stay here and there. Also in basic mode, when nothing is configured here
   * (the server isn't told then). Google isn't told at all: withdrawing access would sign out the other devices, too
   * (`withdrawAccess`). `again`: a Google Drive can be taken up again where it was left.
   */
  async disconnect(target: SyncSettings, lib: Library | null, { again = true }: { again?: boolean } = {}): Promise<void> {
    this.going = target.targetId;
    this.leave();
    this.again = false;
    // What the pass still writes down would stay behind.
    await this.running?.catch(() => null);
    if (lib?.sql) {
      const store = await storeOf(lib, target.targetId).init();
      await (again && isGoogle(target.kind) ? store.rest() : store.clear());
    }
    const c = isServerKind(target.kind) ? await loadCredentials(target.targetId).catch(() => null) : null;
    if (c?.baseUrl && c.accessToken) void signOut(serverFetch, { baseUrl: c.baseUrl, accessToken: c.accessToken });
    await deleteCredentials(target.targetId);
    this.configure(null);
  }
}

const storeOf = (lib: Library, targetId: string) => new SqlSyncStore(lib.sql as NonNullable<Library["sql"]>, lib.files, targetId, libraryView(lib.rawRepo, lib.files));

/** Before a Google Drive that was left is connected again as `targetId`. */
export async function resumeGoogle(lib: Library | null, left: GoogleLeft, targetId: string, fetch: FetchLike): Promise<void> {
  if (lib?.sql) await comeBack(await storeOf(lib, left.targetId).init(), storeOf(lib, targetId), folderProvider(fetch, left.folderId), lib.rawRepo);
}
export async function forgetPlace(lib: Library | null, targetId: string): Promise<void> {
  if (lib?.sql) await storeOf(lib, targetId).init().then((s) => s.clear());
}

/** Withdraws what the app may do in this Google account, on all devices. False: Google did not confirm it, and nothing was changed here. */
export async function withdrawAccess(target: SyncSettings): Promise<boolean> {
  return withdrawGoogle({ refreshToken: (await loadCredentials(target.targetId).catch(() => null))?.refreshToken });
}

export const syncController = new SyncController();
