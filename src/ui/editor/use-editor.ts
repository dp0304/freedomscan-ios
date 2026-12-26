/**
 * The page editor's document: all its pages with their layers, undo over all of them, the finger's
 * tool and what is selected. Nothing is stored until `save`, which makes one new version.
 */
import type { Layer, PageArea, PageInfo, StageTool, TextLayer } from "@freedomscan/studio/types";
import { defaultTool, placeLayer, withText } from "@freedomscan/studio/create";
import { useEffect, useRef, useState } from "react";
import { fromTheStart, marksOf, noteOf, resumed, stillFits, type EditKind, type EditNote, type FormAside, type Marks } from "../../lib/edit-note.ts";
import { change as changed, changedKeys, copyOnto, drawn, dropLayer, isEmptyText, layerOf, lifted, patchLayer, putLayer, redo, repaint, settle, startEdit, undo, type EditState, type PageDraft, type PagePicture } from "../../lib/editor.ts";
import { withLayout } from "../../lib/words/layout.ts";
import { docs, readPicture, type DocState, type PageOcr } from "../../native/docs.ts";
import { dropEdit, flushEdits, leftEdit, noteEdit } from "../../native/edit-notes.ts";
import { isCancelled } from "../../native/engine/index.ts";
import { pictureOf } from "../../native/page-words.ts";

/** Another picture of the page made from `from`, with what is written on it (null: to be read again). Null: nothing to change. */
export type PaintJob = (from: PagePicture, signal: AbortSignal) => Promise<{ image: PagePicture; text: PageOcr | null } | null>;
/** How a job ended; `same`: there was nothing to change. */
export type Painted = { end: "done" | "same" | "stopped" } | { end: "failed"; error: unknown };

export interface Editor {
  docId: string;
  page: PageDraft;
  /** All pages, in order. */
  keys: readonly string[];
  /** The same as they are now, for what looks at more than one of them (a form). */
  pages: readonly PageDraft[];
  index: number;
  total: number;
  info: PageInfo;
  go(index: number): void;

  /** What a finger does on the page. The open panel sets it. */
  tool: StageTool;
  setTool(t: StageTool): void;
  selected: Layer | null;
  select(id: string | null): void;
  /** Text layer the keyboard is open for. */
  typing: TextLayer | null;
  type(id: string | null): void;
  /** The words of that layer, for every change of the text field. */
  words(text: string): void;

  /** One undo step; `tag`: joined with the change before it when that has the same tag. */
  change(fn: (p: PageDraft) => PageDraft, opts?: { all?: boolean; tag?: string }): void;
  patch(id: string, fn: (l: Layer) => Layer, tag?: string): void;
  /** What the canvas did by itself. */
  layers(layers: Layer[]): void;
  /** A slider or the keyboard was let go: what comes next is a step of its own. */
  settle(): void;
  /** In the middle of what is visible (or where it says), selected. An empty text opens the keyboard. */
  place(layer: Layer, opts?: { asset?: { key: string; uri: string }; here?: boolean }): void;
  /** The layer on every other page too, at the same place. */
  everywhere(id: string, newId: () => string): void;
  /** It was just put there and no finger has moved it. */
  isFresh(id: string): boolean;

  /**
   * Changes the picture of the page itself (words taken off, others written), one job after the other,
   * each one an undo step. `then` runs in the same update that shows the new picture.
   */
  paint(job: PaintJob, then: (r: Painted) => void): void;
  /** Jobs that are not done yet. "Undo" stops them, `save` waits for them. */
  painting: boolean;
  /** What is written on a page as it is now, with its lines; null: nothing, or nobody can read it. */
  textOf(key: string): Promise<PageOcr | null>;

  /** What was in the picture of a page lies over it from now on (`lifted`). */
  lift(key: string, image: PagePicture, layers: readonly Layer[]): void;

  undo: (() => void) | null;
  redo: (() => void) | null;
  dirty: boolean;

