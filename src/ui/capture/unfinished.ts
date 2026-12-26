/** Leaving a scan before it is saved, and going on with it later. */
import { router } from "expo-router";
import { sessionStore } from "../../lib/session.ts";
import { forgetAllPages } from "../../native/capture.ts";
import { unfinished } from "../../native/unfinished.ts";
import type { AppContextValue } from "../../state/app.tsx";
import { ask } from "../ask.tsx";
import { toast } from "../toast.tsx";
import { editPages } from "./session-edits.ts";

/** Back into the review with a scan; pages that were not drawn yet are drawn. */
export async function continueScan({ library }: Pick<AppContextValue, "library">, id: string): Promise<void> {
  const target = unfinished.list().find((s) => s.id === id)?.addTo?.docId;
  // The document it was meant for may be gone by now: then it becomes one of its own.
  const doc = target ? await library?.repo.getDocument(target).catch(() => null) : null;
  const pages = unfinished.takeUp(id, target && (!doc || doc.trashedAt) ? { addTo: null } : {});
  if (!sessionStore.get()) return;
  router.push("/review");
  if (pages.length > 0) await editPages(pages);
}

export function throwScanAway(t: AppContextValue["t"], id: string, pages: number): void {
  const undo = unfinished.throwAway(id);
  toast(t("uf.gone", { count: pages }), { label: t("common.undo"), onPress: undo });
}

/** The way out of the camera and the review: keep the pages for later, throw them away, or stay. */
export function askToLeave(t: AppContextValue["t"], pages: number, stay: string, leave: (kept: boolean) => void): void {
  ask(t("uf.leave", { count: pages }), t("uf.leave.body"), [
    { text: t("uf.later"), onPress: () => leave(true) },
    { text: t("uf.discard"), style: "destructive", onPress: () => leave(false) },
    { text: stay, style: "cancel" },
  ]);
}

/** Ends the scan that is open; `keep`: it waits on the home screen. */
export function endScan(keep: boolean): void {
  if (keep) unfinished.putAside();
  sessionStore.clear();
  forgetAllPages();
}
