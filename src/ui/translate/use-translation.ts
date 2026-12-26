/**
 * The pages of a document in another language: words first, then the picture. Every word that has
 * arrived stays: stopping, an error or leaving the screen costs nothing twice.
 */
import type { AiProblem } from "@freedomscan/ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EnginePicture } from "../../lib/library/doc-engine.ts";
import type { PageOcr } from "../../lib/library/pages.ts";
import type { DocumentRecord } from "../../lib/library/types.ts";
import { chooseTranslator, modelsFor, type Said, type Translator } from "../../lib/translate/engine.ts";
import { spelled } from "../../lib/translate/languages.ts";
import { jobsOf, piecesOf, type Piece, type Place, type Texts } from "../../lib/translate/page.ts";
import { withLayout } from "../../lib/words/layout.ts";
import { source, type Ai } from "../../native/ai.ts";
import { keepBeside, readBeside } from "../../native/beside.ts";
import { docs, type DocState, type PageState } from "../../native/docs.ts";
import { engine } from "../../native/engine/index.ts";
import { offlineModels, useOfflineModels } from "../../native/models.ts";
import { useApp } from "../../state/app.tsx";
import type { DocText } from "../../state/doc-text.ts";
import { problemOf } from "../ai.tsx";

/** A page with its pieces of text. */
export interface Sheet {
  key: string;
  /** 1-based. */
  page: number;
  ocr: PageOcr & { layout: NonNullable<PageOcr["layout"]> };
  pieces: Piece[];
}

/** One page in one language. */
export interface Translated {
  texts: Texts;
  /** Pieces the service left out. */
  skipped: readonly string[];
  picture: EnginePicture | null;
  places: readonly Place[];
  /** Its picture is being made: how far. */
  painting: number | null;
}
const NOTHING: Translated = { texts: {}, skipped: [], picture: null, places: [], painting: null };

/** Every piece has its words (or never gets any). */
export const isComplete = (s: Sheet, t: Translated | undefined): boolean => t !== undefined && s.pieces.every((p) => t.texts[p.id] !== undefined || t.skipped.includes(p.id));

type Book = ReadonlyMap<string, Translated>;
/** By document; pictures only live as long as the app does. */
const books = new Map<string, Book>();
const readBook = async (docId: string): Promise<Book> => new Map(((await readBeside<[string, Texts][]>("translate", docId)) ?? []).map(([k, texts]) => [k, { ...NOTHING, texts }]));

