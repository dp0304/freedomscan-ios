/**
 * Pages of a saved document while their look is changed. They are made again from their photos as
 * previews; nothing is stored until `save`, which writes all changed pages as one version.
 */
import { useReducer, useRef } from "react";
import type { StoredSessionPage } from "../../lib/library/docs-api.ts";
import type { PageState } from "../../lib/library/pages.ts";
import { sameCorners, toCorners } from "../../lib/crop.ts";
import { paintFor } from "../../lib/look-layers.ts";
import type { Rendered, SessionPage } from "../../lib/session.ts";
import { forgetPage, renderPreview } from "../../native/capture.ts";
import { docs } from "../../native/docs.ts";
import { engine } from "../../native/engine/index.ts";

export interface StoredEdit extends StoredSessionPage {
  /** The page as it is stored. */
  start: SessionPage;
  /** The last preview, with what lies on the page. Null: none was made yet. */
  shown: Rendered | null;
}

/** (Laying flat counts when there was something to lay flat.) */
const lookOf = (p: SessionPage) => JSON.stringify([p.filter, p.rotation, p.autoFix, Boolean(p.found?.bow), p.adjust, p.strokes]);
export const isChanged = (e: StoredEdit): boolean => lookOf(e.page) !== lookOf(e.start) || !sameCorners(toCorners(e.page.quad), toCorners(e.start.quad));

/** `stored`: the document's pages, for what lies on them. */
export function useStoredEdits(docId: string, stored: readonly PageState[], onError: (e: unknown) => void) {
  const now = useRef(stored);
  now.current = stored;
  const pages = useRef(new Map<string, StoredEdit>());
  const loading = useRef(new Map<string, Promise<StoredEdit | null>>());
  const newest = useRef(new Map<string, number>());
  const [version, redraw] = useReducer((n: number) => n + 1, 0);

  const load = (key: string): Promise<StoredEdit | null> => {
    const have = pages.current.get(key);
    if (have) return Promise.resolve(have);
    const running = loading.current.get(key);
    if (running) return running;
    const job = docs.sessionPage(docId, key).then(
      (s) => {
        loading.current.delete(key);
        if (!s) return null;
        const edit: StoredEdit = { ...s, page: { ...s.page, status: "ready" }, start: s.page, shown: null };
        pages.current.set(key, edit);
        redraw();
        return edit;
      },
      (e: unknown) => {
        loading.current.delete(key);
        onError(e);
        return null;
      },
    );
    loading.current.set(key, job);
    return job;
  };

  const put = (key: string, page: SessionPage, shown?: Rendered | null) => {
    const cur = pages.current.get(key);
    if (!cur) return;
    pages.current.set(key, { ...cur, page, ...(shown === undefined ? {} : { shown }) });
    redraw();
  };

  /** A picture made from the page's photo, with the signature, the black bars and whatever else lies on the page. */
  const dressed = async (key: string, page: SessionPage, picture: Rendered): Promise<Rendered> => {
    const from = now.current.find((p) => p.key === key);
    const paint = from ? paintFor(from, page, (file) => docs.uri(file)) : null;
    return paint ? engine.call("layers.burn", { base: picture, paint }) : picture;
  };

  /** Changes pages one after the other, in the order given; a newer change of a page wins. */
  const edit = async (keys: readonly string[], patch: (p: SessionPage) => Partial<SessionPage>): Promise<void> => {
    const turns = keys.map((key) => {
      const n = (newest.current.get(key) ?? 0) + 1;
      newest.current.set(key, n);
      const cur = pages.current.get(key);
      if (cur) put(key, { ...cur.page, ...patch(cur.page), status: "processing" });
      return { key, n, patched: cur !== undefined };
    });
    for (const { key, n, patched } of turns) {
      const cur = await load(key);
      if (!cur || newest.current.get(key) !== n) continue;
      const wanted: SessionPage = patched ? cur.page : { ...cur.page, ...patch(cur.page), status: "processing" };
      if (!patched) put(key, wanted);
      let next: SessionPage;
      let shown: Rendered | undefined;
      try {
        next = (await renderPreview(cur.mode, cur.options, [wanted]))[0] ?? wanted;
        if (next.outputUri) shown = await dressed(key, next, { uri: next.outputUri, width: next.outputWidth, height: next.outputHeight });
      } catch (e) {
        onError(e);
        next = { ...wanted, status: "error" };
      }
      if (newest.current.get(key) === n) put(key, next, shown);
    }
  };

  /** Back to how the page is stored. */
  const reset = (key: string) => {
    const cur = pages.current.get(key);
    if (!cur) return;
    newest.current.set(key, (newest.current.get(key) ?? 0) + 1);
    forgetPage(cur.page.id);
    put(key, { ...cur.start, status: "ready" }, null);
  };

  const changed = (): string[] => [...pages.current].filter(([, e]) => isChanged(e)).map(([key]) => key);

  /** Writes the changed pages at full size. Stops at the first page that fails; the ones before are saved. */
  const save = async (onProgress: (done: number, total: number) => void): Promise<number> => {
    const keys = changed();
    let done = 0;
    await docs.beginEdit(docId);
    try {
      for (const key of keys) {
        onProgress(done, keys.length);
        const { mode, options, page } = pages.current.get(key)!;
        await docs.applySessionPage(docId, key, { mode, options, page });
        done++;
      }
    } finally {
      await docs.endEdit(docId);
    }
    return done;
  };

  return { get: (key: string | undefined) => (key ? pages.current.get(key) : undefined), load, edit, reset, changed, save, dressed, version };
}
