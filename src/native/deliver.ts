/**
 * Finished files leave the app here: into a folder on the phone, to another app that opens them (the
 * iPhone shows them itself), or through the system's share sheet. Files made by the tools live in the
 * cache until then.
 */
import { Directory, File } from "expo-file-system";
import { startActivityAsync } from "expo-intent-launcher";
import { Platform } from "react-native";
import { listLibraryFiles } from "../lib/library/export.ts";
import type { SaveFolder } from "../lib/settings.ts";
import { isoDate } from "../lib/time.ts";
import { docs } from "./docs.ts";
import { cacheFile } from "./files.ts";
import { canCopyToTree, chooseTree, copyToTree, shareMany, treeName, zip } from "./fs-share.ts";
import type { Library } from "./library.ts";

export interface OutFile {
  /** file:// uri. */
  uri: string;
  /** With extension. */
  name: string;
  mime: string;
}

export const MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  jpg: "image/jpeg",
  png: "image/png",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  html: "text/html",
  zip: "application/zip",
  json: "application/json",
} as const;
export const mimeOf = (name: string): string => MIME[(name.split(".").pop() ?? "").toLowerCase() as keyof typeof MIME] ?? "application/octet-stream";

const onIPhone = Platform.OS === "ios";

/** True where files can go straight into a folder; elsewhere the share sheet offers "Save to Files". */
export const canSaveToFolder = Platform.OS === "android" || (onIPhone && canCopyToTree);
/** True where a file can be looked at outside of the app: in another one, or in the iPhone's own viewer. */
export const canOpenWith = Platform.OS === "android" || onIPhone;

const folderName = (dir: Directory): string => decodeURIComponent(dir.uri).split(/[/:]/).filter(Boolean).pop() ?? "";

/** Lets the user choose a folder; the app may write there from then on. Null when they went back. */
export async function chooseFolder(): Promise<SaveFolder | null> {
  if (onIPhone) return chooseTree();
  try {
    // Starts in "Documents": the top of the storage itself can't be chosen, and Android says so in red.
    const dir = await Directory.pickDirectoryAsync(Platform.OS === "android" ? "content://com.android.externalstorage.documents/document/primary%3ADocuments" : undefined);
    return { uri: dir.uri, name: folderName(dir) };
  } catch {
    return null;
  }
}

/** Where files went. `names` in their order: one that was taken already got a number. */
export interface Kept {
  folder: SaveFolder;
  names: string[];
}

/** Writes the files into `folder`, or asks for one first (also when the old one is gone). Null when the user went back. */
export async function saveToFolder(files: readonly OutFile[], folder: SaveFolder | null): Promise<Kept | null> {
  const to = folder && (await treeName(folder.uri)) !== null ? folder : await chooseFolder();
  if (!to) return null;
  const names: string[] = [];
  for (const f of files) names.push(await copyToTree(f.uri, to.uri, f.name, f.mime));
  return { folder: to, names };
}

/** Opens the file in another app; false when none is installed for it. */
export async function openWith(file: OutFile): Promise<boolean> {
  if (onIPhone) {
    // iPhones can't be asked for "the app for this file". Their viewer shows most of them and has a button
    // that leads to the other apps; what it can't show goes to the share sheet, where those are too.
    const shown = new File(file.uri);
    if (await shown.canPreview()) await shown.preview({ title: file.name });
    else await shareMany([file], file.mime, file.name);
    return true;
  }
  try {
    await startActivityAsync("android.intent.action.VIEW", { data: new File(file.uri).contentUri, type: file.mime, flags: 1 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Every document as a ZIP with its folders, however large the library is, handed to the share sheet. Returns the titles of
 * the documents that are missing in it, or are in it as they were before the last change: their PDF can't be made.
 */
export async function exportLibrary(library: Library, title: string, o: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<string[]> {
  // Edits of the last seconds may not be in the PDFs yet.
  await docs.settle();
  const left = (await library.repo.listDocuments({ fileStatus: "pending_pdf" })).map((d) => d.title);
  const paths = await listLibraryFiles(library.files);
  if (paths.length === 0 && left.length > 0) return left;
  const out = cacheFile("export", `${library.rootName} ${isoDate(new Date())}.zip`);
  const { uri } = await zip(paths.map((path) => ({ path, uri: library.files.uri(path) })), out.uri, o);
  await shareMany([{ uri }], MIME.zip, title);
  return left;
}
