/** Basic mode stays offline (`src/lib/network.ts`): what stands in the place of something that needs the network. */
import { router } from "expo-router";
import { networkAllowed } from "../lib/onboarding.ts";
import { useApp } from "../state/app.tsx";
import { Banner } from "./kit.tsx";

export const useBasicMode = (): boolean => !networkAllowed(useApp().settings.onboarding);

/** The policy, with the button to agree under it (`app/legal.tsx`): whoever agrees is back where they wanted to go. */
export const leaveBasicMode = (): void => router.push("/legal?doc=privacy" as never);

/** Why it isn't there, and the way to change that. */
export function BasicModeNote() {
  const { t } = useApp();
  return <Banner title={t("m.basic.title")} text={t("m.basic.d")} action={{ label: t("m.basic.go"), onPress: leaveBasicMode }} />;
}
