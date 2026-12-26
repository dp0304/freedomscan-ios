/** The papers of a comparison, their pictures and what was found: loads all of it for the screens. */
import { useEffect, useMemo, useState } from "react";
import { mirrored, paperKey, type Differ, type PaperRef } from "../../lib/differ.ts";
import type { PageState } from "../../lib/library/pages.ts";
import { findDiffer, knownDiffer, openPaper, pagePicture, type Paper, type Step } from "../../native/differ.ts";
import { docs } from "../../native/docs.ts";
import { isCancelled } from "../../native/engine/index.ts";
import { useApp } from "../../state/app.tsx";
import { isReducedMotion } from "../motion.ts";

/** `undefined` while loading or without a `ref`, `null` when it is gone. */
export function usePaper(ref: PaperRef | null): Paper | null | undefined {
  const { library } = useApp();
  const key = ref ? paperKey(ref) : "";
  const [got, setGot] = useState<{ key: string; paper: Paper | null } | null>(null);
  useEffect(() => {
    if (!library || !ref) return;
    let alive = true;
    const set = (paper: Paper | null) => {
      if (alive) setGot({ key, paper });
    };
    void openPaper(library, ref).then(set, () => set(null));
    return () => {
      alive = false;
    };
  }, [library, key]);
  return key && got?.key === key ? got.paper : undefined;
}

/** The page's picture, drawn first when nobody has looked at it yet. */
export function usePicture(paper: Paper | null | undefined, page: PageState | undefined, kind: "image" | "thumb" = "image"): string | null {
  const ready = page ? (kind === "thumb" ? page.thumb || page.image : page.image) : "";
  const key = paper && page ? `${paperKey(paper.ref)}|${page.key}` : "";
  const [drawn, setDrawn] = useState<{ key: string; uri: string } | null>(null);
  useEffect(() => {
    if (!key || ready) return;
    let alive = true;
    void pagePicture(paper!, page!).then(
      (uri) => alive && setDrawn({ key, uri }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [key, ready]);
  return ready ? docs.uri(ready) : drawn?.key === key ? drawn.uri : null;
}

/** Two short papers are compared in no time. What only flashes up is not understood: the two stay in view this long. */
const LOOK_MS = 520;

export interface Work {
  result: Differ | null;
  step: Step | null;
  error: unknown;
  again: () => void;
}

export function useDiffer(a: Paper | null, b: Paper | null): Work {
  const key = a && b ? `${paperKey(a.ref)}→${paperKey(b.ref)}` : "";
  const [found, setFound] = useState<{ key: string; result: Differ } | null>(null);
  // Also when the two have only changed sides.
  const known = useMemo(() => (a && b ? (knownDiffer(a, b) ?? (found?.key === `${paperKey(b.ref)}→${paperKey(a.ref)}` ? mirrored(found.result) : null)) : null), [key]);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [round, setRound] = useState(0);
  const result = known ?? (found?.key === key ? found.result : null);
  useEffect(() => {
    setError(null);
    setStep(null);
    if (!a || !b || result) return;
    const stop = new AbortController();
    const looked = new Promise<void>((go) => setTimeout(go, isReducedMotion() ? 0 : LOOK_MS));
    void Promise.all([findDiffer(a, b, { signal: stop.signal, onStep: (s) => !stop.signal.aborted && setStep(s) }), looked]).then(
      ([r]) => !stop.signal.aborted && setFound({ key, result: r }),
      (e: unknown) => !stop.signal.aborted && !isCancelled(e) && setError(e),
    );
    return () => stop.abort();
  }, [key, round]);
  return { result, step, error, again: () => setRound((n) => n + 1) };
}
