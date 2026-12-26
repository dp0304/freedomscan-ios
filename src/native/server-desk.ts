/**
 * What the app has to do with a server of one's own besides syncing files with it (`rules-server.ts` for the filing
 * rules): its news, what an AI asks for there, and what it doesn't know yet: the time here, the language somebody
 * picks, and what stands on papers that are only a picture. It can't call the phone, there is no push: it is asked when
 * the app comes to the front and after every sync pass, when the papers it speaks of are here.
 */
import type { Locale } from "@freedomscan/schema";
import { AppState } from "react-native";
import { deviceZone, tellLanguage, tellTimeZone } from "../lib/server/client.ts";
import { reachable } from "../lib/network.ts";
import { isServerKind } from "../lib/sync/targets.ts";
import type { AppContextValue } from "../state/app.tsx";
import { news } from "./news.ts";
import { requests } from "./requests.ts";
import { readerFor } from "./server-reading.ts";
import { loginOf } from "./server-store.ts";
import { serverFetch, syncController } from "./sync.ts";

/** What the app speaks, and the language picked meanwhile that the server hasn't heard of. */
let speaks: Locale | undefined;
let picked: Locale | undefined;

/** Called whenever the place the library is synced with changes, or the language; returns the function that ends it. */
export function keepInTouch({ settings, library, locale, region, t }: Pick<AppContextValue, "settings" | "library" | "locale" | "region" | "t">): () => void {
  const target = reachable(settings);
  const connected = !!target && isServerKind(target.kind);
  // Only what is picked while there is a server is meant for it, too: an account that is older keeps its own.
  picked = !connected ? undefined : speaks && speaks !== locale ? locale : picked;
  speaks = locale;
  requests.configure(target);
  news.open(target, library, settings.walletLock);
  if (!connected) return () => undefined;
  const reader = library && readerFor(target, library, { locale, region, reason: t("rd.version") });
  let left = false;
  /** The server knows what time it is here, or doesn't want to; and the language. */
  let told: Promise<unknown> | null = null;
  const look = () => {
    if (left) return;
    void requests.look();
    void news.look();
    told ??= loginOf(target)
      .then(async (login) => {
        if (left) return;
        const language = picked;
        if (language) await tellLanguage(serverFetch, login, language);
        if (picked === language) picked = undefined;
        await tellTimeZone(serverFetch, login, deviceZone());
      })
      .catch(() => {
        // Next time.
        told = null;
      });
  };
  look();
  const front = AppState.addEventListener("change", (state) => state === "active" && look());
  let { running } = syncController.get();
  const stop = syncController.subscribe(() => {
    const now = syncController.get().running;
    if (running && !now) {
      look();
      void reader?.look();
    }
    running = now;
  });
  return () => {
    left = true;
    reader?.stop();
    front.remove();
    stop();
  };
}
