import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { authenticate, hasNoScreenLock } from "../../native/platform.ts";
import { useApp } from "../../state/app.tsx";

/** What lies behind the lock of the ID wallet shows on this screen once its owner has said who they are, until the app is put away. */
export function useUnlocked(): { opened: boolean; unlock: () => Promise<boolean> } {
  const { t } = useApp();
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => void (state === "background" && setOpened(false)));
    return () => sub.remove();
  }, []);
  const unlock = async () => {
    // Without a lock on the phone nothing could be asked for (`wallet-gate.ts`).
    const yes = opened || (await hasNoScreenLock()) || (await authenticate(t("wl.title"), t("common.cancel")));
    if (yes) setOpened(true);
    return yes;
  };
  return { opened, unlock };
}
