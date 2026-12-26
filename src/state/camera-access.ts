/** May the camera be used? One answer for all screens with a finder. */
import { useCameraPermissions } from "expo-camera";
import { useEffect } from "react";
import { AppState } from "react-native";
import { permissionsAllowed } from "../lib/onboarding.ts";
import { useApp } from "./app.tsx";

/** Once given it holds as long as the app runs: the system ends the app when it is taken away. */
let given = false;

/** "wait": the system has not answered yet, for a moment nothing is shown. "blocked": only its settings help. */
export type CameraAccess = "wait" | "yes" | "no" | "blocked";

export function useCameraAccess(): [CameraAccess, () => void] {
  const { settings } = useApp();
  const [perm, ask, read] = useCameraPermissions();
  const granted = perm?.granted === true;
  useEffect(() => {
    if (granted) {
      given = true;
      return;
    }
    // Back from the system's settings, where it may have been given.
    const sub = AppState.addEventListener("change", (s) => s === "active" && void read());
    return () => sub.remove();
  }, [granted]);
  const request = () => void ask();
  if (!permissionsAllowed(settings.onboarding, "camera")) return ["no", request];
  if (granted || given) return ["yes", request];
  return [perm === null ? "wait" : perm.canAskAgain ? "no" : "blocked", request];
}
