/** What to tell the user when something about a document went wrong. */
import { causeOf, syncCause } from "../lib/causes.ts";
import { GoogleError } from "../lib/google/oauth.ts";
import { BasicModeError } from "../lib/network.ts";
import { ServerError } from "../lib/server/client.ts";
import { UndrawnPage } from "../lib/session.ts";
import { isSyncError } from "@freedomscan/sync";
import { isGoogle, isServerKind } from "../lib/sync/targets.ts";
import { DocsError } from "../native/docs.ts";
import { ShareError } from "../native/fs-share.ts";
import type { AppContextValue } from "../state/app.tsx";
import type { StorageKind } from "@freedomscan/schema";
import { toast } from "./toast.tsx";

type T = AppContextValue["t"];

/** An error whose message is a sentence for the user. */
export class Told extends Error {}

/** Plain words for an error; null when the user stopped it. */
export function errorText(t: T, e: unknown, name = ""): string | null {
  if (e instanceof DocsError) {
    const file = e.detail ?? name;
    switch (e.code) {
      case "cancelled":
        return null;
      case "unsupported":
        return t("er.unsupported", { name: file });
      case "undrawn":
        return t("er.undrawn", { n: e.detail ?? "" });
      case "damaged":
        return t("er.damaged", { name: file });
      case "encrypted":
      case "wrong_password":
        return t("er.password");
      case "not_found":
        return t("er.gone");
      case "last_page":
        return t("er.lastPage");
      default:
    }
  }
  if (e instanceof ShareError) {
    if (e.code === "cancelled") return null;
    if (e.code === "space") return t("cv.err.space");
    if (e.code === "gone" || e.code === "denied") return t("cv.err.folder");
  }
  // Stopped by the user: a signal, or a task of the engine.
  if (e instanceof Error && (e.name === "AbortError" || (e as { code?: unknown }).code === "cancelled")) return null;
  if (e instanceof Told) return e.message;
  if (e instanceof BasicModeError) return t("m.basic");
  if (e instanceof UndrawnPage) {
    const cause = causeOf(e.message);
    return cause === "er.space" || cause === "er.memory" ? t(cause) : t("er.page", { n: e.page });
  }
  const raw = e instanceof Error ? e.message : String(e);
  if (__DEV__) console.warn(raw);
  return t(causeOf(raw) ?? "er.failed");
}

/** Why a backup place did not answer: from the connect form and from a finished sync pass. */
export function syncErrorText(t: T, e: unknown, kind?: StorageKind): string {
  const { key, status } = syncCause(e);
  // Nobody typed in an address or a password that could be wrong.
  const google = isGoogle(kind) ? GOOGLE_SAYS[key] : undefined;
  if (google) return t(google);
  // There is no password to be wrong: the session has ended.
  if (key === "er.sync.auth" && isServerKind(kind)) return t("er.srv.signedOut");
  return t(key, status ? { status } : undefined);
}

const GOOGLE_SAYS: Readonly<Record<string, string>> = {
  "er.sync.offline": "gg.err.offline",
  "er.sync.auth": "gg.err.signedOut",
  "er.sync.forbidden": "gg.err.forbidden",
  "er.sync.address": "gg.err.missing",
  "er.sync.gone": "gg.err.gone",
};

/** Why signing in with Google came to nothing. */
export function googleErrorText(t: T, e: unknown): string {
  if (e instanceof GoogleError) {
    if (e.trouble === "notConfigured") return t("gg.notConfigured");
    return e.trouble === "google" ? t("gg.err.google", { code: e.code || "?" }) : t(`gg.err.${e.trouble}`);
  }
  if (e instanceof BasicModeError) return t("m.basic");
  if (isSyncError(e) && /accessNotConfigured|SERVICE_DISABLED/i.test(e.providerCode ?? "")) return t("gg.err.api");
  // React Native's own fetch says it in its own words; the sync library is not in between here.
  if (causeOf(e instanceof Error ? e.message : String(e)) === "er.offline") return t("gg.err.offline");
  return syncErrorText(t, e, "google_drive");
}

/** Why the user's own Freedomscan server did not do something. `typed`: its address was just typed in, and may be wrong. */
export function serverErrorText(t: T, e: unknown, typed = false): string {
  if (!(e instanceof ServerError)) return errorText(t, e) ?? t("er.failed");
  return t(e.trouble === "offline" && !typed ? "er.srv.away" : `er.srv.${e.trouble}`, { n: e.minutes });
}

export function toastError(t: T, e: unknown, name?: string): void {
  const text = errorText(t, e, name);
  if (text) toast(text, { tone: "error" });
}
