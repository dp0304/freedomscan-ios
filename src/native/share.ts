/** Handing documents and files to other apps: always the finished PDF, waiting for its build when needed. */
import { uniqueName } from "../lib/library/documents.ts";
import type { AppContextValue } from "../state/app.tsx";
import type { OutFile } from "./deliver.ts";
import { docs } from "./docs.ts";
import { commonMime, shareMany } from "./fs-share.ts";

export async function sharePdf(app: Pick<AppContextValue, "library">, docId: string): Promise<void> {
  const doc = await app.library?.repo.getDocument(docId);
  if (!doc) return;
  await shareMany([await docs.ensurePdf(docId)], "application/pdf", doc.title);
}

/** Files made by a tool, all at once. */
export async function shareFiles(files: readonly OutFile[]): Promise<void> {
  if (files.length === 0) return;
  await shareMany(files, commonMime(files.map((f) => f.mime)), files.length === 1 ? files[0]!.name : "");
}

/** Several documents, each as its own PDF. */
export async function shareDocuments(app: Pick<AppContextValue, "library" | "t">, ids: readonly string[]): Promise<void> {
  if (ids.length === 1) return sharePdf(app, ids[0] as string);
  const files: { uri: string; name: string }[] = [];
  for (const id of ids) {
    const { uri, name } = await docs.ensurePdf(id);
    files.push({ uri, name: uniqueName(name, files.map((f) => f.name)) });
  }
  await shareMany(files, "application/pdf");
}
