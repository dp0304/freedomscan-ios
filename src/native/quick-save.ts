/**
 * Saving a scan with one tap. Name, type and folder come from the capture mode; reading the pages
 * and filing them properly happens afterwards in the background (`organize.ts`), so nobody waits.
 */
import { countryOf } from "@freedomscan/core";
import { fieldValueLabel } from "@freedomscan/i18n";
import { analyzeDocument, renameDraft, setFolderOverride, type Labels, type ReviewDraft } from "../lib/pipeline/document.ts";
import { sessionStore, type CaptureSession } from "../lib/session.ts";
import type { AppContextValue } from "../state/app.tsx";
import { editPages, pagesDrawn } from "../ui/capture/session-edits.ts";
import { forgetAllPages } from "./capture.ts";
import { docs } from "./docs.ts";
import { organizer } from "./organize.ts";
import { deviceName } from "./platform.ts";
import { saveSession, sessionPages, type SaveOutcome, type SaveProgress } from "./save-flow.ts";
import { unfinished } from "./unfinished.ts";
import { uprightSettled } from "./upright.ts";

export function labelsOf(i18n: AppContextValue["i18n"], type?: Parameters<AppContextValue["i18n"]["field"]>[1]): Labels {
  return {
    docType: (ty) => i18n.docType(ty),
    field: (k) => i18n.field(k, type),
    date: (d) => i18n.date(d),
    money: (a, cur) => i18n.money(a, cur),
    choice: (k, v) => fieldValueLabel(type ?? "other", k, v, i18n.locale, countryOf),
  };
}

/** The document as it is known before anything was read on it. */
export function quickDraft(app: Pick<AppContextValue, "locale" | "region" | "i18n">, session: CaptureSession, now = new Date()): ReviewDraft {
  const pages = session.pages.map((_, i) => ({ page: i + 1, text: "", lines: [] }));
  let draft = analyzeDocument({ pages, mode: session.mode, locale: app.locale, region: app.region, device: deviceName, now });
  // The mode decides for now; only a type that was read on the page is worth a question.
  draft = { ...draft, typeConfirmed: true };
  // List names start with the date so that two scans of one day can be told apart in every app.
  draft = renameDraft(draft, session.title ?? draft.fileName);
  return session.folder ? setFolderOverride(draft, session.folder) : draft;
}

export interface QuickSaved {
  /** The document to open (the first when every photo became its own). */
  docId: string;
  outcome: SaveOutcome | null;
  /** Pages that went into an existing document. */
  added: number;
}

/** Every page as it is meant to be: what is just being drawn is waited for, what could not be drawn gets another try. */
async function settled(): Promise<void> {
  await uprightSettled();
  // (A page may be turned at this moment: a large pile takes longer than the look at its text may.)
  await pagesDrawn();
  const failed = (sessionStore.get()?.pages ?? []).filter((p) => p.status === "error").map((p) => p.id);
  if (failed.length > 0) await editPages(failed);
}

/**
 * All pages of the scan go into the library, or none does and the scan stays as it is: an `UndrawnPage` tells which one
 * can't be made. (Of separate documents those that are written stay; the next try goes on behind them.)
 */
export async function saveScan(app: AppContextValue, opts: { copyToPhotos?: boolean; onProgress?: (p: SaveProgress) => void } = {}): Promise<QuickSaved> {
  const id = sessionStore.get()?.id;
  await settled();
  const session = sessionStore.get();
  // (Another one: the scan that was meant waits on the home screen.)
  if (!session || session.id !== id || session.pages.length === 0) throw new Error("nothing to save");
  return unfinished.whileSaved(session.id, () => save(app, session, opts));
}

async function save(app: AppContextValue, session: CaptureSession, opts: { copyToPhotos?: boolean; onProgress?: (p: SaveProgress) => void }): Promise<QuickSaved> {
  if (session.addTo) {
    const { docId, at } = session.addTo;
    const { pages, blank } = await sessionPages(app, session, { onProgress: opts.onProgress });
    await docs.insertPages(docId, at, blank && session.options.examView === "blank" ? blank : pages);
    unfinished.written(session.id);
    app.refresh();
    forgetAllPages();
    return { docId, outcome: null, added: pages.length };
  }
  const chosen = { title: session.title !== null, folder: session.folder !== null, type: false };
  const outcome = await saveSession(app, session, quickDraft(app, session), [], {
    copyToPhotos: opts.copyToPhotos ?? false,
    onProgress: opts.onProgress,
    saved: (docId) => organizer.add(docId, { mode: session.mode, ...chosen }),
    // (Not only after the photos were copied into the album: the app may be ended there, and would offer the scan once more.)
    written: () => unfinished.written(session.id),
  });
  return { docId: outcome.docIds[0] ?? outcome.record.id, outcome, added: 0 };
}
