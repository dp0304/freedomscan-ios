/** A document and its editable pages for a screen: loads both and follows every change. */
import { CaptureMode } from "@freedomscan/schema";
import { useEffect, useMemo, useState } from "react";
import { keepSame } from "../lib/keep-same.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import { useDocs, type DocState, type DocStatus, type PageState } from "../native/docs.ts";
import { useApp } from "./app.tsx";
import { useLibraryEffect } from "./hooks.ts";

export interface OpenDocument {
  doc: DocumentRecord;
  state: DocState;
}

/** The mode for more pages of a document; anything unknown is a plain document. */
export const captureModeOf = (doc: Pick<DocumentRecord, "mode">): CaptureMode => CaptureMode.safeParse(doc.mode).data ?? "document";

/** `undefined` while loading, `null` when the document does not exist (any more). */
/** `id` may be missing (a screen that only sometimes has a document): then the answer is `null`. */
export function useDocument(id: string | undefined): OpenDocument | null | undefined {
  const { library } = useApp();
  const docs = useDocs();
  const [doc, setDoc] = useState<DocumentRecord | null | undefined>(undefined);
  const [state, setState] = useState<DocState | null | undefined>(undefined);
  const [tick, setTick] = useState(0);

  useLibraryEffect(
    async (alive) => {
      if (!library || !id) return;
      const d = await library.repo.getDocument(id);
      if (alive()) setDoc((was) => keepSame(was, d ?? null));
    },
    [library, id, tick],
  );

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void docs.state(id).then(
      (s) => alive && setState(s),
      () => alive && setState(null),
    );
    const stop = docs.onChange(id, (e) => {
      if (!alive) return;
      if (e.state || e.kind === "pages") setState(e.state);
      setTick((n) => n + 1);
    });
    return () => {
      alive = false;
      stop();
    };
  }, [id]);

  return useMemo(() => {
    if (!id || doc === null || state === null) return null;
    if (doc === undefined || state === undefined) return undefined;
    return { doc, state };
  }, [id, doc, state]);
}

/** What is still going on behind a document: its PDF, and pages to be read. */
export function useDocStatus(id: string): DocStatus {
  const docs = useDocs();
  const [status, setStatus] = useState<DocStatus>(() => docs.status(id));
  useEffect(() => {
    const look = () =>
      setStatus((was) => {
        const now = docs.status(id);
        return was.pdf === now.pdf && was.reading === now.reading && was.error === now.error ? was : now;
      });
    look();
    return docs.onChange(id, look);
  }, [id]);
  return status;
}

/**
 * File uri of a page's picture or thumbnail; pages of an imported PDF are drawn on first use.
 * Null until there is one.
 */
export function usePageUri(docId: string, page: PageState | undefined, kind: "image" | "thumb"): string | null {
  const docs = useDocs();
  const path = page ? page[kind] || (kind === "thumb" ? page.image : "") : "";
  const [drawn, setDrawn] = useState<{ key: string; uri: string } | null>(null);
  const key = page?.key;
  useEffect(() => {
    if (!key || path) return;
    let alive = true;
    void docs.ensurePageImage(docId, key).then(
      (r) => alive && setDrawn({ key, uri: r.uri }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [docId, key, path]);
  if (path) return docs.uri(path);
  return drawn && drawn.key === key ? drawn.uri : null;
}
