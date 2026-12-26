/**
 * Scans that were begun and neither saved nor thrown away. The running session is written down as it
 * changes, so its pages outlive the app: Android may end it whenever it is in the background, and
 * builds its screens anew after a change of font size or language. A scan that is put aside, or that
 * another one was started over, waits here until it is taken up again.
 *
 * `SessionStore.clear()` means that a scan is over; `start()` over a scan with pages puts that one aside.
 */
import type { CaptureSession, FullRender, SessionPage, SessionStore } from "./session.ts";

/** Where they are kept. Pictures are `file://` addresses. */
export interface ScanShelf {
  /** What earlier runs of the app left, in any order. */
  read(): CaptureSession[];
  write(s: CaptureSession): void;
  /** Takes the note away at once, so that nothing comes back that is over; the pictures wait for `clear`. */
  drop(id: string): void;
  clear(id: string): void;
  /** Moves a picture out of the cache, which the system may empty. Returns where it is now; null: it is gone. */
  keep(id: string, uri: string): string | null;
}

/** As long as a deletion can be undone, and somebody may still be reading the files. */
const GONE_AFTER = 60_000;
const WRITE_AFTER = 500;

/** Every picture a scan holds. */
export const picturesOf = (s: Pick<CaptureSession, "pages"> | null): string[] =>
  (s?.pages ?? []).flatMap((p) => [p.fullUri, p.sourceUri, p.outputUri, p.thumbUri, p.blankUri, p.blankThumbUri, p.full?.uri, p.full?.blank?.uri].filter((u): u is string => Boolean(u)));

