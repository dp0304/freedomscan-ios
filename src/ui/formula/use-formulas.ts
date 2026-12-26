/**
 * The formulas of a document: read from their pictures, corrected by hand, kept for the next time.
 * What has arrived stays: stopping or an error costs only what was still open.
 */
import { readAnswer, type AiInputs, type AiProblem } from "@freedomscan/ai";
import type { Box } from "@freedomscan/schema";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { chooseFormulaReader, type FormulaPicture, type FormulaReader, type ReadFormula } from "../../lib/formula/engine.ts";
import { tidyTex } from "../../lib/formula/latex.ts";
import type { DocumentRecord } from "../../lib/library/types.ts";
import type { Rotation } from "../../lib/pipeline/plan.ts";
import { aiPicture, source, type Ai } from "../../native/ai.ts";
import { docs, type DocState } from "../../native/docs.ts";
import { engine } from "../../native/engine/index.ts";
import { keepFormulas, keptFormulas, type Formula } from "../../native/formulas.ts";
import { offlineModels, useOfflineModels } from "../../native/models.ts";
import { useApp } from "../../state/app.tsx";
import { problemOf } from "../ai.tsx";

/** A place to read: a frame, or a whole page. */
export interface Job {
  id: string;
  page: string;
  box: Box | null;
}
const WHOLE: Box = [0, 0, 1, 1];
const samePlace = (a: Pick<Job, "page" | "box">, b: Pick<Job, "page" | "box">): boolean => a.page === b.page && (a.box === null || b.box === null ? a.box === b.box : a.box.every((v, i) => Math.abs(v - b.box![i]!) < 0.008));

export interface Formulas {
  /** Null: not known yet. */
  list: readonly Formula[] | null;
  /** Places that are still being read; null: nothing runs. */
  running: readonly Job[] | null;
  problem: AiProblem | null;
  /** Null: there is nobody who can read formulas. */
  reader: FormulaReader | null;
  /** Places that could not be read well enough to show it. */
  unread: readonly Job[];
  /** Somebody typed it or doesn't need it. */
  forget: (id: string) => void;
  /** `got`: formulas that arrived; `missed`: places without one. After "failed" there is a `problem`. */
  read: (jobs: readonly Job[]) => Promise<{ end: "done" | "stopped" | "failed"; got: number; missed: readonly Job[] }>;
  stop: () => void;
  dismiss: () => void;
  put: (f: Formula) => void;
  remove: (id: string) => void;
  /** The same through an AI app. True: it has the pictures, its answer can be pasted. */
  handOff: (jobs: readonly Job[]) => Promise<boolean>;
  /** False: there is no answer on the clipboard. */
  paste: () => Promise<boolean>;
}

