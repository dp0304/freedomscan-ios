/**
 * Pages that were photographed sideways or upside down are turned by their text. It happens in the
 * background right after a picture was taken; only saving waits for it. What the user turned stays.
 */
import type { CaptureMode } from "@freedomscan/schema";
import { textTurns } from "../lib/pipeline/plan.ts";
import { sessionStore, type SessionPage } from "../lib/session.ts";
import { editPages } from "../ui/capture/session-edits.ts";
import { engine } from "./engine/index.ts";
import { isAvailable } from "./inference.ts";
import { scriptsHere } from "./script-models.ts";

/** Clockwise turn that makes a page upright; 0 when it is, or when its text does not tell. */
async function turnOf(page: SessionPage): Promise<SessionPage["rotation"]> {
  if (!page.outputUri || page.outputWidth === 0) return 0;
  const { rotation } = await engine.call("text.turn", { uri: page.outputUri, width: page.outputWidth, height: page.outputHeight, scripts: scriptsHere() }, { lane: "bg" });
  return rotation;
}

/** Whether a page still waits for a look at its text. */
const undecided = (p: SessionPage | undefined): p is SessionPage => p !== undefined && p.upright === undefined && p.rotation === 0 && !p.found?.mrz;

/** New pages that belong to no session, turned before they are drawn in full. */
export async function turnUpright(pages: SessionPage[], mode: CaptureMode): Promise<SessionPage[]> {
  if (!isAvailable || !textTurns(mode)) return pages;
  return Promise.all(pages.map(async (p) => (undecided(p) ? { ...p, rotation: await turnOf(p).catch(() => 0 as const), upright: "auto" as const } : p)));
}

const pageOf = (session: string, id: string): SessionPage | undefined => {
  const s = sessionStore.get();
  return s?.id === session ? s.pages.find((p) => p.id === id) : undefined;
};

async function check(session: string, id: string): Promise<void> {
  const page = pageOf(session, id);
  if (!undecided(page)) return;
  const rotation = await turnOf(page).catch(() => 0 as const);
  // The user was faster.
  if (!undecided(pageOf(session, id))) return;
  if (rotation === 0) sessionStore.updatePage(id, { upright: "ok" });
  else await editPages([id], () => ({ rotation, upright: "auto" }));
}

let queue: Promise<void> = Promise.resolve();
const queued = new Set<string>();

function look(): void {
  const s = sessionStore.get();
  if (!s) return queued.clear();
  if (!textTurns(s.mode)) return;
  for (const p of s.pages) {
    // (Unsure corners are looked at by the user first, in the corner editor.)
    if (p.status !== "ready" || p.cornersUncertain || !undecided(p) || queued.has(p.id)) continue;
    queued.add(p.id);
    queue = queue.then(() => check(s.id, p.id)).catch(() => undefined);
  }
}
if (isAvailable) sessionStore.subscribe(look);

/** Resolves when every page of the session stands upright, at the latest after `ms`. */
export function uprightSettled(ms = 8000): Promise<void> {
  return Promise.race([queue, new Promise<void>((r) => setTimeout(r, ms))]);
}