/** What a picture is called on the shelf: by the address it had, so that one whose move was not written down is recognised. */
export function shelfName(address: string): string {
  let [a, b] = [0x811c9dc5, 0x5bd1e995];
  for (let i = 0; i < address.length; i++) {
    a = Math.imul(a ^ address.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ (address.charCodeAt(i) + (a >>> 15)), 0x85ebca6b);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}${/\.[a-z0-9]{2,5}$/i.exec(address)?.[0] ?? ""}`;
}

/** Only what the library is meant to get; the tools' own screens hold what they need. */
const counts = (s: CaptureSession | null): s is CaptureSession => s !== null && s.purpose === "library" && s.pages.length > 0;

export class UnfinishedScans {
  private readonly store: SessionStore;
  private readonly shelf: ScanShelf;
  private readonly listeners = new Set<() => void>();
  private readonly going = new Map<string, ReturnType<typeof setTimeout>>();
  /** Scans that are being saved. */
  private readonly held = new Set<string>();
  /** Those of them that are in the library already. */
  private readonly inLibrary = new Set<string>();
  private stop: (() => void) | null = null;
  /** The session of the store while it has pages. */
  private running: CaptureSession | null = null;
  /** Put aside, the latest first. */
  private waiting: CaptureSession[] = [];
  private view: readonly CaptureSession[] = [];
  private writing: ReturnType<typeof setTimeout> | null = null;

  constructor(store: SessionStore, shelf: ScanShelf) {
    this.store = store;
    this.shelf = shelf;
  }

  /** Brings back what an earlier run left, and follows the running scan from now on. */
  open(): void {
    if (this.stop) return;
    for (const left of this.shelf.read()) {
      const s = this.settled(left);
      if (s) this.waiting.push(s);
      if (s) this.shelf.write(s);
      else this.over(left.id);
    }
    this.waiting.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    this.stop = this.store.subscribe(() => this.look());
    this.look();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** The running scan first, then those that wait. */
  list = (): readonly CaptureSession[] => this.view;

  /** Puts the running scan aside: it leaves the capture screens and waits. */
  putAside(): void {
    const s = this.running;
    if (!s) return;
    this.running = null;
    this.shelve(s);
    this.store.clear();
    this.tell();
  }

  /** Goes on with a scan. Returns the pages that have to be drawn again. `change`: what no longer holds (see `addTo`). */
  takeUp(id: string, change: Partial<Pick<CaptureSession, "addTo">> = {}): string[] {
    if (this.running?.id !== id) {
      const s = this.waiting.find((x) => x.id === id);
      if (!s) return [];
      this.waiting = this.waiting.filter((x) => x !== s);
      // (`look` puts the scan aside that is open now.)
      this.store.restore({ ...s, ...change });
    }
    return (this.store.get()?.pages ?? []).filter((p) => p.status !== "ready").map((p) => p.id);
  }

  /** Throws a scan away; the function it returns brings it back as long as a message about it stands. */
  throwAway(id: string): () => void {
    if (this.running?.id === id) this.putAside();
    const s = this.waiting.find((x) => x.id === id);
    if (!s) return () => undefined;
    this.waiting = this.waiting.filter((x) => x !== s);
    this.over(id);
    this.tell();
    return () => {
      const timer = this.going.get(id);
      if (timer === undefined) return;
      clearTimeout(timer);
      this.going.delete(id);
      this.shelve(s);
      this.tell();
    };
  }

  /**
   * Around the saving of a scan: its pictures stay where they are meanwhile, also when another one is begun (a shortcut leads into
   * the camera while a long one is being saved). `save` says with `written` that all of it is in the library: then this scan is
   * over, and only this one. If it never says so, the scan stays as it is, or waits.
   */
  async whileSaved<T>(id: string, save: () => Promise<T>): Promise<T> {
    this.held.add(id);
    try {
      return await save();
    } finally {
      this.held.delete(id);
      const left = this.waiting.find((x) => x.id === id);
      if (this.inLibrary.delete(id)) {
        if (left) {
          this.waiting = this.waiting.filter((x) => x !== left);
          this.over(id);
        } else if (this.store.get()?.id === id) this.store.clear();
      } else if (left) this.shelve(left);
      this.tell();
    }
  }

  /** From here on the scan is not offered again when the app ends. Its pictures are still needed (for the album) until the saving is done. */
  written(id: string): void {
    this.inLibrary.add(id);
    this.shelf.drop(id);
  }

  /** Writes what is still waiting to be written: the app goes to the background. */
  flush(): void {
    if (this.writing === null) return;
    clearTimeout(this.writing);
    this.writing = null;
    if (this.running && !this.inLibrary.has(this.running.id)) this.shelf.write(this.running);
  }

  private look(): void {
    const s = this.store.get();
    const was = this.running;
    if (was && s?.id !== was.id) {
      if (s) this.shelve(was);
      else this.over(was.id);
    } else if (was && !counts(s)) this.shelf.drop(was.id);
    this.running = counts(s) ? s : null;
    if (this.running && this.running !== was) this.writing ??= setTimeout(() => this.flush(), WRITE_AFTER);
    this.tell();
  }

  private shelve(s: CaptureSession): void {
    const kept = this.held.has(s.id) ? s : this.settled(s);
    if (!kept) return this.over(s.id);
    this.waiting = [kept, ...this.waiting.filter((x) => x.id !== s.id)];
    if (!this.inLibrary.has(s.id)) this.shelf.write(kept);
  }

  private over(id: string): void {
    this.shelf.drop(id);
    clearTimeout(this.going.get(id));
    this.going.set(
      id,
      setTimeout(() => {
        this.going.delete(id);
        this.shelf.clear(id);
      }, GONE_AFTER),
    );
  }

  /** The scan with its pictures in a safe place. A page whose photo is gone is left out; null: none is left. */
  private settled(s: CaptureSession): CaptureSession | null {
    const keep = (uri: string | null | undefined): string | null => (uri ? this.shelf.keep(s.id, uri) : null);
    const pages = s.pages.flatMap((p): SessionPage[] => {
      const sourceUri = keep(p.sourceUri);
      if (!sourceUri) return [];
      const outputUri = keep(p.outputUri);
      return [
        {
          ...p,
          sourceUri,
          fullUri: keep(p.fullUri),
          outputUri,
          thumbUri: keep(p.thumbUri),
          blankUri: keep(p.blankUri),
          blankThumbUri: keep(p.blankThumbUri),
          full: this.settledFull(p.full, keep),
          // What was being drawn, or could not be, is tried again once it is taken up.
          status: p.status === "ready" && outputUri ? "ready" : "processing",
        },
      ];
    });
    return pages.length > 0 ? { ...s, pages, copySheet: null } : null;
  }

  private settledFull(full: FullRender | null, keep: (uri: string) => string | null): FullRender | null {
    if (!full) return null;
    const uri = keep(full.uri);
    if (!uri) return null;
    if (!full.blank) return { ...full, uri };
    const blank = keep(full.blank.uri);
    return blank ? { ...full, uri, blank: { ...full.blank, uri: blank } } : null;
  }

  /** Those who listen show a card per scan: they hear of it when that would look different. */
  private tell(): void {
    const next = this.running ? [this.running, ...this.waiting] : this.waiting;
    const card = (s: CaptureSession | undefined) => (s ? `${s.id}|${s.pages.length}|${s.pages[0]?.thumbUri ?? ""}|${s.mode}|${s.title ?? ""}` : "");
    if (next.length === this.view.length && next.every((s, i) => card(s) === card(this.view[i]))) return;
    this.view = [...next];
    for (const fn of this.listeners) fn();
  }
}
