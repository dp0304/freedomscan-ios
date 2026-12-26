/**
 * Background work of the library, one job at a time: PDF builds, reading text, drawing pages. A job
 * has a key; putting it again while it waits replaces it and starts its delay over, so a burst of
 * edits ends in one build. Putting it while it runs lets it run once more afterwards.
 */
import type { FileStore } from "./files.ts";

interface Job {
  key: string;
  /** Lower runs first among the jobs that are due. */
  rank: number;
  due: number;
  run(): Promise<void>;
}

/** Goes on evenly when the clock of the phone is set: otherwise work would wait for the time that was taken off. */
const clock = (): number => performance.now();

export class WorkQueue {
  private readonly jobs = new Map<string, Job>();
  private running: { key: string; done: Promise<void> } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(private readonly onIdle: () => void = () => undefined) {}

  put(key: string, rank: number, delayMs: number, run: () => Promise<void>): void {
    if (this.closed) return;
    this.jobs.set(key, { key, rank, due: clock() + delayMs, run });
    this.wake();
  }

  has(key: string): boolean {
    return this.jobs.has(key) || this.running?.key === key;
  }

  drop(key: string): void {
    this.jobs.delete(key);
  }

  /** Resolves when nothing waits or runs (jobs put meanwhile included). */
  async drained(): Promise<void> {
    while (this.running || this.jobs.size > 0) {
      if (this.running) await this.running.done;
      else await new Promise<void>((r) => setTimeout(r, Math.max(1, Math.min(...[...this.jobs.values()].map((j) => j.due)) - clock())));
    }
  }

  close(): void {
    this.closed = true;
    this.jobs.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private wake(): void {
    if (this.running || this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const waiting = [...this.jobs.values()];
    if (waiting.length === 0) {
      this.onIdle();
      return;
    }
    const now = clock();
    const due = waiting.filter((j) => j.due <= now).sort((a, b) => a.rank - b.rank || a.due - b.due);
    const job = due[0];
    if (!job) {
      this.timer = setTimeout(() => this.wake(), Math.max(1, Math.min(...waiting.map((j) => j.due)) - now));
      return;
    }
    this.jobs.delete(job.key);
    const done = Promise.resolve()
      .then(() => job.run())
      // A job reports its own failure; the queue goes on.
      .catch(() => undefined)
      .then(() => {
        this.running = null;
        this.wake();
      });
    this.running = { key: job.key, done };
  }
}

/** Runs functions with the same key one after the other. */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn);
    const tail = next.catch(() => undefined).then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    this.tails.set(key, tail);
    return next;
  }

  /** Runs `fn` while it holds all keys. They are taken in a fixed order, so two such calls can't block each other. */
  runAll<T>(keys: readonly string[], fn: () => Promise<T>): Promise<T> {
    const [first, ...rest] = [...new Set(keys)].sort();
    return first === undefined ? fn() : this.run(first, () => this.runAll(rest, fn));
  }
}

const locks = new WeakMap<object, KeyedLock>();

/**
 * The locks of a library, one per document id. Whoever changes a document takes its lock: screens
 * through the functions in `documents.ts`, the document service, sync.
 */
export function locksOf(files: FileStore): KeyedLock {
  let l = locks.get(files);
  if (!l) {
    l = new KeyedLock();
    locks.set(files, l);
  }
  return l;
}

/** Lock for giving out file names and folder paths: held while a name is chosen and written down. */
export const NAMES = "@names";
