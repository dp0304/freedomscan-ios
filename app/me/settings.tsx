/** Language, appearance, notifications, and starting over. */
import type { Locale } from "@freedomscan/schema";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { onboardingAgain } from "../../src/lib/onboarding.ts";
import { availableLocales } from "../../src/lib/region.ts";
import type { ThemePref } from "../../src/lib/settings.ts";
import { openNotificationSettings } from "../../src/native/notifications.ts";
import { allowReminders, muteReminders } from "../../src/native/reminders.ts";
import { useApp } from "../../src/state/app.tsx";
import { SectionTitle } from "../../src/ui/art.tsx";
import { ChoiceSheet } from "../../src/ui/edit-sheets.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { Banner, Txt } from "../../src/ui/kit.tsx";
import { BarScreen } from "../../src/ui/nav-bar.tsx";
import { Press } from "../../src/ui/press.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "../../src/ui/setting-row.tsx";
import { colorsFor, radius, themeFor, useTheme } from "../../src/ui/theme.ts";

export default function Settings() {
  const app = useApp();
  const { t, i18n, settings, update, profile } = app;
  const [denied, setDenied] = useState(false);
  const [language, setLanguage] = useState(false);
  const setNotifications = async (on: boolean) => {
    if (on) setDenied(!(await allowReminders(app, true)));
    else await muteReminders(app);
  };
  return (
    <BarScreen bar={{ title: t("me2.look") }}>
      <View>
        <SectionTitle title={t("m.settings.theme")} />
        <View style={{ flexDirection: "row", gap: 10 }}>
          {(["system", "light", "dark"] as ThemePref[]).map((v) => (
            <ThemeCard key={v} pref={v} selected={settings.theme === v} label={v === "system" ? t("m.common.system") : t(`m.settings.theme.${v}`)} onPress={() => update((s) => ({ ...s, theme: v }))} />
          ))}
        </View>
      </View>
      <SettingsPanel>
        <SettingRow icon="language" hue="teal" label={t("m.settings.language")} value={settings.locale === "system" ? t("m.common.system") : i18n.localeName(settings.locale)} onPress={() => setLanguage(true)} />
        {settings.onboarding.basicMode ? null : (
          <SettingToggle icon="alarm" hue="coral" label={t("m.settings.notifications")} desc={t("m.settings.notifications.desc")} value={settings.notifications.granted} onChange={(v) => void setNotifications(v)} />
        )}
        <SettingRow
          icon="reset"
          hue="ink"
          label={t("m.settings.resetOnboarding")}
          onPress={() => {
            update((s) => ({ ...s, onboarding: onboardingAgain(s.onboarding) }));
            router.replace("/onboarding");
          }}
        />
      </SettingsPanel>
      {denied && !settings.notifications.granted ? <Banner kind="warning" text={t("m.settings.notifications.denied")} action={{ label: t("m.common.openSettings"), onPress: openNotificationSettings }} /> : null}
      <ChoiceSheet<"system" | Locale>
        visible={language}
        title={t("m.settings.language")}
        options={[{ value: "system" as const, label: t("m.common.system") }, ...availableLocales(profile).map((l: Locale) => ({ value: l, label: i18n.localeName(l) }))]}
        value={settings.locale}
        onPick={(l) => update((s) => ({ ...s, locale: l }))}
        onClose={() => setLanguage(false)}
      />
    </BarScreen>
  );
}

/** A small picture of the app in light, dark or half of each. */
function ThemeCard({ pref, label, selected, onPress }: { pref: ThemePref; label: string; selected: boolean; onPress: () => void }) {
  const { c, shadow } = useTheme();
  const half = (scheme: "light" | "dark") => {
    const x = colorsFor(scheme);
    const ground = themeFor(scheme, "canvas");
    return (
      <View style={{ flex: 1, backgroundColor: ground.c.bg, backgroundImage: ground.fx.canvas, padding: 9, gap: 6, justifyContent: "flex-end" }}>
        <View style={{ height: 7, width: "62%", borderRadius: 4, backgroundColor: ground.c.text, opacity: 0.85 }} />
        <View style={{ height: 24, borderRadius: 7, backgroundColor: x.surface, boxShadow: `0 0 0 1px ${x.border}` }} />
        <View style={{ height: 24, borderRadius: 7, backgroundColor: x.surface, boxShadow: `0 0 0 1px ${x.border}` }} />
        <View style={{ height: 11, borderRadius: 6, backgroundColor: x.accent }} />
      </View>
    );
  };
  return (
    <Press accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: selected }} onPress={onPress} ripple={false} scaleOnAndroid style={{ flex: 1, gap: 9, alignItems: "center" }}>
      <View style={{ alignSelf: "stretch", height: 118, borderRadius: radius.lg, overflow: "hidden", flexDirection: "row", boxShadow: selected ? `0 0 0 2.5px ${c.primary}` : shadow.sm }}>{pref === "system" ? [<View key="l" style={{ flex: 1, flexDirection: "row" }}>{half("light")}</View>, <View key="d" style={{ flex: 1, flexDirection: "row" }}>{half("dark")}</View>] : half(pref)}</View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        {selected ? <Icon name="checkCircle" size={17} color={c.primary} /> : null}
        <Txt v="subhead" color={selected ? c.primaryText : c.textSecondary} weight={selected ? "600" : "500"} lines={1}>
          {label}
        </Txt>
      </View>
    </Press>
  );
}
