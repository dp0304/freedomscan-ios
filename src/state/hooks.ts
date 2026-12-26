/** Screens that follow the library: they look again when it changed, those out of sight only once it is quiet. */
import { NavigationContext } from "expo-router/react-navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { keepSame } from "../lib/keep-same.ts";
import { libraryChanges } from "../lib/library/changes.ts";

/** A screen out of sight follows when nothing has changed for this long, or when it comes back. */
const QUIET_MS = 700;

/**
 * Runs `look` now, whenever `deps` change, and again after every change of the library. Never two at a time: a
 * change during a look makes one more. A screen that others lie on waits, so that work in the background
 * (a hundred files that come in) is only shown by the one that people see.
 */
export function useLibraryEffect(look: (alive: () => boolean) => Promise<unknown>, deps: readonly unknown[]): void {
  const navigation = useContext(NavigationContext);
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    let alive = true;
    let busy = false;
    let again = false;
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (waiting) clearTimeout(waiting);
      waiting = null;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      void latest
        .current(() => alive)
        .catch(() => undefined)
        .then(() => {
          busy = false;
          if (!again || !alive) return;
          again = false;
          run();
        });
    };
    const changed = () => {
      if (!navigation || navigation.isFocused()) return run();
      if (waiting) clearTimeout(waiting);
      waiting = setTimeout(run, QUIET_MS);
    };
    run();
    const stop = libraryChanges.subscribe(changed);
    const leave = navigation?.addListener("focus", () => waiting && run());
    return () => {
      alive = false;
      if (waiting) clearTimeout(waiting);
      stop();
      leave?.();
    };
  }, [navigation, ...deps]);
}

/** The latest result of `fn`; what did not change in it stays the same object, so rows that kept their data are not drawn again. */
export function useLibraryQuery<T>(fn: () => Promise<T>, deps: readonly unknown[], initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useLibraryEffect(async (alive) => {
    const v = await fn();
    if (alive()) setValue((was) => keepSame(was, v));
  }, deps);
  return value;
}