export function useFormulas({ doc, state, ai, turnOf }: { doc: DocumentRecord; state: DocState; ai: Ai; /** How a page has to be turned to be read. */ turnOf: (page: string) => Rotation }): Formulas {
  const { t } = useApp();
  const [list, setList] = useState<readonly Formula[] | null>(null);
  const now = useRef<readonly Formula[]>([]);
  /** Corrected while others were still on their way. */
  const mine = useRef(new Set<string>());
  const pages = useRef(state.pages);
  pages.current = state.pages;

  const inOrder = (l: readonly Formula[]): Formula[] => {
    const n = new Map(pages.current.map((p, i) => [p.key, i]));
    const at = (f: Formula) => n.get(f.page) ?? 1e6;
    // In lines from top to bottom, left to right within a line.
    return [...l].sort((a, b) => at(a) - at(b) || (a.box && b.box ? (Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]) > 0.5 * Math.min(a.box[3] - a.box[1], b.box[3] - b.box[1]) ? a.box[0] - b.box[0] : a.box[1] - b.box[1]) : a.box ? -1 : b.box ? 1 : 0));
  };
  const change = (fn: (l: readonly Formula[]) => readonly Formula[]) => {
    now.current = inOrder(fn(now.current));
    setList(now.current);
    keepFormulas(doc.id, now.current);
  };
  useEffect(() => {
    let alive = true;
    void keptFormulas(doc.id).then((l) => {
      if (!alive) return;
      now.current = l.filter((f) => pages.current.some((p) => p.key === f.page));
      setList(now.current);
    });
    return () => {
      alive = false;
    };
  }, [doc.id]);

  const [unread, setUnread] = useState<readonly Job[]>([]);
  const [running, setRunning] = useState<readonly Job[] | null>(null);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const stopper = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    stopper.current?.abort();
    stopper.current = null;
    setRunning(null);
  }, []);
  useEffect(() => () => stopper.current?.abort(), []);

  useOfflineModels();
  const account = useMemo<FormulaReader | null>(
    () =>
      ai.account && {
        id: "account",
        offline: false,
        async read(pictures, o) {
          const say = (r: { formulas: readonly { latex: string; image: number }[] }): ReadFormula[] => r.formulas.map((f) => ({ picture: f.image, tex: f.latex }));
          const r = await ai.run("readFormula", await asked(pictures, o.signal), { signal: o.signal, onPartial: (p) => o.onPart?.(say(p)) });
          return r && say(r);
        },
      },
    [ai, doc],
  );
  const reader = chooseFormulaReader({ account, isPrivate: doc.sensitivity === "sensitive", ready: (id) => offlineModels.state(id).kind === "ready" });

  const asked = async (pictures: readonly FormulaPicture[], signal: AbortSignal): Promise<AiInputs["readFormula"]> => {
    const images = [];
    for (const [i, p] of pictures.entries()) images.push(await aiPicture(p.uri, i + 1, signal));
    return { images, sources: [source(doc)] };
  };
  const cut = async (jobs: readonly Job[], signal: AbortSignal): Promise<FormulaPicture[]> => {
    const out: FormulaPicture[] = [];
    for (const key of new Set(jobs.map((j) => j.page))) {
      const here = jobs.flatMap((j, i) => (j.page === key ? [{ box: j.box ?? WHOLE, i }] : []));
      const { uri } = await docs.ensurePageImage(doc.id, key);
      const cuts = await engine.call("formula.cut", { uri, boxes: here.map((h) => h.box), turn: turnOf(key) }, { signal });
      here.forEach((h, n) => (out[h.i] = cuts[n]!));
    }
    return out;
  };
  /** Everything known about these places so far. */
  const hear = (jobs: readonly Job[], found: readonly ReadFormula[]) => {
    const read = new Set(found.map((f) => f.picture));
    const count = new Map<number, number>();
    const made = found.flatMap((f): Formula[] => {
      const job = jobs[f.picture];
      const tex = tidyTex(f.tex);
      if (!job || !tex) return [];
      const n = count.get(f.picture) ?? 0;
      count.set(f.picture, n + 1);
      const id = `${job.id}.${n}`;
      const read: Formula = { id, page: job.page, box: job.box, tex, ...(f.doubt ? { check: true } : {}) };
      return [mine.current.has(id) ? (now.current.find((x) => x.id === id) ?? read) : read];
    });
    // What was read there before makes room.
    change((l) => [...l.filter((f) => !jobs.some((j, i) => read.has(i) && samePlace(f, j))), ...made]);
    setRunning((r) => r && jobs.filter((_, i) => !read.has(i)));
  };

  const read: Formulas["read"] = async (jobs) => {
    stopper.current?.abort();
    const c = (stopper.current = new AbortController());
    mine.current.clear();
    setProblem(null);
    setRunning(jobs);
    setUnread((l) => l.filter((u) => !jobs.some((j) => samePlace(u, j))));
    let known: readonly ReadFormula[] = [];
    const take = (part: readonly ReadFormula[]) => {
      if (c.signal.aborted) return;
      known = part.filter((f) => jobs[f.picture] && tidyTex(f.tex) !== "");
      hear(jobs, known);
    };
    const end = (how: "done" | "stopped" | "failed") => ({ end: how, got: known.length, missed: jobs.filter((_, i) => !known.some((f) => f.picture === i)) });
    try {
      if (!reader) return end("stopped");
      const found = await reader.read(await cut(jobs, c.signal), { signal: c.signal, onPart: take });
      if (!found || c.signal.aborted) return end("stopped");
      take(found);
      const all = end("done");
      // Where a formula stands from before, that one stays.
      if (reader.single) setUnread((l) => [...l, ...all.missed.filter((j) => !now.current.some((f) => samePlace(f, j)))]);
      return all;
    } catch (e) {
      const what = c.signal.aborted ? null : problemOf(e, t);
      setProblem(what);
      return end(what ? "failed" : "stopped");
    } finally {
      if (stopper.current === c) {
        stopper.current = null;
        setRunning(null);
      }
    }
  };

  const handed = useRef<{ jobs: readonly Job[]; input: AiInputs["readFormula"] } | null>(null);
  return {
    list,
    running,
    problem,
    reader,
    unread,
    forget: (id) => setUnread((l) => l.filter((u) => u.id !== id)),
    read,
    stop,
    dismiss: () => setProblem(null),
    put(f) {
      mine.current.add(f.id);
      setUnread((l) => l.filter((u) => !samePlace(u, f)));
      change((l) => (l.some((x) => x.id === f.id) ? l.map((x) => (x.id === f.id ? f : x)) : [...l, f]));
    },
    remove: (id) => change((l) => l.filter((f) => f.id !== id)),
    async handOff(jobs) {
      const c = new AbortController();
      const input = await asked(await cut(jobs, c.signal), c.signal);
      if (!(await ai.handOff("readFormula", input))) return false;
      handed.current = { jobs, input };
      return true;
    },
    async paste() {
      const h = handed.current;
      const r = h && readAnswer("readFormula", h.input, await Clipboard.getStringAsync());
      if (!h || !r || r.formulas.length === 0) return false;
      const [only] = h.jobs;
      if (r.formulas.length === h.jobs.length) hear(h.jobs, r.formulas.map((f) => ({ picture: f.image, tex: f.latex })));
      // More or fewer than there were pictures: nobody knows which belongs where.
      else change((l) => [...l, ...r.formulas.map((f, n) => ({ id: `${only!.id}.${n}`, page: only!.page, box: h.jobs.length === 1 ? only!.box : null, tex: tidyTex(f.latex) }))]);
      return true;
    },
  };
}