/** Another text on the page is another page: a corrected word is translated again. */
const mark = (text: string): string => {
  let h = 7;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

export function sheetOf(p: { key: string; page: number; ocr: PageOcr | null }): Sheet | null {
  if (!p.ocr?.layout) return null;
  return { key: p.key, page: p.page, ocr: p.ocr as Sheet["ocr"], pieces: piecesOf(p.ocr.layout) };
}

export interface Translation {
  /** By page key, in the language that is asked for now. */
  of: (s: Sheet) => Translated | undefined;
  /** The same at this moment, for what goes on after waiting. */
  now: (s: Sheet) => Translated | undefined;
  /** Pages that are being worked on; null: nothing runs. */
  running: readonly string[] | null;
  problem: AiProblem | null;
  /** Null: there is nobody who can translate this. */
  translator: Translator | null;
  /** The one on the phone, also when somebody else is asked first. */
  phone: Translator | null;
  /** Models the phone would need to do it by itself. */
  models: readonly string[];
  /** True when all of them are finished. `again`: asks for everything once more. `own`: on the phone, whoever else could. */
  go: (keys: readonly string[], o?: { again?: boolean; own?: boolean; signal?: AbortSignal; onProgress?: (share: number) => void }) => Promise<boolean>;
  /** Words from somewhere else (another app). */
  take: (s: Sheet, said: readonly Said[]) => Promise<void>;
  stop: () => void;
  dismiss: () => void;
  load: (key: string, signal?: AbortSignal) => Promise<Sheet | null>;
}

/** `from`: chosen by hand; `detected`: what seems to stand there. */
export function useTranslation({ doc, state, ai, from, detected, to, all }: { doc: DocumentRecord; state: DocState; ai: Ai; from?: string; detected?: string; to: string; all: DocText }): Translation {
  const { t, i18n } = useApp();
  const [book, setBook] = useState<Book>(() => books.get(doc.id) ?? new Map());
  const now = useRef(book);
  const isPrivate = doc.sensitivity === "sensitive";
  const change = useCallback(
    (fn: (b: Map<string, Translated>) => void) => {
      const next = new Map(now.current);
      fn(next);
      now.current = next;
      books.set(doc.id, next);
      setBook(next);
    },
    [doc.id],
  );
  const put = (id: string, patch: Partial<Translated>) => change((b) => void b.set(id, { ...(b.get(id) ?? NOTHING), ...patch }));
  useEffect(() => {
    if (books.has(doc.id)) return;
    let alive = true;
    void readBook(doc.id).then((b) => alive && b.size > 0 && change((mine) => b.forEach((v, k) => mine.has(k) || mine.set(k, v))));
    return () => {
      alive = false;
    };
  }, [doc.id]);
  const keep = () => keepBeside("translate", doc.id, [...now.current].map(([k, v]) => [k, v.texts]));

  const [running, setRunning] = useState<readonly string[] | null>(null);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const stopper = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    stopper.current?.abort();
    stopper.current = null;
    setRunning(null);
  }, []);
  useEffect(() => () => stopper.current?.abort(), []);
  // Another language, another question.
  useEffect(() => {
    stop();
    setProblem(null);
  }, [to, from]);

  useOfflineModels();
  const about = doc.type === "other" ? undefined : i18n.docType(doc.type);
  const account = useMemo<Translator | null>(
    () =>
      ai.account && {
        id: "account",
        offline: false,
        can: () => true,
        async translate(pieces, o) {
          const said = (blocks: readonly { id: string; text: string; status: string }[]): Said[] => blocks.map((b) => ({ id: b.id, text: b.text, ...(b.status === "failed" ? { skipped: true } : {}) }));
          const r = await ai.run(
            "translate",
            { blocks: [...pieces], to: spelled(o.to), ...(o.from ? { from: spelled(o.from) } : {}), ...(o.about ? { about: o.about } : {}), sources: [source(doc)] },
            { signal: o.signal, onPartial: (p) => o.onPart?.(said(p.blocks)) },
          );
          return r && said(r.blocks);
        },
      },
    [ai, doc],
  );
  const pair = { from: from ?? detected, to, ready: (id: string) => offlineModels.state(id).kind === "ready" };
  const translator = chooseTranslator({ ...pair, account, isPrivate });
  const phone = chooseTranslator({ ...pair, account: null, isPrivate });

  const idOf = (s: Sheet): string => `${s.key}|${to}|${mark(s.ocr.text)}`;
  const load = async (key: string, signal?: AbortSignal): Promise<Sheet | null> => {
    const known = all.pages.find((p) => p.key === key);
    if (known) return sheetOf(known);
    const n = state.pages.findIndex((p) => p.key === key);
    const p: PageState | undefined = state.pages[n];
    const ocr = p ? await docs.pageText(doc.id, key) : null;
    signal?.throwIfAborted();
    return ocr && p ? sheetOf({ key, page: n + 1, ocr: withLayout(ocr, { width: p.width, height: p.height }) }) : null;
  };

  const paint = async (s: Sheet, signal: AbortSignal): Promise<void> => {
    const id = idOf(s);
    const { texts } = now.current.get(id) ?? NOTHING;
    const jobs = jobsOf(s.ocr.layout, s.pieces, texts);
    if (jobs.length === 0) return;
    put(id, { painting: 0 });
    try {
      const { uri } = await docs.ensurePageImage(doc.id, s.key);
      const r = await engine.call("words.translate", { uri, jobs, language: to }, { signal, onProgress: (f) => put(id, { painting: f }) });
      put(id, { picture: r.picture, places: r.places, painting: null });
    } catch (e) {
      put(id, { painting: null });
      throw e;
    }
  };
  /** Nothing is left to do for this page. */
  const finished = (s: Sheet): boolean => {
    const mine = now.current.get(idOf(s));
    return isComplete(s, mine) && (mine!.picture !== null || jobsOf(s.ocr.layout, s.pieces, mine!.texts).length === 0);
  };

  const go: Translation["go"] = async (keys, { again, own, signal, onProgress } = {}) => {
    const who = own ? phone : translator;
    stopper.current?.abort();
    const c = (stopper.current = new AbortController());
    const follow = () => c.abort();
    signal?.addEventListener("abort", follow);
    setProblem(null);
    setRunning(keys);
    try {
      const sheets: Sheet[] = [];
      for (const key of keys) {
        const s = await load(key, c.signal);
        if (s && s.pieces.length > 0) sheets.push(s);
      }
      if (again) change((b) => sheets.forEach((s) => b.delete(idOf(s))));
      // A piece that was left out gets another chance.
      const open = sheets.flatMap((s) => s.pieces.filter((p) => now.current.get(idOf(s))?.texts[p.id] === undefined).map((p) => ({ id: `${s.key}/${p.id}`, text: p.text, kind: p.kind, page: s.page })));
      const queued = new Set<string>();
      let painted: Promise<void> = Promise.resolve();
      let ready = 0;
      const next = () => {
        for (const s of sheets) {
          if (queued.has(s.key) || !isComplete(s, now.current.get(idOf(s)))) continue;
          queued.add(s.key);
          painted = painted.then(() => (finished(s) ? undefined : paint(s, c.signal))).then(() => onProgress?.(++ready / sheets.length));
        }
      };
      const hear = (said: readonly Said[]) => {
        change((b) => {
          for (const s of sheets) {
            const own = said.filter((x) => x.id.startsWith(`${s.key}/`));
            if (own.length === 0) continue;
            const was = b.get(idOf(s)) ?? NOTHING;
            const texts = { ...was.texts };
            const skipped = new Set(was.skipped);
            for (const x of own) {
              const id = x.id.slice(s.key.length + 1);
              if (x.skipped) skipped.add(id);
              else (texts[id] = x.text), skipped.delete(id);
            }
            b.set(idOf(s), { ...was, texts, skipped: [...skipped] });
          }
        });
        next();
      };
      next();
      if (open.length > 0) {
        if (!who) return false;
        const said = await who.translate(open, { to, ...(from ? { from } : detected ? { likely: detected } : {}), ...(about ? { about } : {}), signal: c.signal, onPart: hear });
        if (!said) return false;
        hear(said);
        keep();
      }
      await painted;
      return !c.signal.aborted;
    } catch (e) {
      keep();
      if (!c.signal.aborted) setProblem(problemOf(e, t));
      return false;
    } finally {
      signal?.removeEventListener("abort", follow);
      if (stopper.current === c) {
        stopper.current = null;
        setRunning(null);
      }
    }
  };

  return {
    of: (s) => book.get(idOf(s)),
    now: (s) => now.current.get(idOf(s)),
    running,
    problem,
    translator,
    phone,
    models: modelsFor(pair),
    go,
    stop,
    load,
    dismiss: () => setProblem(null),
    async take(s, said) {
      const texts: Record<string, string> = { ...(now.current.get(idOf(s))?.texts ?? {}) };
      const skipped: string[] = [];
      for (const x of said) x.skipped ? skipped.push(x.id) : (texts[x.id] = x.text);
      put(idOf(s), { texts, skipped, picture: null, places: [] });
      keep();
      await go([s.key]);
    },
  };
}
