/**
 * Basic mode (the China edition, for whoever has not agreed to the privacy policy) promises to stay offline. Every way out of
 * the app goes through `src/native/net.ts`, and that asks here; `AppProvider` says what holds, before anything on the screen can ask.
 */
import { networkAllowed } from "./onboarding.ts";
import type { AppSettings, SyncSettings } from "./settings.ts";

/** Until the settings are read, nobody knows whether it may. */
let allowed = false;
export const allowNetwork = (yes: boolean): void => {
  allowed = yes;
};

export const mayConnect = (): boolean => allowed;

/** Said to the user as `m.basic`, with the way out of basic mode. */
export class BasicModeError extends Error {
  override name = "BasicModeError";
  constructor() {
    super("basic mode stays offline");
  }
}

/** The same function, closed in basic mode. */
export const onlineOnly =
  <A extends unknown[], R>(go: (...args: A) => Promise<R>) =>
  (...args: A): Promise<R> =>
    allowed ? go(...args) : Promise.reject(new BasicModeError());

/** The backup place or server of the user's own, as long as it may be reached. What is connected stays connected. */
export const reachable = (s: AppSettings): SyncSettings | null => (networkAllowed(s.onboarding) ? s.sync : null);
