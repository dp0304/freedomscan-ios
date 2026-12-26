/** What other apps hand over with "Share" and "Open with" (chat apps, mail, file managers). `plugins/with-incoming.js` makes one of the two. */
import { clearSharedPayloads, getResolvedSharedPayloadsAsync, getSharedPayloads, type SharePayload } from "expo-sharing";
import { shortId } from "../lib/ids.ts";
import type { ImportFile } from "./docs.ts";
import { writeCacheFile } from "./files.ts";

const waiting = (): SharePayload[] => {
  try {
    return getSharedPayloads().filter((p) => p.value !== "" && p.shareType !== "audio" && p.shareType !== "video");
  } catch {
    return [];
  }
};

const listeners = new Set<() => void>();
/** Asked for already: one import for everything that arrives, however often the app comes to the front meanwhile. */
let told = false;

/** Runs when something arrives while the app is open. */
export function onIncoming(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** From `app/+native-intent.ts`. */
export function tellIncoming(): void {
  told = false;
  for (const fn of listeners) fn();
}

/** True once for everything that waits to be imported. */
export function takeIncoming(): boolean {
  if (told || waiting().length === 0) return false;
  return (told = true);
}

/** A web address and nothing else. Nobody opens it or looks it up. */
export function incomingLink(): string | null {
  const [first] = waiting();
  return first?.shareType === "url" ? first.value.trim() : null;
}

/** Takes what is waiting; it is handed out once. Text becomes a file, called after its first line. */
export async function incomingFiles(textName: string): Promise<ImportFile[]> {
  const text = waiting().find((p) => p.shareType === "text");
  if (text) {
    const line = text.value.split("\n").map((l) => l.replace(/[\s/\\:]+/g, " ").trim()).find((l) => l !== "");
    const name = `${line ? [...line].slice(0, 40).join("").trim() : textName}.txt`;
    return [{ uri: await writeCacheFile(text.value, "incoming", `${shortId()}.txt`), name, mime: "text/plain" }];
  }
  const got = await getResolvedSharedPayloadsAsync();
  return got.flatMap((p) => (p.contentUri && p.contentType !== "audio" && p.contentType !== "video" ? [{ uri: p.contentUri, name: p.originalName ?? p.contentUri.split("/").pop() ?? "", mime: p.contentMimeType ?? p.mimeType ?? null }] : []));
}

export function clearIncoming(): void {
  told = false;
  try {
    clearSharedPayloads();
  } catch {
    // Not available in this build.
  }
}
