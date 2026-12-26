/** Sensitive documents leave the app only after a question, each time. */
import type { DocumentRecord } from "../lib/library/types.ts";
import type { AppContextValue } from "../state/app.tsx";
import { ask } from "./ask.tsx";

/** Here it is the number that gets out. A bank statement or a medical record is sensitive as a whole. */
const ID_PAPERS: ReadonlySet<string> = new Set(["id_card", "passport", "drivers_license"]);

/** True at once when none of them is sensitive. `to`: another app (and whoever is behind it) or the connected computer. */
export function maySend(t: AppContextValue["t"], docs: readonly (Pick<DocumentRecord, "sensitivity" | "type"> | null | undefined)[], to: "app" | "computer" = "app"): Promise<boolean> {
  const count = docs.filter((d) => d?.sensitivity === "sensitive").length;
  if (count === 0) return Promise.resolve(true);
  const [title, text] =
    docs.length > 1
      ? [t("cv.ask.some", { count }), t(to === "app" ? "cv.ask.app" : "cv.ask.computer")]
      : to === "app" && ID_PAPERS.has(docs[0]?.type ?? "")
        ? [t("error.shareSensitive"), undefined]
        : [t("cv.ask.one"), t(to === "app" ? "cv.ask.app" : "cv.ask.computer")];
  return new Promise((resolve) =>
    ask(title, text, [
      { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
      { text: t(to === "app" ? "error.shareSensitive.shareAnyway" : "cv.ask.computer.go"), onPress: () => resolve(true) },
    ]),
  );
}
