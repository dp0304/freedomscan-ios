/**
 * Pages of a document while things are put on them: layers over each page's picture, with undo.
 * Pure and immutable; the screen is app/doc/[id]/edit.tsx.
 */
import type { Layer, MarginLayer, PageCorner, TextLayer, WatermarkLayer } from "@freedomscan/studio/types";
import type { PageOcr } from "./library/pages.ts";

export interface PagePicture {
  uri: string;
  width: number;
  height: number;
}

export interface PageDraft {
  key: string;
  /** The page without its layers. `uri` is empty while a PDF page was not drawn yet. */
  image: PagePicture;
  /**
   * What is written on `image` once its pixels were changed; null: it has to be read again. Absent
   * while the page is the one that was opened: the document knows what is on that.
   */
  text?: PageOcr | null;
  layers: Layer[];
  /** Asset key of a layer → file uri. */
  assets: Record<string, string>;
}

export type Draft = Readonly<Record<string, PageDraft>>;

interface Step {
  /** Before the change. */
  draft: Draft;
  /** Page to show when it is taken back. */
  page: string;
  /** Changes of the same thing that follow each other (typing, a slider) are one step. */
  tag?: string;
}

export interface EditState {
  start: Draft;
  draft: Draft;
  past: readonly Step[];
  future: readonly Step[];
}

const MAX_STEPS = 80;

export function startEdit(pages: readonly PageDraft[]): EditState {
  const draft = Object.fromEntries(pages.map((p) => [p.key, p]));
  return { start: draft, draft, past: [], future: [] };
}

/** Changes the pages `keys`; `at` is the page the user is on. Nothing changed: the same state comes back. */
export function change(s: EditState, at: string, keys: readonly string[], fn: (p: PageDraft) => PageDraft, tag?: string): EditState {
  let draft: Record<string, PageDraft> | null = null;
  for (const key of keys) {
    const p = s.draft[key];
    if (!p) continue;
    const next = fn(p);
    if (next !== p) (draft ??= { ...s.draft })[key] = next;
  }
  if (!draft) return s;
  const last = s.past[s.past.length - 1];
  const joins = tag !== undefined && last?.tag === tag;
  return { ...s, draft, past: joins ? s.past : [...s.past.slice(-(MAX_STEPS - 1)), { draft: s.draft, page: at, ...(tag !== undefined ? { tag } : {}) }], future: [] };
}

/** Another picture for a page, made from the picture `from`. When the page has moved on since then, nothing happens. */
export const repaint = (s: EditState, key: string, from: string, image: PagePicture, text: PageOcr | null): EditState => (s.draft[key]?.image.uri === from ? change(s, key, [key], (p) => ({ ...p, image, text })) : s);

/** The next change starts a new step, even of the same thing. A step that came to nothing goes (typing that was given up). */
export function settle(s: EditState): EditState {
  const last = s.past[s.past.length - 1];
  if (last?.tag === undefined) return s;
  if (Object.keys(s.draft).every((k) => same(s.draft[k]!, last.draft[k]!))) return { ...s, draft: last.draft, past: s.past.slice(0, -1) };
  return { ...s, past: [...s.past.slice(0, -1), { draft: last.draft, page: last.page }] };
}

function step(s: EditState, back: boolean): { state: EditState; page: string } | null {
  const from = back ? s.past : s.future;
  const last = from[from.length - 1];
  if (!last) return null;
  const here: Step = { draft: s.draft, page: last.page };
  return {
    state: { ...s, draft: last.draft, past: back ? s.past.slice(0, -1) : [...s.past, here], future: back ? [...s.future, here] : s.future.slice(0, -1) },
    page: last.page,
  };
}
export const undo = (s: EditState) => step(s, true);
export const redo = (s: EditState) => step(s, false);

/** The picture of a page that had none yet. It is no change: every step gets it. */
export function drawn(s: EditState, key: string, image: PagePicture): EditState {
  const put = (d: Draft): Draft => (d[key]?.image.uri === "" ? { ...d, [key]: { ...d[key]!, image } } : d);
  const all = (steps: readonly Step[]) => steps.map((x) => ({ ...x, draft: put(x.draft) }));
  return { start: put(s.start), draft: put(s.draft), past: all(s.past), future: all(s.future) };
}

/** What stood on a page already and was only now taken off its picture, as layers over it (the answers in a PDF form). It is no change: every step gets it. */
export function lifted(s: EditState, key: string, image: PagePicture, layers: readonly Layer[]): EditState {
  const put = (d: Draft): Draft => (d[key] ? { ...d, [key]: { ...d[key]!, image, layers: [...layers, ...d[key]!.layers] } } : d);
  const all = (steps: readonly Step[]) => steps.map((x) => ({ ...x, draft: put(x.draft) }));
  return { start: put(s.start), draft: put(s.draft), past: all(s.past), future: all(s.future) };
}

