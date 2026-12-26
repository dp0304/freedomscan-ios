/**
 * Opens the documents API for a library: the document service with what it needs from the app.
 * Settings and language are looked up when they are needed, so the service lives as long as the
 * library does.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { getLocales } from "expo-localization";
import { useSyncExternalStore } from "react";
import { basicMeta } from "../lib/basic-meta.ts";
import { createAppI18n, UI_LOCALES, type AppI18n } from "../lib/i18n/index.ts";
import { libraryChanges } from "../lib/library/changes.ts";
import type { DocServiceDeps } from "../lib/library/doc-core.ts";
import { DocService } from "../lib/library/doc-service.ts";
import { finishOpenWork, type DocumentDeps } from "../lib/library/documents.ts";
import { ensureFolder, repairFolders, type FolderNamer } from "../lib/library/folders.ts";
import { rebuildIndex } from "../lib/library/rebuild.ts";
import { forgetBeside } from "./beside.ts";
import { forgetEdits } from "./edit-notes.ts";
import { docEngine } from "./doc-engine.ts";
import { bindDocs } from "./docs.ts";
import { engine } from "./engine/client.ts";
import { forgetFinance } from "./finance-notes.ts";
import { forgetGradeNotes } from "./grade-notes.ts";
import { openLibrary, type Library } from "./library.ts";
import { deviceName } from "./platform.ts";
import { syncController } from "./sync.ts";

export interface DocsContext {
  i18n: AppI18n;
  locale: Locale;
  region: RegionCode;
  namer: FolderNamer;
  writeSidecars: boolean;
}

export interface OpenLibrary {
  library: Library;
  docs: DocService;
}

/** While a damaged index is made anew: how many files were read. Null otherwise. */
export type Mending = { done: number; total: number } | null;
let mending: Mending = null;
const watchers = new Set<() => void>();
function setMending(next: Mending): void {
  mending = next;
  for (const fn of watchers) fn();
}
export const useMending = (): Mending =>
  useSyncExternalStore(
    (fn) => {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    () => mending,
  );

let opened: { root: string; open: Promise<OpenLibrary> } | null = null;
let context: (() => DocsContext) | null = null;

/**
 * Opens the library, once for the life of the app's process. Android may create the activity again
 * while the app goes on (font size, language, little memory). The screens that come back get the
 * library that is open: two services on one folder would write over each other's files.
 * Rejects when the library can't be opened; the next call tries again.
 */
export function openOnce(root: string, locale: Locale, now: () => DocsContext): Promise<OpenLibrary> {
  context = now;
  if (opened?.root !== root) {
    const open = (async () => {
      const library = await openLibrary(root, locale);
      return { library, docs: await openDocs(library, () => context!()) };
    })();
    const mine = { root, open };
    opened = mine;
    open.catch(() => {
      if (opened === mine) opened = null;
    });
  }
  return opened.open;
}

async function openDocs(library: Library, now: () => DocsContext): Promise<DocService> {
  const { repo, files, dirty } = library;
  const reminderTitle: DocumentDeps["reminderTitle"] = (_spec, meta) => meta.title;
  // What is kept beside a document goes with it.
  const gone = (id: string) => {
    forgetFinance(id);
    forgetGradeNotes(id);
    forgetBeside(id);
    forgetEdits(id);
  };
  const newMeta: DocServiceDeps["newMeta"] = ({ originalFileName, ...d }) => {
    const meta = basicMeta({ ...d, region: now().region, device: deviceName });
    return originalFileName ? { ...meta, source: { ...meta.source, originalFileName } } : meta;
  };
  const inbox = () => ensureFolder(repo, files, "inbox", now().namer, { year: new Date().getFullYear() });
  const service = new DocService({
    repo,
    files,
    engine: docEngine,
    author: { kind: "device", device: deviceName },
    newMeta,
    inbox,
    reminderTitle,
    writeSidecars: () => now().writeSidecars,
    formatDate: (iso) => now().i18n.date(iso),
    languages: () => [...new Set([now().locale, ...getLocales().map((l) => l.languageTag)])],
    changed: libraryChanges.tellSoon,
    gone,
    // PDFs are built after the save; once they are there, they can go to the drive.
    idle: () => void dirty.list().then((ids) => (ids.length > 0 ? syncController.syncNow() : null), () => undefined),
  });
  service.onChange("*", libraryChanges.tellSoon);
  if (library.blank) {
    setMending({ done: 0, total: 0 });
    try {
      await rebuildIndex({
        repo,
        files,
        newMeta,
        inbox,
        reminderTitle,
        readMeta: (path) => engine.call("pdf.meta", { uri: files.uri(path) }),
        namers: UI_LOCALES.map((l) => ({ folder: createAppI18n(l).folder })),
        received: (id) => service.background.received(id),
        onProgress: (done, total) => setMending({ done, total }),
      });
    } catch (e) {
      service.close();
      throw e;
    } finally {
      setMending(null);
    }
  }
  // What an earlier run did not finish, before anybody works with the library. First the folders: everything
  // else goes by their paths in the index.
  await repairFolders(repo, files).catch(() => undefined);
  await finishOpenWork({ repo, files, reminderTitle, gone, replaced: (id) => service.replacedByPdf(id) }).catch(() => undefined);
  bindDocs(service);
  return service;
}