  /** An edit of this document that was cut off: it waits for `resume`. */
  left: EditNote | null;
  resume(): void;
  /** Takes everything off that was put on the pages, `resume` included. */
  startOver(): void;
  /** What belongs to the answers of a form and is found again with them. */
  aside: { current: FormAside | undefined };
  /** The edit ends without being saved. `later`: it is kept, false if it can't be. */
  end(later: boolean): boolean;
  /** How many changes were stored; 0: everything is as it was. */
  save(onProgress: (done: number, total: number) => void, form?: FormSave): Promise<number>;
}

/** A PDF form: some of the layers are answers, which go into the fields of the file and not onto the page. */
export interface FormSave {
  /** False: they are what the file has already. */
  write(): Promise<boolean>;
  isAnswer(l: Layer): boolean;
}

const SELECT = defaultTool("select");

/** `undefined`: loading. `null`: the document can't be opened (`onError` was told why). */
export function useEditor(of: { docId: string; kind: EditKind }, first: string | undefined, title: string, date: string, visible: () => PageArea | null, onError: (e: unknown) => void, onOutdated: () => void): Editor | null | undefined {
  const { docId } = of;
  const [order, setOrder] = useState<readonly string[] | null | undefined>(undefined);
  const [state, setState] = useState<EditState>(() => startEdit([]));
  const [key, setKey] = useState<string | null>(null);
  const [tool, setTool] = useState<StageTool>(SELECT);
  const [selected, setSelected] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  // Several events can come before the next render: they build on each other through these.
  const latest = useRef(state);
  latest.current = state;
  const writing = useRef(typing);
  writing.current = typing;
  /** Put there by the app and not moved by a finger yet. Text like that grows from its middle. */
  const fresh = useRef<string | null>(null);
  const opened = useRef<DocState | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const stop = useRef(new AbortController());
  const [jobs, setJobs] = useState(0);
  /** Pages of a PDF as sharp as print needs, and what is written on pages: both take a while. */
  const sharp = useRef(new Map<string, PagePicture>());
  const texts = useRef(new Map<string, Promise<PageOcr | null>>());
  /** The pages as they were opened, for the note of this edit. */
  const marks = useRef<Marks>({});
  const [left, setLeft] = useState<EditNote | null>(null);
  const aside = useRef<FormAside | undefined>(undefined);
  /** Saved, or thrown away: nothing is written down any more. */
  const over = useRef(false);
  const here = useRef(key);
  here.current = key;
  const asNote = () => (over.current ? null : noteOf(latest.current, marks.current, { ...of, at: new Date().toISOString(), page: here.current ?? "", ...(aside.current ? { aside: aside.current } : {}) }));

  useEffect(
    () => () => {
      stop.current.abort();
      flushEdits();
    },
    [],
  );
  useEffect(() => {
    let open = true;
    docs.state(docId).then(
      (s: DocState) => {
        if (!open) return;
        opened.current = s;
        marks.current = marksOf(s);
        const note = leftEdit(of);
        if (note && stillFits(note, marks.current)) setLeft(note);
        else if (note) onOutdated();
        setState(
          startEdit(
            s.pages.map((p) => {
              const path = p.base ?? p.image;
              return { key: p.key, image: { uri: path ? docs.uri(path) : "", width: p.width, height: p.height }, layers: p.layers, assets: Object.fromEntries(Object.entries(p.assets).map(([k, v]) => [k, docs.uri(v)])) };
            }),
          ),
        );
        setOrder(s.pages.map((p) => p.key));
        setKey(s.pages.some((p) => p.key === first) ? (first as string) : (s.pages[0]?.key ?? null));
      },
      (e: unknown) => {
        if (!open) return;
        setOrder(null);
        onError(e);
      },
    );
    return () => {
      open = false;
    };
  }, [docId]);

  useEffect(() => {
    // (One that waits stays as it is until it was taken up.)
    if (!order || left || over.current) return;
    noteEdit(of, asNote);
  }, [state]);

  const page = key ? state.draft[key] : undefined;
  const blank = page?.image.uri === "";
  useEffect(() => {
    if (!key || !blank) return;
    let open = true;
    docs.ensurePageImage(docId, key).then((r) => open && setState((s) => drawn(s, key, { uri: r.uri, width: r.width, height: r.height })), onError);
    return () => {
      open = false;
    };
  }, [key, blank]);

  if (order === null) return null;
  if (!order || !key || !page) return undefined;
  const index = order.indexOf(key);
  const text = layerOf(page, typing);

  const put = (next: EditState) => {
    if (next === latest.current) return;
    latest.current = next;
    setState(next);
  };
  const apply = (fn: (p: PageDraft) => PageDraft, opts: { all?: boolean; tag?: string } = {}) => put(changed(latest.current, key, opts.all ? order : [key], fn, opts.tag));
  const show = (r: { state: EditState; page: string } | null) => {
    if (!r) return;
    put(r.state);
    setKey(r.page);
    setSelected(null);
    writing.current = null;
    setTyping(null);
  };
  /** Typing ends: an empty text goes, and the next change is a new step. */
  const stopTyping = () => {
    const id = writing.current;
    if (id && isEmptyText(layerOf(latest.current.draft[key], id))) {
      apply((p) => dropLayer(p, id), { tag: `text:${id}` });
      setSelected((s) => (s === id ? null : s));
    }
    put(settle(latest.current));
    writing.current = null;
    setTyping(null);
  };
  /** The picture a job starts from. */
  const source = async (k: string, signal: AbortSignal): Promise<PagePicture> => {
    const p = latest.current.draft[k]!;
    const was = opened.current?.pages.find((x) => x.key === k);
    if (!was || p.text !== undefined) return p.image;
    let first = sharp.current.get(k);
    if (!first) {
      const { uri, width, height } = await pictureOf(docId, opened.current!, was, signal);
      sharp.current.set(k, (first = { uri, width, height }));
    }
    return first;
  };
  const paint = (job: PaintJob, then: (r: Painted) => void) => {
    const { signal } = stop.current;
    setJobs((n) => n + 1);
    queue.current = queue.current.then(async () => {
      let r: Painted = { end: "stopped" };
      try {
        if (!signal.aborted) {
          const from = latest.current.draft[key]!.image.uri;
          const made = await job(await source(key, signal), signal);
          if (!signal.aborted) {
            if (made) put(repaint(latest.current, key, from, made.image, made.text));
            r = { end: made ? "done" : "same" };
          }
        }
      } catch (error) {
        if (!signal.aborted && !isCancelled(error)) r = { end: "failed", error };
      }
      setJobs((n) => n - 1);
      then(r);
    });
  };
  const startTyping = (id: string) => {
    if (writing.current && writing.current !== id) stopTyping();
    writing.current = id;
    setSelected(id);
    setTyping(id);
  };

  return {
    docId,
    page,
    keys: order,
    pages: order.map((k) => state.draft[k]!),
    index,
    total: order.length,
    info: { title, date, page: index + 1, pages: order.length },
    go(i) {
      const to = order[i];
      if (!to || to === key) return;
      stopTyping();
      setSelected(null);
      setKey(to);
    },
    tool,
    setTool,
    selected: layerOf(page, selected),
    select(id) {
      if (id !== writing.current) stopTyping();
      setSelected(id);
    },
    typing: text?.kind === "text" ? text : null,
    type: (id) => (id === null ? stopTyping() : startTyping(id)),
    words(value) {
      const id = writing.current;
      if (!id) return;
      const area = fresh.current === id ? visible() : null;
      apply((p) => patchLayer(p, id, (l) => (l.kind === "text" ? withText(l, value, area ?? undefined) : l)), { tag: `text:${id}` });
    },
    change: apply,
    patch: (id, fn, tag) => apply((p) => patchLayer(p, id, fn), tag !== undefined ? { tag } : {}),
    layers(layers) {
      fresh.current = null;
      apply((p) => ({ ...p, layers }));
    },
    settle: () => put(settle(latest.current)),
    place(l, opts = {}) {
      stopTyping();
      const area = visible();
      const to = opts.here || !area ? l : placeLayer(l, area, latest.current.draft[key]!.layers);
      const empty = to.kind === "text" && to.text === "";
      if (!opts.here) fresh.current = to.id;
      apply((p) => putLayer(p, to, opts.asset), empty ? { tag: `text:${to.id}` } : {});
      if (empty) startTyping(to.id);
      else if (to.kind !== "watermark" && to.kind !== "margin") setSelected(to.id);
    },
    everywhere(id, newId) {
      const l = layerOf(latest.current.draft[key], id);
      if (!l) return;
      const asset = l.kind === "image" ? { key: l.asset, uri: latest.current.draft[key]!.assets[l.asset] ?? "" } : undefined;
      apply((p) => (p.key === key ? p : copyOnto(p, l, newId(), asset)), { all: true });
    },
    isFresh: (id) => fresh.current === id,
    paint,
    painting: jobs > 0,
    textOf(k) {
      const p = latest.current.draft[k];
      if (!p || p.text) return Promise.resolve(p?.text ?? null);
      const id = p.text === null ? p.image.uri : k;
      let text = texts.current.get(id);
      if (!text) {
        const { image } = p;
        text = (p.text === null ? readPicture(image.uri) : docs.pageText(docId, k)).then((o) => o && withLayout(o, image));
        texts.current.set(id, text);
        text.catch(() => texts.current.delete(id));
      }
      return text;
    },
    lift: (k, image, layers) => put(lifted(latest.current, k, image, layers)),
    undo:
      jobs > 0
        ? () => {
            // What is still being done is taken back by not doing it.
            stop.current.abort();
            stop.current = new AbortController();
          }
        : state.past.length > 0
          ? () => show(undo(latest.current))
          : null,
    redo: state.future.length > 0 && jobs === 0 ? () => show(redo(latest.current)) : null,
    dirty: jobs > 0 || (state.past.length > 0 && changedKeys(state).length > 0),
    left,
    resume() {
      if (!left) return;
      const to = order.includes(left.page) ? left.page : key;
      put(resumed(latest.current, left, marks.current, to));
      setKey(to);
      setLeft(null);
    },
    startOver: () => show(fromTheStart(latest.current)),
    aside,
    end(later) {
      if (later) {
        stopTyping();
        noteEdit(of, asNote);
        return flushEdits();
      }
      over.current = true;
      dropEdit(of);
      return true;
    },
    async save(onProgress, form) {
      stopTyping();
      await queue.current;
      const s = latest.current;
      const keys = changedKeys(s);
      if (keys.length === 0) return 0;
      onProgress(0, keys.length);
      const onPage = (l: Layer) => !form?.isAnswer(l);
      let stored = 0;
      await docs.beginEdit(docId, { reason: "edited" });
      try {
        if (await form?.write()) stored++;
        for (const [i, k] of keys.entries()) {
          const now = s.draft[k]!;
          const was = s.start[k]!;
          const painted = now.image.uri !== was.image.uri;
          if (painted) await docs.replaceImage(docId, k, { ...now.image, keepLayers: true, ocr: now.text ?? null });
          const layers = now.layers.filter(onPage);
          const moved = now.layers !== was.layers && !(form && JSON.stringify(layers) === JSON.stringify(was.layers.filter(onPage)));
          if (moved) {
            // Only the pictures that are still used.
            const used = new Set(layers.flatMap((l) => (l.kind === "image" ? [l.asset] : [])));
            await docs.setLayers(docId, k, { layers, assets: Object.fromEntries(Object.entries(now.assets).filter(([a]) => used.has(a))) });
          }
          if (painted || moved) stored++;
          onProgress(i + 1, keys.length);
        }
      } finally {
        await docs.endEdit(docId);
      }
      over.current = true;
      dropEdit(of);
      return stored;
    },
  };
}
