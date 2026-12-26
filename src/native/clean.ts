/** Handwriting off stored pages: which picture to start from, and the cleaned pages for the library. */
import type { DocState, NewPage, PageState } from "../lib/library/pages.ts";
import { NO_ADJUST } from "../lib/pipeline/page-edits.ts";
import type { NormStroke } from "../lib/pipeline/plan.ts";
import type { CleanCall } from "../../engine/src/tasks/clean.ts";
import { INK_KINDS, type InkKind } from "../lib/pictures/ink-kinds.ts";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";

export interface PageSource {
  uri: string;
  width: number;
  height: number;
}

/**
 * The pages with their handwriting: of a document that is a blank paper already, the version before
 * it. `older`: the number of that version.
 */
export async function writtenPages(docId: string, state: DocState): Promise<{ pages: PageState[]; older: number | null }> {
  // Made from the photo: the writing is still there, whatever the page shows.
  if (state.pages.every((p) => p.photo && p.render)) return { pages: state.pages, older: null };
  const versions = await docs.versions(docId).catch(() => []);
  const now = versions.find((v) => v.current);
  if (now?.label !== "blank") return { pages: state.pages, older: null };
  const before = versions.filter((v) => v.number < now.number && v.label !== "blank").sort((a, b) => b.number - a.number)[0];
  const old = before ? await docs.versionState(docId, before.number).catch(() => null) : null;
  return before && old && old.pages.length === state.pages.length ? { pages: old.pages, older: before.number } : { pages: state.pages, older: null };
}

/**
 * The page's picture in natural colours, with everything that was written on it. Filters make print
 * and paper clearer, and pencil as black as print: the photo still knows the difference.
 */
export async function writtenPicture(docId: string, page: PageState, older: number | null, signal?: AbortSignal): Promise<PageSource> {
  const r = page.render;
  if (page.photo && r && !page.touched && (r.variant === "blank" || r.filter !== "original" || r.autoFix)) {
    const s = await docs.sessionPage(docId, page.key, older ?? undefined);
    if (s) {
      // No fixes to the colours, but flat if the page was made flat.
      const plain = { ...s.page, filter: "original" as const, fixes: [], adjust: NO_ADJUST, strokes: [], full: null, blankUri: null, blankThumbUri: null };
      const res = await engine.call("capture.full", { mode: s.mode, options: { ...s.options, handwriting: "keep", examView: "original" }, pages: [plain] }, { signal });
      const full = res.pages[0]?.full;
      if (full) return { uri: full.uri, width: full.width, height: full.height };
    }
  }
  const file = page.base ?? page.image;
  if (file) return { uri: docs.uri(file), width: page.width, height: page.height };
  return docs.ensurePageImage(docId, page.key);
}

const assetsOf = (page: PageState): Record<string, string> => Object.fromEntries(Object.entries(page.assets).map(([k, v]) => [k, docs.uri(v)]));

/** Every page at full size without the chosen ink. Signatures and texts laid over a page stay on it. */
export async function cleanedPages(
  docId: string,
  pages: readonly PageState[],
  older: number | null,
  what: Pick<CleanCall, "remove">,
  strokes: Readonly<Record<string, NormStroke[]>>,
  o: { signal: AbortSignal; onPage: (done: number) => void; sources: Map<string, PageSource> },
): Promise<NewPage[]> {
  const out: NewPage[] = [];
  for (const [i, page] of pages.entries()) {
    if (o.signal.aborted) break;
    o.onPage(i);
    const from = o.sources.get(page.key) ?? (await writtenPicture(docId, page, older, o.signal));
    const mine = strokes[page.key] ?? [];
    const r = await engine.call("clean.page", { uri: from.uri, ...what, strokes: mine }, { lane: "bg", signal: o.signal });
    const changed = mine.length > 0 || INK_KINDS.some((k: InkKind) => r.found[k] && r.removed[k]);
    const layers = { ...(page.layers.length > 0 ? { layers: page.layers, assets: assetsOf(page) } : {}) };
    // Nothing to take off: the page keeps the look it had.
    const file = page.render?.variant === "blank" ? "" : (page.base ?? page.image);
    const same = file ? { uri: docs.uri(file), width: page.width, height: page.height } : from;
    const { uri, width, height, thumbUri } = changed ? r : { ...same, thumbUri: undefined };
    out.push({ uri, width, height, dpi: Math.round((page.dpi * width) / Math.max(1, page.width)), ...(thumbUri ? { thumbUri } : {}), ...layers });
  }
  o.onPage(pages.length);
  return out;
}
