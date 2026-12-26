/** A translation app on the phone gets the text of a page; its answer comes back over the clipboard. */
import { Share } from "react-native";

/**
 * People pick the app themselves. Android has actions meant for translating, but the phone answers
 * them with whatever it has: an app that reads aloud, or a web search for the whole page.
 * False: they went back (Android doesn't tell).
 */
export async function openInTranslator(text: string, title: string): Promise<boolean> {
  const r = await Share.share({ message: text }, { dialogTitle: title });
  return r.action !== Share.dismissedAction;
}
