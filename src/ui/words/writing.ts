/** Putting changed words on the pages of the open document, with progress, a way out and a way back. */
import type { TextEdit } from "@freedomscan/core";
import { useEffect, useRef, useState } from "react";
import { takeBack, writeOnPages, type WordsApplied } from "../../native/page-words.ts";
import { useApp } from "../../state/app.tsx";
import type { PageText } from "../../state/doc-text.ts";
import type { OpenDocument } from "../../state/docs.ts";
import { toastError } from "../errors.ts";
import { toast } from "../toast.tsx";

export interface Writing {
  /** While it works. */
  progress: { fraction: number; page: number } | null;
  /** What was changed; the pages show it already. */
  result: WordsApplied | null;
  write(edits: readonly TextEdit[]): Promise<void>;
  cancel(): void;
  /** Back to the pages as they were. */
  undo(): Promise<void>;
}

export function useWriting({ doc, state }: OpenDocument, texts: readonly PageText[]): Writing {
  const { t, refresh } = useApp();
  const [progress, setProgress] = useState<Writing["progress"]>(null);
  const [result, setResult] = useState<WordsApplied | null>(null);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => () => stopper.current?.abort(), []);
  return {
    progress,
    result,
    cancel: () => stopper.current?.abort(),
    async write(edits) {
      if (stopper.current || edits.length === 0) return;
      const own = (stopper.current = new AbortController());
      setProgress({ fraction: 0, page: edits[0]!.page });
      try {
        const r = await writeOnPages(doc.id, state, texts, edits, { signal: own.signal, onProgress: (fraction, page) => setProgress({ fraction, page }) });
        setResult(r);
        refresh();
      } catch (e) {
        if (!own.signal.aborted) toastError(t, e);
      } finally {
        stopper.current = null;
        setProgress(null);
      }
    },
    async undo() {
      try {
        if (result) await takeBack(doc.id, result);
        setResult(null);
        refresh();
        if (result && result.pages > 0) toast(t("aix.wd.undone"), { tone: "success" });
      } catch (e) {
        toastError(t, e);
      }
    },
  };
}
