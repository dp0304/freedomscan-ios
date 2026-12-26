/**
 * Where the picture tools' results go: the library, the phone's album, another app, the printer.
 * Sheets carry their paper size, so print and PDF come out in true size.
 */
import type { DefaultFolderKey, DocumentType, SourceKind } from "@freedomscan/schema";
import { router } from "expo-router";
import { basicMeta } from "../lib/basic-meta.ts";
import { destinationPath } from "../lib/destination.ts";
import type { NewPage, PageOcr } from "../lib/library/pages.ts";
import type { FolderRecord } from "../lib/library/types.ts";
import { fileName } from "../lib/pictures/names.ts";
import type { AppContextValue } from "../state/app.tsx";
import { toast } from "../ui/toast.tsx";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";
import { writeCacheFile } from "./files.ts";
import { shareFiles } from "./share.ts";
import { deviceName, printPdf, saveToPhotos } from "./platform.ts";
import { saveToolDocument } from "./tool-save.ts";

/** A finished picture; `widthMm` when it is a sheet of paper. */
export interface OutPicture {
  uri: string;
  width: number;
  height: number;
  widthMm?: number;
  heightMm?: number;
  dpi?: number;
  thumbUri?: string;
  /** The words on it, when the engine wrote them: they become the text layer of the PDF. */
  ocr?: PageOcr | null;
}

const dpiOf = (p: { width: number; dpi?: number; widthMm?: number }): number => p.dpi ?? (p.widthMm ? Math.round((p.width / p.widthMm) * 25.4) : 200);
export const newPages = (pages: readonly OutPicture[]): NewPage[] => pages.map((p) => ({ uri: p.uri, width: p.width, height: p.height, dpi: dpiOf(p), ...(p.thumbUri ? { thumbUri: p.thumbUri } : {}), ...(p.ocr ? { ocr: p.ocr } : {}) }));

export async function pdfOf(app: AppContextValue, title: string, pages: readonly OutPicture[], signal?: AbortSignal): Promise<string> {
  const meta = basicMeta({ title, type: "other", region: app.region, source: "photos", device: deviceName, pages: pages.length });
  const texts = await Promise.all(pages.map((p, i) => (p.ocr ? writeCacheFile(JSON.stringify(p.ocr), "texts", `${meta.id}-${i}.json`) : null)));
  const pdf = await engine.call("pdf.compose", { name: fileName(title), title, meta, sources: [], pages: pages.map((p, i) => ({ image: p.uri, width: p.width, height: p.height, dpi: dpiOf(p), ...(texts[i] ? { text: { uri: texts[i] } } : {}) })) }, { lane: "bg", signal });
  return pdf.uri;
}

export async function printPictures(app: AppContextValue, title: string, pages: readonly OutPicture[], signal?: AbortSignal): Promise<void> {
  const uri = await pdfOf(app, title, pages, signal);
  if (!signal?.aborted) await printPdf(uri);
}

export async function sharePictures(app: AppContextValue, title: string, pages: readonly OutPicture[], as: "jpg" | "pdf" = "jpg", signal?: AbortSignal): Promise<void> {
  if (as === "pdf") return shareFiles([{ uri: await pdfOf(app, title, pages, signal), name: `${fileName(title)}.pdf`, mime: "application/pdf" }]);
  const png = (uri: string) => /\.png$/i.test(uri);
  await shareFiles(pages.map((p, i) => ({ uri: p.uri, name: `${fileName(title)}${pages.length > 1 ? ` ${i + 1}` : ""}.${png(p.uri) ? "png" : "jpg"}`, mime: png(p.uri) ? "image/png" : "image/jpeg" })));
}

/** Into the phone's photos, as files with this title; says so, or how to allow it. Without one they keep their names. */
export async function toAlbum(app: AppContextValue, uris: readonly string[], title?: string): Promise<boolean> {
  const { t } = app;
  const ok = await saveToPhotos([...uris], t("app.name"), title);
  toast(ok ? t("pi.out.album.done", { count: uris.length }) : t("pi.out.album.no"), { tone: ok ? "success" : "warning" });
  return ok;
}

export interface KeepInput {
  title: string;
  type?: DocumentType;
  pages: readonly OutPicture[] | readonly NewPage[];
  source: SourceKind;
  /** Exactly this folder; otherwise the usual one for `folderKey`. */
  folder?: FolderRecord | null;
  folderKey?: DefaultFolderKey;
  sensitive?: boolean;
  text?: string;
}

/** A new document in the library. Returns its id and where it is, in words. */
export async function keepPictures(app: AppContextValue, input: KeepInput): Promise<{ id: string; destination: string }> {
  const pages = input.pages.map((p) => ({ ...p, dpi: dpiOf(p) })) as NewPage[];
  if (!input.folder) {
    const r = await saveToolDocument(app, { title: input.title, type: input.type ?? "other", folderKey: input.folderKey ?? "inbox", pages, source: input.source, sensitive: input.sensitive, text: input.text });
    return { id: r.record.id, destination: r.destination };
  }
  const meta = basicMeta({ title: input.title, type: input.type ?? "other", region: app.region, source: input.source, device: deviceName, pages: pages.length, sensitive: input.sensitive });
  const r = await docs.create({ meta, fileName: fileName(input.title), folder: input.folder, pages, needsReview: false, mode: null, ...(input.text ? { text: input.text } : {}) });
  app.refresh();
  return { id: r.record.id, destination: destinationPath(app.i18n.storage("device"), app.library?.rootName ?? "", input.folder.path, app.t("m.common.pathSeparator")) };
}

/** Keeps the result and shows it: the tool's screen makes way for the new document. */
export async function keepAndOpen(app: AppContextValue, input: KeepInput, signal?: AbortSignal): Promise<string> {
  // Whoever left the tool meanwhile is told, not taken away from where they are now.
  const { id, destination } = await keepPictures(app, input);
  if (signal?.aborted) return said(app, id, destination);
  toast(app.t("status.savedTo", { path: destination }), { tone: "success" });
  router.replace({ pathname: "/document/[id]", params: { id } });
  return id;
}

function said(app: AppContextValue, id: string, destination: string): string {
  toast(app.t("status.savedTo", { path: destination }), { tone: "success", action: { label: app.t("common.open"), onPress: () => router.push({ pathname: "/document/[id]", params: { id } }) } });
  return id;
}

/** Keeps the result and stays: for tools that go on with the next picture. */
export async function keepAndStay(app: AppContextValue, input: KeepInput): Promise<string> {
  const { id, destination } = await keepPictures(app, input);
  return said(app, id, destination);
}
