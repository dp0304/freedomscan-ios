/** How a stored page was made from its photo, and how to make it again: to edit it, or to read it. */
import type { AutoFixId, FilterMode } from "@freedomscan/imaging";
import { ANALYSIS_MAX_SIDE, denormQuad, normQuad } from "../pipeline/plan.ts";
import { DEFAULT_SESSION_OPTIONS, type SessionPage } from "../session.ts";
import type { StoredSessionPage } from "./docs-api.ts";
import type { PageRender, PageState } from "./pages.ts";

/** What has to be remembered of a session page to make it again. */
export function renderOf(input: StoredSessionPage, variant: PageRender["variant"] = "main"): PageRender {
  const { page, mode, options } = input;
  return {
    mode,
    options,
    quad: normQuad(page.quad, page.sourceWidth, page.sourceHeight),
    aspect: page.aspect,
    captureId: page.captureId,
    part: page.part,
    filter: page.filter,
    rotation: page.rotation,
    autoFix: page.autoFix,
    fixes: page.fixes,
    ...(page.flatten ? { flatten: page.flatten } : {}),
    adjust: page.adjust,
    strokes: page.strokes,
    customsKind: page.customsKind,
    found: page.found,
    variant,
  };
}

/** The stored page as a page of a capture session. A page without a photo is made from its own picture. `uri`: of a library file. */
export function sessionOf(page: PageState, uri: (file: string) => string): StoredSessionPage {
  const r = page.render && page.photo ? page.render : null;
  const picture = page.base ?? page.image;
  const photo = page.photo ?? { file: picture, width: page.width, height: page.height };
  const k = Math.min(1, ANALYSIS_MAX_SIDE / Math.max(photo.width, photo.height));
  const sourceWidth = Math.max(1, Math.round(photo.width * k));
  const sourceHeight = Math.max(1, Math.round(photo.height * k));
  const edges: PageRender["quad"] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const session: SessionPage = {
    id: page.key,
    captureId: r?.captureId ?? page.key,
    part: r?.part ?? null,
    sourceUri: uri(photo.file),
    sourceWidth,
    sourceHeight,
    fullUri: uri(photo.file),
    fullWidth: photo.width,
    fullHeight: photo.height,
    quad: denormQuad(r?.quad ?? edges, sourceWidth, sourceHeight),
    aspect: r?.aspect ?? photo.width / photo.height,
    detected: r !== null,
    filter: r?.filter ?? "original",
    rotation: r?.rotation ?? 0,
    autoFix: r?.autoFix ?? false,
    fixes: r?.fixes ?? null,
    ...(r?.flatten ? { flatten: r.flatten } : {}),
    adjust: r?.adjust ?? { brightness: 0, contrast: 0, sharpness: 0 },
    strokes: r?.strokes ?? [],
    customsKind: r?.customsKind ?? "auto",
    found: r?.found ?? null,
    outputUri: uri(picture),
    outputWidth: page.width,
    outputHeight: page.height,
    thumbUri: uri(page.thumb),
    blankUri: r?.variant === "blank" ? uri(picture) : null,
    blankThumbUri: r?.variant === "blank" ? uri(page.thumb) : null,
    full: null,
    status: "ready",
  };
  const options = r ? { ...r.options, examView: r.variant === "blank" ? ("blank" as const) : ("original" as const) } : DEFAULT_SESSION_OPTIONS;
  return { mode: r?.mode ?? "document", options, page: session };
}

/** Looks that take something off the page. It must not come back as text: in the PDF everybody could read it. */
const TAKES_OFF: ReadonlySet<FilterMode> = new Set<FilterMode>(["no_handwriting", "no_watermark"]);
/** Nothing is lost in these: the picture itself is as good to read. */
const GENTLE: ReadonlySet<FilterMode> = new Set<FilterMode>(["original", "no_shadow"]);

/** Repairs a reader needs as well: letters of the back would be read, and a screen's pattern hides some. */
const FOR_READING: ReadonlySet<AutoFixId> = new Set<AutoFixId>(["show_through", "moire"]);

/**
 * The same page once more, for the reader instead of the eye: cut out and laid flat, in the photo's
 * own colours. Every look costs a little small print, taking off the shadows too; on photos the copy
 * is read with a third fewer mistakes than the page people see. Null when the picture is just as good,
 * or shows something its photo doesn't: pixels were edited, handwriting or a mark was taken off.
 */
export function readingCopyOf(page: PageState, uri: (file: string) => string): StoredSessionPage | null {
  const r = page.render;
  if (!r || !page.photo || page.touched || r.variant === "blank" || TAKES_OFF.has(r.filter)) return null;
  const { brightness, contrast, sharpness } = r.adjust;
  if (GENTLE.has(r.filter) && !brightness && !contrast && !sharpness) return null;
  const s = sessionOf(page, uri);
  return {
    mode: s.mode,
    // An exam paper as it was written on: the empty one isn't needed.
    options: { ...s.options, handwriting: "keep", examView: "original" },
    page: {
      ...s.page,
      id: `${page.key}-read`,
      filter: "original",
      forReading: true,
      fixes: (r.fixes ?? []).filter((f) => FOR_READING.has(f)),
      adjust: { brightness: 0, contrast: 0, sharpness: 0 },
      strokes: [],
    },
  };
}

/** Words are kept as fractions of the stored picture: a copy cut in another way would put them in the wrong place. */
export const sameCut = (copy: { width: number; height: number }, page: Pick<PageState, "width" | "height">): boolean =>
  Math.abs((copy.width * page.height) / Math.max(1, copy.height * page.width) - 1) < 0.01;
