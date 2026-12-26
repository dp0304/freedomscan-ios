/**
 * Previews from the engine while people turn knobs: the newest settings win, the last picture stays
 * until the next one is there, and nothing goes on once the screen is left.
 */
import { useEffect, useRef, useState } from "react";
import { isCancelled } from "../../native/engine/index.ts";

export interface Rendered<R> {
  /** The last finished result, maybe of older settings. */
  value: R | null;
  /** True while a newer one is being made. */
  busy: boolean;
  error: unknown;
  /** Tries the same settings once more. */
  again: () => void;
}

/** `make` runs again when `deps` change; give null while something is missing. `wait` gathers quick changes. */
export function useRender<R>(make: ((signal: AbortSignal) => Promise<R>) | null, deps: readonly unknown[], wait = 60): Rendered<R> {
  const [out, setOut] = useState<Omit<Rendered<R>, "again">>({ value: null, busy: make !== null, error: null });
  const [tries, setTries] = useState(0);
  const latest = useRef(make);
  latest.current = make;
  const can = make !== null;
  useEffect(() => {
    if (!can) return;
    const stop = new AbortController();
    setOut((o) => ({ ...o, busy: true }));
    const id = setTimeout(() => {
      latest.current?.(stop.signal).then(
        (value) => !stop.signal.aborted && setOut({ value, busy: false, error: null }),
        (error) => {
          if (stop.signal.aborted || isCancelled(error)) return;
          setOut((o) => ({ ...o, busy: false, error }));
        },
      );
    }, wait);
    return () => {
      clearTimeout(id);
      stop.abort();
    };
  }, [can, tries, ...deps]);
  return { ...out, again: () => setTries((n) => n + 1) };
}

/** One long job at a time with a way to stop it; stops by itself when the screen goes away. */
export function useJob(): { running: string | null; run: (name: string, fn: (signal: AbortSignal) => Promise<void>) => Promise<void>; stop: () => void } {
  const [running, setRunning] = useState<string | null>(null);
  const now = useRef<AbortController | null>(null);
  useEffect(() => () => now.current?.abort(), []);
  const run = async (name: string, fn: (signal: AbortSignal) => Promise<void>) => {
    if (now.current) return;
    const stop = new AbortController();
    now.current = stop;
    setRunning(name);
    try {
      await fn(stop.signal);
    } finally {
      now.current = null;
      setRunning(null);
    }
  };
  return { running, run, stop: () => now.current?.abort() };
}
