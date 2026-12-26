/** The app's settings on the phone (`lib/settings.ts` says what is in them). */
import { SYSTEM_DIR } from "@freedomscan/schema";
import { Directory, File, Paths } from "expo-file-system";
import { readSmall, writeSmall } from "./small-files.ts";

const settingsFile = () => new File(Paths.document, ".freedomscan-app.json");

export async function readSettingsJson(): Promise<unknown> {
  try {
    return JSON.parse(readSmall(settingsFile()) ?? "null");
  } catch {
    return null;
  }
}
export async function writeSettingsJson(value: unknown): Promise<void> {
  writeSmall(settingsFile(), JSON.stringify(value));
}

/**
 * The folder of a library that is there already, when the settings don't say which one it is: they can be lost, and
 * the phone may speak another language by now. `names`: those it may have, the likeliest first.
 */
export function libraryThere(names: readonly string[]): string | null {
  try {
    return names.find((name) => new Directory(Paths.document, name, SYSTEM_DIR).exists) ?? null;
  } catch {
    return null;
  }
}