const same = (a: PageDraft, b: PageDraft) => a === b || (a.image.uri === b.image.uri && a.layers.length === b.layers.length && JSON.stringify([a.layers, a.assets]) === JSON.stringify([b.layers, b.assets]));

export const changedKeys = (s: EditState): string[] => Object.keys(s.draft).filter((k) => !same(s.draft[k]!, s.start[k]!));

// ---------------------------------------------------------------------------------------------
// Layers of a page
// ---------------------------------------------------------------------------------------------

export const layerOf = (p: PageDraft | undefined, id: string | null): Layer | null => p?.layers.find((l) => l.id === id) ?? null;

export function putLayer(p: PageDraft, layer: Layer, asset?: { key: string; uri: string }): PageDraft {
  const at = p.layers.findIndex((l) => l.id === layer.id);
  // A watermark lies under everything the user puts on the page.
  const layers = at >= 0 ? p.layers.map((l, i) => (i === at ? layer : l)) : layer.kind === "watermark" ? [layer, ...p.layers] : [...p.layers, layer];
  return { ...p, layers, ...(asset ? { assets: { ...p.assets, [asset.key]: asset.uri } } : {}) };
}

export function patchLayer(p: PageDraft, id: string, patch: (l: Layer) => Layer): PageDraft {
  const layers = p.layers.map((l) => (l.id === id ? patch(l) : l));
  return layers.some((l, i) => l !== p.layers[i]) ? { ...p, layers } : p;
}

export const dropLayer = (p: PageDraft, id: string): PageDraft => (p.layers.some((l) => l.id === id) ? { ...p, layers: p.layers.filter((l) => l.id !== id) } : p);

export const watermarkOf = (p: PageDraft | undefined): WatermarkLayer | null => p?.layers.find((l): l is WatermarkLayer => l.kind === "watermark") ?? null;

export function withWatermark(p: PageDraft, w: WatermarkLayer | null): PageDraft {
  const had = watermarkOf(p);
  if (!had && !w) return p;
  const rest = p.layers.filter((l) => l.kind !== "watermark");
  return { ...p, layers: w ? [{ ...w, id: had?.id ?? w.id }, ...rest] : rest };
}

/** What stands in a margin: one of each per page. */
export type MarginKind = "title" | "number" | "date";
const TOKEN: Record<MarginKind, string> = { title: "{title}", number: "{page}", date: "{date}" };
export const marginKind = (l: Layer): MarginKind | null => (l.kind !== "margin" ? null : l.text.includes(TOKEN.number) ? "number" : l.text.includes(TOKEN.date) ? "date" : "title");
export const marginOf = (p: PageDraft | undefined, kind: MarginKind): MarginLayer | null => (p?.layers.find((l) => marginKind(l) === kind) as MarginLayer | undefined) ?? null;

export function withMargin(p: PageDraft, kind: MarginKind, m: MarginLayer | null): PageDraft {
  const had = marginOf(p, kind);
  if (!had && !m) return p;
  if (had && m) return patchLayer(p, had.id, () => ({ ...m, id: had.id }));
  return { ...p, layers: m ? [...p.layers, m] : p.layers.filter((l) => l !== had) };
}

/** A free place for something in a margin: where nothing else stands yet. */
export function freeCorner(p: PageDraft | undefined, want: PageCorner): PageCorner {
  const taken = new Set((p?.layers ?? []).flatMap((l) => (l.kind === "margin" ? [l.at] : [])));
  const row = want.startsWith("top") ? (["top-left", "top-center", "top-right"] as const) : (["bottom-center", "bottom-right", "bottom-left"] as const);
  return [want, ...row].find((at) => !taken.has(at)) ?? want;
}

/** An empty text is no layer: typing was given up. */
export const isEmptyText = (l: Layer | null): boolean => l?.kind === "text" && (l as TextLayer).text.trim() === "";

/** The same layer on other pages: a new id each, moved up where a page is shorter. */
export function copyOnto(p: PageDraft, layer: Layer, id: string, asset?: { key: string; uri: string }): PageDraft {
  const high = (1000 * p.image.height) / Math.max(1, p.image.width);
  const l: Layer = "cy" in layer ? { ...layer, id, cy: Math.min(layer.cy, high - layer.h / 2) } : { ...layer, id };
  return putLayer(p, l, asset);
}
