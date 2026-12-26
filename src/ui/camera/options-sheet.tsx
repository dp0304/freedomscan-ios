/** Everything about the camera that is set once: automatic shutter, quality, grid, sound, what comes after. */
import { router } from "expo-router";
import { View } from "react-native";
import { liveScan } from "../../native/scan-camera.tsx";
import { canSpeak } from "../../native/speech.ts";
import { useApp } from "../../state/app.tsx";
import { Segmented, Sheet, Txt } from "../kit.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "../setting-row.tsx";
import { useTheme } from "../theme.ts";
import type { CameraPrefs } from "../../lib/settings.ts";

export function CameraOptions({ visible, onClose, onPrefs }: { visible: boolean; onClose: () => void; onPrefs: (patch: Partial<CameraPrefs>) => void }) {
  const { t, settings, update } = useApp();
  const { c } = useTheme();
  const prefs = settings.camera;
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ca.options")} closeLabel={t("common.close")} background={c.bg}>
      <View style={{ gap: 16, paddingBottom: 8 }}>
        <SettingsPanel>
          {liveScan ? <SettingToggle icon="autoShot" hue="cobalt" label={t("ca.auto")} desc={t("ca.auto.d")} value={prefs.auto} onChange={(auto) => onPrefs({ auto })} /> : null}
          <SettingToggle icon="hd" hue="violet" label={t("ca.hd")} desc={t("ca.hd.d")} value={prefs.hd} onChange={(hd) => onPrefs({ hd })} />
          <SettingToggle icon="gridLines" hue="teal" label={t("ca.grid")} value={prefs.grid} onChange={(grid) => onPrefs({ grid })} />
          <SettingToggle icon="speak" hue="amber" label={t("ca.sound")} value={prefs.sound} onChange={(sound) => onPrefs({ sound })} />
          {canSpeak ? <SettingToggle icon="voice" hue="pink" label={t("ca.voice")} desc={t("ca.voice.d")} value={prefs.voice} onChange={(voice) => onPrefs({ voice })} /> : null}
        </SettingsPanel>
        <View style={{ gap: 8 }}>
          <Txt v="subhead" color={c.textSecondary} style={{ paddingHorizontal: 4 }}>
            {t("ca.after")}
          </Txt>
          <Segmented
            options={[
              { value: "review", label: t("ca.after.review") },
              { value: "save", label: t("ca.after.save") },
            ]}
            value={settings.afterCapture}
            onChange={(afterCapture) => update((s) => ({ ...s, afterCapture }))}
          />
        </View>
        <SettingsPanel>
          <SettingRow
            icon="help"
            hue="sky"
            label={t("ca.tips")}
            onPress={() => {
              onClose();
              router.push("/guide?open=scan" as never);
            }}
          />
        </SettingsPanel>
      </View>
    </Sheet>
  );
}
