/**
 * Tells everything that shows the library that it changed. It lives outside the app's React state on purpose:
 * a change then reaches the lists that show it, not every component that knows the app.
 */
export class LibraryChanges {
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly pause = 250) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  /** Somebody did something: what they see follows at once. */
  tell = (): void => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const fn of [...this.listeners]) fn();
  };

  /** Work in the background comes in bursts (pages are read, files come in): what happens within a moment counts once. */
  tellSoon = (): void => {
    this.timer ??= setTimeout(this.tell, this.pause);
  };
}

export const libraryChanges = new LibraryChanges();
