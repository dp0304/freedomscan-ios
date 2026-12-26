/** The text of a document's pages for a screen: page by page as it is read, and again after a change. */
import type { OcrPage } from "@freedomscan/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isUnread } from "../lib/read/page-text.ts";
import { useDocs, type DocState, type PageOcr } from "../native/docs.ts";
import { withLayout } from "../lib/words/layout.ts";
import { corePage } from "../native/organize.ts";

export interface PageText {
  key: string;
  /** 1-based. */
  page: number;
  text: string;
  /** Lines with their places, in the shape `@freedomscan/core` works with. */
  core: OcrPage;
  ocr: PageOcr | null;
}

export interface DocText {
  docId: string | undefined;
  /** Pages looked at so far, in order; pages without text have an empty one. */
  pages: PageText[];
  total: number;
  /** Still looking or reading. */
  reading: boolean;
  /** There are words to work with. */
  hasText: boolean;
  /** Pages (keys) that could not be read; that says nothing about what is on them. */
  failed: ReadonlySet<string>;
  /** Tries those once more. */
  again: () => void;
}

/** `near`: index of the page somebody is looking at; it is read first, then its neighbours. */
export function useDocText(id: string | undefined, state: DocState | null | undefined, near?: number): DocText {
  const docs = useDocs();
  const [seen, setSeen] = useState<ReadonlyMap<string, PageOcr | null>>(new Map());
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set());
  // A page is looked at again when its picture or its recognised text changes.
  const wanted = useMemo(() => (state?.pages ?? []).map((p) => ({ key: p.key, mark: `${p.key}|${p.ocr ?? ""}|${p.image}`, size: { width: p.width, height: p.height } })), [state]);
  const list = wanted.map((w) => w.mark).join();
  const known = useRef(new Set<string>());
  const middle = useRef(near);
  middle.current = near;
  const [round, setRound] = useState(0);
  const again = useCallback(() => {
    for (const mark of bad) known.current.delete(mark);
    setSeen((s) => new Map([...s].filter(([mark]) => !bad.has(mark))));
    setBad(new Set());
    setRound((n) => n + 1);
  }, [bad]);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    void (async () => {
      while (alive) {
        const left = wanted.map((w, i) => ({ ...w, i })).filter((w) => !known.current.has(w.mark));
        const at = middle.current;
        const w = at === undefined ? left[0] : left.reduce<(typeof left)[number] | undefined>((a, b) => (a && Math.abs(a.i - at) <= Math.abs(b.i - at) ? a : b), undefined);
        if (!w) return;
        const ocr = await docs.pageText(id, w.key).catch(() => undefined);
        if (!alive) return;
        known.current.add(w.mark);
        if (ocr === undefined) setBad((b) => new Set(b).add(w.mark));
        setSeen((s) => new Map(s).set(w.mark, ocr ? withLayout(ocr, w.size) : null));
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, list, round]);
  return useMemo(() => {
    const pages: PageText[] = [];
    const failed = new Set(wanted.filter((w) => bad.has(w.mark)).map((w) => w.key));
    let missing = 0;
    wanted.forEach((w, i) => {
      const ocr = seen.get(w.mark);
      if (ocr === undefined) missing++;
      else pages.push({ key: w.key, page: i + 1, text: ocr?.text ?? "", core: corePage(ocr, i + 1), ocr });
    });
    return { docId: id, pages, total: wanted.length, reading: state === undefined || missing > 0, hasText: pages.some((p) => p.text.trim() !== "" && !isUnread(p.ocr)), failed, again };
  }, [id, seen, bad, list, again, state === undefined]);
}
