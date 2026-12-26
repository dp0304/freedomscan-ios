/** Copying words, and who says that it worked. */
import * as Clipboard from "expo-clipboard";
import { Platform } from "react-native";
import { toast } from "./toast.tsx";

/**
 * From Android 13 on the system shows what was copied, in the lower left corner. A message of ours would say it a
 * second time and lie half under that picture. One that says more than "copied" goes above it (`toast`, `aboveCopy`).
 */
export const systemShowsCopies = Platform.OS === "android" && Number(Platform.Version) >= 33;

/** Copies `words`; `said` is shown where the system says nothing by itself, and everywhere when it says more than that (`more`). */
export async function copyWords(words: string, said: string, more = false): Promise<void> {
  await Clipboard.setStringAsync(words);
  if (more || !systemShowsCopies) toast(said, { tone: "success", aboveCopy: systemShowsCopies });
}
