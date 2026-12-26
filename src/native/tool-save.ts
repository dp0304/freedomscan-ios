/** Save what a tool made (images → PDF, ID card copies, ID photo) as a new document. */
import type { DefaultFolderKey, DocumentType, SourceKind } from "@freedomscan/schema";
import { basicMeta } from "../lib/basic-meta.ts";
import { destinationPath } from "../lib/destination.ts";
import type { SaveResult } from "../lib/library/documents.ts";
import { ensureFolder } from "../lib/library/folders.ts";
import type { NewPage } from "../lib/library/pages.ts";
import type { AppContextValue } from "../state/app.tsx";
import { docs } from "./docs.ts";
import { deviceName } from "./platform.ts";

export async function saveToolDocument(
  app: AppContextValue,
  input: { title: string; type: DocumentType; folderKey: DefaultFolderKey; pages: NewPage[]; source: SourceKind; sensitive?: boolean; text?: string },
): Promise<SaveResult & { destination: string }> {
  const { library, namer, i18n } = app;
  if (!library) throw new Error("library is not open");
  const now = new Date();
  const folder = await ensureFolder(library.repo, library.files, input.folderKey, namer, { year: now.getFullYear(), now });
  const meta = basicMeta({ title: input.title, type: input.type, region: app.region, source: input.source, device: deviceName, pages: input.pages.length, now, sensitive: input.sensitive });
  const res = await docs.create({ meta, fileName: input.title, folder, pages: input.pages, needsReview: false, mode: null, ...(input.text ? { text: input.text } : {}) });
  app.refresh();
  return { ...res, destination: destinationPath(i18n.storage("device"), library.rootName, folder.path, i18n.t("m.common.pathSeparator")) };
}
