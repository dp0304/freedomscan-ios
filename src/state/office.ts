/** Pages getting ready for the converter one after the other, and previews made while people look. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { DocState, PageState } from "../native/docs.ts";
import { pageMark, readPage, type ReadPage } from "../native/office.ts";

export interface ReadPages {
  /** By page key. A page that has changed keeps its last reading here until it is read again: `ReadPage.mark` tells which one it is. */
  pages: ReadonlyMap<string, ReadPage>;
  /** All of `keys` have been looked at. */
  ready: boolean;
  done: number;
  /** Waits for the rest, in the order of `keys`. */
  all: (signal: AbortSignal) => Promise<ReadPage[]>;
}

/** Reading a page can't be interrupted; waiting for it can. */
function orStopped<R>(signal: AbortSignal, work: Promise<R>): Promise<R> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(Object.assign(new Error("stopped"), { name: "AbortError" }));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Reads the pages in their order; a page that is changed meanwhile is read again. */
export function useReadPages(docId: string, state: DocState | null | undefined, keys: readonly string[]): ReadPages {
  const [seen, setSeen] = useState<ReadonlyMap<string, ReadPage>>(new Map());
  const now = useRef(seen);
  now.current = seen;
  const wanted = useMemo(() => {
    const pages = new Map((state?.pages ?? []).map((p) => [p.key, p]));
    return keys.flatMap((k) => pages.get(k) ?? []);
  }, [state, keys.join()]);
  // Text that was just read changes the mark of a page once more; that costs one look, not a second reading.
  const list = wanted.map(pageMark).join();
  const running = useRef<Map<string, Promise<ReadPage>>>(new Map());
  const read = (w: PageState): Promise<ReadPage> => {
    const mark = pageMark(w);
    const known = now.current.get(w.key);
    if (known?.mark === mark) return Promise.resolve(known);
    let p = running.current.get(mark);
    if (!p) {
      p = readPage(docId, w.key).finally(() => running.current.delete(mark));
      running.current.set(mark, p);
    }
    return p;
  };
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const w of wanted) {
        if (!alive) return;
        if (now.current.get(w.key)?.mark === pageMark(w)) continue;
        const page = await read(w).catch(() => null);
        if (!alive || !page) return;
        setSeen((s) => new Map(s).set(w.key, page));
      }
    })();
    return () => {
      alive = false;
    };
  }, [docId, list]);
  return useMemo(() => {
    const pages = new Map(wanted.flatMap((w) => (seen.has(w.key) ? [[w.key, seen.get(w.key)!] as const] : [])));
    return {
      pages,
      ready: wanted.length > 0 && pages.size === wanted.length,
      done: pages.size,
      all: async (signal) => {
        const out: ReadPage[] = [];
        for (const w of wanted) out.push(await orStopped(signal, read(w)));
        return out;
      },
    };
  }, [seen, list]);
}

/**
 * Results for the item in view and its neighbours, kept once they are made. `make` is called with
 * the id of an item; ids that are no longer looked at are not started.
 */
export function useAround<R>(ids: readonly (string | null)[], at: number, make: (id: string, index: number, signal: AbortSignal) => Promise<R>): ReadonlyMap<string, R> {
  const [out, setOut] = useState<ReadonlyMap<string, R>>(new Map());
  const known = useRef(out);
  known.current = out;
  const latest = useRef(make);
  latest.current = make;
  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      for (const i of [at, at + 1, at - 1]) {
        const id = ids[i];
        if (!id || known.current.has(id)) continue;
        const r = await latest.current(id, i, stop.signal).catch(() => null);
        if (stop.signal.aborted) return;
        if (r !== null) setOut((m) => new Map(m).set(id, r));
      }
    })();
    return () => stop.abort();
  }, [at, ids.join()]);
  return out;
}
