/**
 * For people without a key: the request and its pictures go to an AI app they already have, through
 * the clipboard and the share sheet. The answer is read there.
 */
import { buildHandoff, SensitiveDeviceOnlyError, type AiImage, type AiInputs, type AiTaskName } from "@freedomscan/ai";
import type { Edition, Locale } from "@freedomscan/schema";
import { askToSend } from "../ui/ai-consent.tsx";
import { MIME, type OutFile } from "./deliver.ts";
import { cacheFile, writeCacheFile } from "./files.ts";

let sent = 0;

/**
 * Asks first (what is given away is on the screen), then opens the share sheet. False: they went back. `never`: papers with personal
 * data go to no AI, says a setting. By way of another app is no exception, so that rejects.
 */
export async function handOff<K extends AiTaskName>(task: K, input: AiInputs[K], o: { locale: Locale; edition: Edition; never: boolean }): Promise<boolean> {
  const h = buildHandoff(task, input, o);
  if (o.never && h.needsConsent) throw new SensitiveDeviceOnlyError(("sources" in input ? (input.sources ?? []) : []).flatMap((s) => s.documentId ?? []));
  const images = ("images" in input && Array.isArray(input.images) ? input.images : []) as AiImage[];
  const files: OutFile[] = [];
  // A folder for each request: the app that got the last one may read its "page-1.jpg" only now.
  const folder = `${Date.now().toString(36)}-${++sent}`;
  for (const a of h.attachments) {
    if (a.kind === "text") files.push({ uri: await writeCacheFile(a.text, "hand-off", folder, a.name), name: a.name, mime: MIME.txt });
    else {
      const im = images.find((x, i) => (x.page ?? i + 1) === a.page);
      if (!im) continue;
      const name = `page-${a.page}.jpg`;
      const file = cacheFile("hand-off", folder, name);
      if (!file.exists) file.create({ intermediates: true });
      await file.write(im.base64, { encoding: "base64" });
      files.push({ uri: file.uri, name, mime: im.mime });
    }
  }
  return askToSend({ kind: "hand-off", handoff: h, files, pictures: images });
}
