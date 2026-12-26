/** Addresses the system opens the app with, before a screen is looked up for them. */
import { fromOutside } from "../src/lib/links.ts";
import { enter } from "../src/native/entry.ts";
import { tellIncoming } from "../src/native/incoming.ts";

/**
 * Files from another app come as `freedomscan://expo-sharing`, which is no screen: `_layout.tsx` takes them in once
 * the library is open and the app is unlocked. Until then the app starts as always. All other addresses are screens;
 * `enter` opens them when the app runs already.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  const files = /^[a-z][a-z\d.+-]*:\/+expo-sharing\b/i.test(path);
  if (initial) return files ? "/" : fromOutside(path);
  if (files) tellIncoming();
  else enter(fromOutside(path));
  return null;
}
