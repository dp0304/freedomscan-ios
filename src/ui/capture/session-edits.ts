/** Changing the pages of the running capture session: every change draws the page again. */
import type { Quad } from "@freedomscan/imaging";
import { sameCorners, toCorners } from "../../lib/crop.ts";
import { pageAspect } from "../../lib/pipeline/page-edits.ts";
import { captureParts, sessionStore, type SessionPage } from "../../lib/session.ts";
import { byCapture, forgetPage, renderPreview, resplitCapture } from "../../native/capture.ts";

const newest = new Map<string, number>();

/**
 * Changes pages and draws them again, in the order given. A page that is changed again meanwhile
 * keeps the newer request; a page that was deleted is left alone.
 */
export async function editPages(ids: readonly string[], patch: (p: SessionPage) => Partial<SessionPage> = () => ({})): Promise<void> {
  const turn = new Map<string, number>();
  for (const id of ids) {
    const cur = sessionStore.get()?.pages.find((p) => p.id === id);
    if (!cur) continue;
    const n = (newest.get(id) ?? 0) + 1;
    newest.set(id, n);
    turn.set(id, n);
    sessionStore.updatePage(id, { ...patch(cur), status: "processing" });
  }
  for (const [id, n] of turn) {
    if (newest.get(id) !== n) continue;
    const s = sessionStore.get();
    const cur = s?.pages.find((p) => p.id === id);
    if (!s || !cur) continue;
    // The picture of the page in hand counts, not the one a slower earlier request brings back.
    let next: SessionPage | undefined;
    try {
      [next] = await renderPreview(s.mode, s.options, [cur]);
    } catch (e) {
      next = { ...cur, status: "error", error: e instanceof Error ? e.message : String(e) };
    }
    if (next && newest.get(id) === n && sessionStore.get()?.pages.some((p) => p.id === id)) sessionStore.replacePage(id, next);
  }
}

/**
 * What new corners change on a page: it is measured again, and what was found on the old piece of
 * the photo (mode findings, fixes, brush strokes) is looked for again.
 */
export function withCorners(p: SessionPage, quad: Quad, rotation: SessionPage["rotation"]): SessionPage {
  const moved = !sameCorners(toCorners(quad), toCorners(p.quad));
  return {
    ...p,
    quad,
    rotation,
    ...(rotation !== p.rotation ? { upright: "user" as const } : {}),
    ...(moved ? { aspect: pageAspect(quad, p.sourceWidth, p.sourceHeight), found: null, fixes: null, strokes: [] } : {}),
    full: null,
    cornersUncertain: false,
    status: "processing",
  };
}

/** New corners for the photo a page comes from: both halves of a book spread get them. */
export async function applyCorners(pageId: string, quad: Quad, rotation: SessionPage["rotation"]): Promise<void> {
  const s = sessionStore.get();
  const page = s?.pages.find((p) => p.id === pageId);
  if (!s || !page) return;
  if (sameCorners(toCorners(quad), toCorners(page.quad)) && rotation === page.rotation) {
    for (const p of captureParts(s, page.captureId)) sessionStore.updatePage(p.id, { cornersUncertain: false });
    return;
  }
  const parts = captureParts(s, page.captureId).map((p) => withCorners(p, quad, p.id === pageId ? rotation : p.rotation));
  const turn = new Map(parts.map((p) => [p.id, (newest.get(p.id) ?? 0) + 1]));
  for (const p of parts) {
    newest.set(p.id, turn.get(p.id)!);
    forgetPage(p.id);
    sessionStore.updatePage(p.id, p);
  }
  let next: SessionPage[];
  try {
    next = await renderPreview(s.mode, s.options, parts);
  } catch (e) {
    next = parts.map((p) => ({ ...p, status: "error" as const, error: e instanceof Error ? e.message : String(e) }));
  }
  if (parts.every((p) => newest.get(p.id) === turn.get(p.id)) && sessionStore.get()?.pages.some((p) => p.captureId === page.captureId)) sessionStore.replaceCapture(page.captureId, next);
}

export const allPageIds = (): string[] => (sessionStore.get()?.pages ?? []).map((p) => p.id);

/** One or two pages per photo of a book. Returns the page to show for the capture that was in view. */
export async function splitBook(split: boolean, current: string | undefined): Promise<string | null> {
  sessionStore.setOptions({ bookSplit: split });
  let show: string | null = null;
  for (const parts of byCapture(sessionStore.get()?.pages ?? [])) {
    const capture = parts[0]!.captureId;
    for (const p of parts) sessionStore.updatePage(p.id, { status: "processing" });
    const s = sessionStore.get();
    if (!s || captureParts(s, capture).length === 0) continue;
    const made = await resplitCapture(s, capture, split);
    sessionStore.replaceCapture(capture, made);
    if (capture === current && made[0]) show = made[0].id;
  }
  return show;
}

/** Waits until every page of the session is drawn. */
export function pagesDrawn(): Promise<void> {
  const busy = () => (sessionStore.get()?.pages ?? []).some((p) => p.status === "processing");
  return new Promise((resolve) => {
    if (!busy()) {
      resolve();
      return;
    }
    const stop = sessionStore.subscribe(() => {
      if (busy()) return;
      stop();
      resolve();
    });
  });
}
