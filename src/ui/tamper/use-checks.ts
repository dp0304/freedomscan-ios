/** Checks the pages of a document one after another, the one people look at first. */
import { useEffect, useRef, useState } from "react";
import type { PageReport } from "../../lib/tamper/report.ts";
import { checkPage, knownReport } from "../../native/tamper.ts";
import type { OpenDocument } from "../../state/docs.ts";

export interface Checks {
  reports: ReadonlyMap<string, PageReport>;
  /** Pages that could not be looked at. */
  failed: ReadonlySet<string>;
  /** Key of the page that is being looked at. */
  working: string | null;
  stopped: boolean;
  stop: () => void;
  /** The rest, and what failed. */
  go: () => void;
}

export function useChecks({ doc, state }: OpenDocument, at: number): Checks {
  const { pages } = state;
  const [reports, setReports] = useState<ReadonlyMap<string, PageReport>>(() => new Map(pages.flatMap((p) => knownReport(doc, state, p) ?? []).map((r) => [r.key, r])));
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [working, setWorking] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [stopped, setStopped] = useState(false);
  const here = useRef(at);
  here.current = at;
  const keys = pages.map((p) => p.key).join(" ");
  useEffect(() => {
    if (stopped) return;
    const stopper = new AbortController();
    const left = new Set(pages.filter((p) => !reports.has(p.key)).map((p) => p.key));
    void (async () => {
      while (left.size > 0) {
        const p = [...pages.slice(here.current), ...pages].find((x) => left.has(x.key))!;
        left.delete(p.key);
        setWorking(p.key);
        const r = await checkPage(doc, state, p, stopper.signal).catch(() => null);
        if (stopper.signal.aborted) return;
        if (r) setReports((m) => new Map(m).set(p.key, r));
        else setFailed((f) => new Set(f).add(p.key));
      }
      setWorking(null);
    })();
    return () => stopper.abort();
  }, [keys, stopped, round]);
  return {
    reports,
    failed,
    working: stopped ? null : working,
    stopped,
    stop: () => setStopped(true),
    go: () => {
      setFailed(new Set());
      setStopped(false);
      setRound((n) => n + 1);
    },
  };
}
