import { router } from "expo-router";
import { ServerError } from "../../lib/server/client.ts";
import { useApp } from "../../state/app.tsx";
import { serverErrorText } from "../errors.ts";
import { Banner } from "../kit.tsx";

/** The user's own server gave no answer. That is nothing wrong away from home; a sign-in that has ended is mended from here. */
export function ServerTrouble({ error }: { error: unknown }) {
  const { t, settings } = useApp();
  if (!error) return null;
  const trouble = error instanceof ServerError ? error.trouble : null;
  const again = () => router.push({ pathname: "/me/connect", params: { kind: settings.sync?.kind, again: "1" } });
  return <Banner kind={trouble === "offline" ? "info" : "error"} text={serverErrorText(t, error)} action={trouble === "signedOut" ? { label: t("sv.signInAgain"), onPress: again } : undefined} />;
}
