/** App lock, the ID wallet's lock, what leaves the phone and when, and the privacy policy. */
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { withdrawConsent } from "../../src/lib/onboarding.ts";
import { APP_LOCK_TIMEOUTS } from "../../src/lib/settings.ts";
import { isoDateTimeLocal } from "../../src/lib/time.ts";
import { canShareLibrary } from "../../src/native/entry.ts";
import { authenticate, hasNoScreenLock } from "../../src/native/platform.ts";
import { useApp } from "../../src/state/app.tsx";
import { Panel, SectionTitle } from "../../src/ui/art.tsx";
import { leaveBasicMode } from "../../src/ui/basic-mode.tsx";
import { ChoiceSheet } from "../../src/ui/edit-sheets.tsx";
import { Icon, type IconName } from "../../src/ui/icons.tsx";
import { Txt } from "../../src/ui/kit.tsx";
import { BarScreen } from "../../src/ui/nav-bar.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "../../src/ui/setting-row.tsx";
import { useTheme } from "../../src/ui/theme.ts";

const FACTS: readonly { icon: IconName; key: string; stays: boolean }[] = [
  { icon: "device", key: "pv.scan", stays: true },
  { icon: "device", key: "pv.text", stays: true },
  { icon: "cloud", key: "pv.sync", stays: false },
  { icon: "sparkle", key: "pv.ai", stays: false },
];

export default function Privacy() {
  const { t, i18n, settings, update } = useApp();
  const { c } = useTheme();
  const [available, setAvailable] = useState(false);
  const [picker, setPicker] = useState(false);
  useEffect(() => {
    const look = () => void hasNoScreenLock().then((none) => setAvailable(!none));
    look();
    // Back from the settings of the phone, where a screen lock was just set.
    const sub = AppState.addEventListener("change", (state) => void (state === "active" && look()));
    return () => sub.remove();
  }, []);
  const o = settings.onboarding;
  const lockLabel = (sec: number) => (sec === 0 ? t("m.settings.appLock.immediately") : t("m.settings.appLock.minutes", { count: sec / 60 }));
  const setLock = async (what: "app" | "wallet", on: boolean) => {
    if (!(await authenticate(t(what === "app" ? "m.settings.appLock" : "wl.lock"), t("common.cancel")))) return;
    update((s) => (what === "app" ? { ...s, appLock: { ...s.appLock, enabled: on } } : { ...s, walletLock: on }));
  };
  return (
    <BarScreen bar={{ title: t("me2.privacy") }}>
      <SettingsPanel footer={available ? undefined : t("m.settings.appLock.unavailable")}>
        <SettingToggle icon="lock" hue="emerald" label={t("m.settings.appLock")} desc={t("m.settings.appLock.desc")} value={settings.appLock.enabled} disabled={!available} onChange={(v) => void setLock("app", v)} />
        {settings.appLock.enabled ? <SettingRow icon="timer" hue="sky" label={t("m.settings.appLock.after")} value={lockLabel(settings.appLock.timeoutSec)} onPress={() => setPicker(true)} /> : null}
        <SettingToggle icon="idCard" hue="teal" label={t("wl.lock")} desc={t("wl.lock.d")} value={settings.walletLock} disabled={!available} onChange={(v) => void setLock("wallet", v)} />
      </SettingsPanel>

      {canShareLibrary ? (
        <SettingsPanel>
          <SettingToggle
            icon="folder"
            hue="sky"
            label={t("pv.picker")}
            desc={t(settings.appLock.enabled ? "pv.picker.lock" : "pv.picker.d")}
            value={settings.inPicker && !settings.appLock.enabled}
            disabled={settings.appLock.enabled}
            onChange={(inPicker) => update((s) => ({ ...s, inPicker }))}
          />
        </SettingsPanel>
      ) : null}

      <View>
        <SectionTitle title={t("pv.title")} />
        <Panel style={{ padding: 16, gap: 16 }}>
          {FACTS.map((f) => (
            <View key={f.key} style={{ flexDirection: "row", gap: 12 }}>
              <Icon name={f.icon} size={21} color={f.stays ? c.success : c.warning} />
              <View style={{ flex: 1, gap: 1 }}>
                <Txt v="secondary" weight="600">
                  {t(f.key)}
                </Txt>
                <Txt v="footnote" color={c.textSecondary}>
                  {t(`${f.key}.d`)}
                </Txt>
              </View>
            </View>
          ))}
        </Panel>
      </View>

      <SettingsPanel title={t("m.settings.privacy")} footer={o.requiresConsent && o.consent === "agreed" ? t("m.settings.consent.agreed", { date: o.consentAt ? i18n.date(o.consentAt) : "" }) : undefined}>
        {o.requiresConsent && o.consent !== "agreed" ? (
          <SettingRow icon="checkCircle" hue="emerald" label={t("m.settings.consent.agreeNow")} onPress={leaveBasicMode} />
        ) : (
          <SettingRow icon="privacy" hue="cobalt" label={t("pv.policy")} onPress={() => router.push("/legal?doc=privacy" as never)} />
        )}
        <SettingRow icon="doc" hue="ink" label={t("lg.terms")} onPress={() => router.push("/legal?doc=terms" as never)} />
        <SettingRow icon="code" hue="violet" label={t("li.title")} onPress={() => router.push("/me/licences" as never)} />
        {o.requiresConsent && o.consent === "agreed" ? (
          <SettingRow icon="close" hue="coral" danger label={t("m.settings.consent.withdraw")} chevron={false} onPress={() => update((s) => ({ ...s, onboarding: withdrawConsent(s.onboarding, isoDateTimeLocal(new Date())) }))} />
        ) : null}
      </SettingsPanel>

      <ChoiceSheet
        visible={picker}
        title={t("m.settings.appLock.after")}
        options={APP_LOCK_TIMEOUTS.map((sec) => ({ value: String(sec), label: lockLabel(sec) }))}
        value={String(settings.appLock.timeoutSec)}
        onPick={(sec) => update((s) => ({ ...s, appLock: { ...s.appLock, timeoutSec: Number(sec) } }))}
        onClose={() => setPicker(false)}
      />
    </BarScreen>
  );
}
