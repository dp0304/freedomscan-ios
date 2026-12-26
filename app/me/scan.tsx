/** How the camera behaves and how new pages look. */
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { isLook, lookLabel, LOOKS } from "../../src/lib/looks.ts";
import { DEFAULT_CAMERA_PREFS, type AfterCapture, type CameraPrefs } from "../../src/lib/settings.ts";
import { canOfferTile, canOfferWidget, hasTile, hasWidget, offerTile, offerWidget } from "../../src/native/entry.ts";
import { canSpeak } from "../../src/native/speech.ts";
import { useApp } from "../../src/state/app.tsx";
import { ChoiceSheet } from "../../src/ui/edit-sheets.tsx";
import { BarScreen } from "../../src/ui/nav-bar.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "../../src/ui/setting-row.tsx";

export default function ScanSettings() {
  const { t, settings, update } = useApp();
  const cam = settings.camera ?? DEFAULT_CAMERA_PREFS;
  const [picker, setPicker] = useState<"after" | "look" | null>(null);
  const look = isLook(cam.look) ? cam.look : null;
  const [tile, setTile] = useState(hasTile);
  const [widget, setWidget] = useState(hasWidget);
  // It can be added and taken away by hand, too.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      setTile(hasTile());
      setWidget(hasWidget());
    });
    return () => sub.remove();
  }, []);
  const set = (patch: Partial<CameraPrefs>) => update((s) => ({ ...s, camera: { ...s.camera, ...patch } }));
  return (
    <BarScreen bar={{ title: t("me2.scan") }}>
      <SettingsPanel title={t("ss.camera")}>
        <SettingToggle icon="autoShot" hue="cobalt" label={t("ss.auto")} desc={t("ss.auto.d")} value={cam.auto} onChange={(auto) => set({ auto })} />
        <SettingToggle icon="hd" hue="violet" label={t("ss.hd")} desc={t("ss.hd.d")} value={cam.hd} onChange={(hd) => set({ hd })} />
        <SettingToggle icon="gridLines" hue="sky" label={t("ss.grid")} value={cam.grid} onChange={(grid) => set({ grid })} />
        <SettingToggle icon="speak" hue="amber" label={t("ss.sound")} value={cam.sound} onChange={(sound) => set({ sound })} />
        {canSpeak ? <SettingToggle icon="voice" hue="pink" label={t("ca.voice")} desc={t("ca.voice.d")} value={cam.voice} onChange={(voice) => set({ voice })} /> : null}
      </SettingsPanel>
      <SettingsPanel title={t("ss.pages")}>
        <SettingRow icon="filter" hue="pink" label={t("ca.look")} value={t(look ? lookLabel(look) : "ca.look.auto")} onPress={() => setPicker("look")} />
        <SettingRow icon="layers" hue="emerald" label={t("m.settings.afterCapture")} value={t(`m.settings.afterCapture.${settings.afterCapture}`)} onPress={() => setPicker("after")} />
      </SettingsPanel>
      {canOfferTile || canOfferWidget() ? (
        <SettingsPanel title={t("ss.entry")}>
          {canOfferWidget() ? <SettingRow icon="widget" hue="cobalt" label={t("ss.widget")} desc={t("ss.widget.d")} value={t(widget ? "ss.tile.there" : "ss.tile.add")} onPress={() => void offerWidget()} /> : null}
          {canOfferTile ? <SettingRow icon="tile" hue="teal" label={t("ss.tile")} desc={t("ss.tile.d")} value={t(tile ? "ss.tile.there" : "ss.tile.add")} onPress={tile ? undefined : () => void offerTile(t).then(setTile, () => undefined)} /> : null}
        </SettingsPanel>
      ) : null}
      <ChoiceSheet<string>
        visible={picker === "look"}
        title={t("ca.look")}
        options={[{ value: "", label: t("ca.look.auto"), desc: t("ss.look.auto.d") }, ...LOOKS.map((f) => ({ value: f as string, label: t(lookLabel(f)) }))]}
        value={look ?? ""}
        onPick={(v) => set({ look: isLook(v) ? v : null })}
        onClose={() => setPicker(null)}
      />
      <ChoiceSheet<AfterCapture>
        visible={picker === "after"}
        title={t("m.settings.afterCapture")}
        options={(["review", "save"] as AfterCapture[]).map((v) => ({ value: v, label: t(`m.settings.afterCapture.${v}`) }))}
        value={settings.afterCapture}
        onPick={(v) => update((s) => ({ ...s, afterCapture: v }))}
        onClose={() => setPicker(null)}
      />
    </BarScreen>
  );
}
