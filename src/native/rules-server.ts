/**
 * The same filing rules on the phone and at the place its library is synced with: on a server of one's own, or as a file
 * beside the documents where there are only files (WebDAV, S3), so that a new phone has them, too. Brought together after
 * each sync pass, when the folders are known on both sides, and whenever a rule was changed here. A place that can't be
 * reached is asked again later.
 */
import type { SyncSettings } from "../lib/settings.ts";
import { leavable, type Leavable } from "../lib/sync/leavable.ts";
import { isServerKind } from "../lib/sync/targets.ts";
import { rules } from "./rules.ts";
import { buildProvider, loadCredentials, serverFetch, syncController } from "./sync.ts";

/** Called whenever the place the library is synced with changes; returns the function that ends it. */
export function shareRules(target: SyncSettings | null): () => void {
  if (!target) return () => undefined;
  let left = false;
  let drive: Leavable | null = null;
  let busy: Promise<void> | null = null;
  let again = false;
  const exchange = async (): Promise<void> => {
    const c = await loadCredentials(target.targetId);
    if (left || !c) return;
    if (isServerKind(target.kind)) {
      if (c.baseUrl && c.accessToken) await rules.exchange({ target: target.targetId, baseUrl: c.baseUrl, token: c.accessToken, fetch: serverFetch });
      return;
    }
    // (Made anew each time: the password may be another one by now.)
    drive = leavable(buildProvider(target, c));
    await rules.exchangeFile(target.targetId, target.rootPath, drive.provider);
  };
  const run = (): void => {
    if (left) return;
    if (busy) {
      again = true;
      return;
    }
    busy = exchange()
      .catch(() => undefined)
      .then(() => {
        busy = null;
        if (!again) return;
        again = false;
        run();
      });
  };
  let running = syncController.get().running;
  const stop = syncController.subscribe(() => {
    const now = syncController.get();
    if (running && !now.running && !now.error) run();
    running = now.running;
  });
  rules.onEdit = run;
  return () => {
    left = true;
    drive?.leave();
    stop();
    rules.onEdit = () => undefined;
  };
}
