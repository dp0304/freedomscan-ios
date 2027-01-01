/** Privacy policy and terms of use, in the app so that they can be read offline and before consent. */
import { router, useLocalSearchParams } from "expo-router";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SOURCE_URL } from "../src/lib/links.ts";
import { grantConsent } from "../src/lib/onboarding.ts";
import { backupOptions } from "../src/lib/region.ts";
import { isoDateTimeLocal } from "../src/lib/time.ts";
import { useApp } from "../src/state/app.tsx";
import { Canvas } from "../src/ui/ground.tsx";
import { BottomBar, Button, TextLink, Txt } from "../src/ui/kit.tsx";
import { NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { pageInset, useTheme } from "../src/ui/theme.ts";

/** Change it together with the texts (`lg.*`). */
const CHANGED = "2027-01-01";
const DOCS = { privacy: { prefix: "lg.p", parts: ["1", "2", "3", "google", "4", "5", "6", "7"] }, terms: { prefix: "lg.t", parts: ["1", "2", "3", "4", "5"] } } as const;

export default function Legal() {
  const { doc } = useLocalSearchParams<{ doc?: string }>();
  const { t, i18n, settings, update, profile } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { under, onScroll } = useUnder();
  const which = doc === "terms" ? "terms" : "privacy";
  const { prefix, parts } = DOCS[which];
  // Only in an edition that has Google among its places.
  const shown = parts.filter((p) => p !== "google" || backupOptions(profile).some((s) => s.kind === "google_drive"));
  const other = which === "terms" ? "privacy" : "terms";
  /** Said no at the first start (China edition) and wants something now that needs the network. The first start has its own buttons. */
  const asks = which === "privacy" && settings.onboarding.consent === "declined";
  return (
    <Canvas>
      <NavBar title={t(`lg.${which}`)} subtitle={t("lg.date", { date: i18n.date(CHANGED) })} line={under} />
      <ScrollView onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 22, width: "100%", maxWidth: 640, alignSelf: "center" }}>
        <Txt v="headline" selectable style={{ fontWeight: "500" }}>
          {t(`${prefix}.lead`)}
        </Txt>
        {shown.map((part) => (
          <View key={part} style={{ gap: 5 }}>
            <Txt v="headline" header>
              {t(`${prefix}.${part}`)}
            </Txt>
            <Txt v="callout" color={c.textSecondary} selectable>
              {t(`${prefix}.${part}.b`)}
            </Txt>
          </View>
        ))}
        <View style={{ gap: 14, paddingTop: 4 }}>
          <Button kind="tonal" icon="externalLink" title={t("lg.source")} onPress={() => void Linking.openURL(SOURCE_URL)} />
          <View style={{ alignItems: "center" }}>
            <TextLink label={t(`lg.${other}`)} onPress={() => router.replace(`/legal?doc=${other}` as never)} />
          </View>
        </View>
      </ScrollView>
      {asks ? (
        <BottomBar>
          <Button
            title={t("consent.agree")}
            onPress={() => {
              update((s) => ({ ...s, onboarding: grantConsent(s.onboarding, isoDateTimeLocal(new Date())) }));
              router.back();
            }}
          />
          <Txt v="footnote" color={c.textSecondary} style={{ textAlign: "center" }}>
            {t("m.basic.agree")}
          </Txt>
        </BottomBar>
      ) : null}
    </Canvas>
  );
}
