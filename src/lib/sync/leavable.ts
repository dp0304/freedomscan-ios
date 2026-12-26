/**
 * A drive that can be left. "Stop syncing" has to count at once: a pass that is under way would otherwise go on and
 * bring the rest of the documents to a place the user has just disconnected.
 */
import { SyncError, type StorageProvider } from "@freedomscan/sync";

export interface Leavable {
  provider: StorageProvider;
  /** From now on no request goes out; the pass ends as if there were no network. */
  leave(): void;
}

export function leavable(drive: StorageProvider): Leavable {
  let left = false;
  const provider = new Proxy(drive, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        if (left) throw new SyncError("offline", "disconnected");
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { provider, leave: () => void (left = true) };
}
