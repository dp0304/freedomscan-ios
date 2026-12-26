/** "A folder on this phone": a second copy of every PDF where the user can see it. Off: opens the folder picker. */
import { useState } from "react";
import { View } from "react-native";
import { canMirror, mirror, useMirror, type MirrorStatus } from "../native/mirror.ts";
import { useApp } from "../state/app.tsx";
import { Icon } from "./icons.tsx";
import { Sheet, Txt } from "./kit.tsx";
import { ProgressBar } from "./progress.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "./setting-row.tsx";
import { useTheme } from "./theme.ts";

const TROUBLE = { gone: "cv.mirror.gone", space: "cv.mirror.space", failed: "cv.mirror.failed" } as const;
const troubled = (m: MirrorStatus): m is MirrorStatus & { state: keyof typeof TROUBLE } => m.state in TROUBLE;

export function MirrorRow() {
  const { t } = useApp();
  const { c } = useTheme();
  const m = useMirror();
  const [open, setOpen] = useState(false);
  if (!canMirror) return null;
  const name = m.folder?.name ?? "";
  // Before the first document (onboarding, empty library) the folder's name says enough.
  const count = m.total === 0 ? null : m.state === "working" ? t("cv.mirror.working", { done: m.done, total: m.total }) : t("cv.mirror.in", { count: m.done });
  const desc = m.state === "off" ? t("cv.mirror.d") : troubled(m) ? t(TROUBLE[m.state], { name }) : [name, count].filter(Boolean).join(" · ");
  return (
    <>
      <SettingRow
        icon="folder"
        hue="amber"
        label={t("cv.mirror")}
        desc={desc}
        right={troubled(m) ? <Icon name="warning" size={20} color={c.warning} /> : null}
        onPress={() => (m.state === "off" ? void mirror.choose() : setOpen(true))}
      />
      <MirrorSheet open={open && m.state !== "off"} m={m} onClose={() => setOpen(false)} />
    </>
  );
}

function MirrorSheet({ open, m, onClose }: { open: boolean; m: MirrorStatus; onClose: () => void }) {
  const { t, settings } = useApp();
  const { c } = useTheme();
  const name = m.folder?.name ?? "";
  // The system's picker can't open over a sheet: first one, then the other.
  const later = (fn: () => void) => () => {
    onClose();
    setTimeout(fn, 330);
  };
  return (
    <Sheet visible={open} onClose={onClose} title={name || t("cv.mirror")} closeLabel={t("common.close")} background={c.bg}>
      <View style={{ gap: 18, paddingBottom: 8 }}>
        <View style={{ gap: 10, paddingHorizontal: 4 }}>
          {troubled(m) ? (
            <Txt v="callout" color={c.warning}>
              {t(TROUBLE[m.state], { name })}
            </Txt>
          ) : (
            <Txt v="secondary" color={c.textSecondary} tabular>
              {m.state === "working" ? t("cv.mirror.working", { done: m.done, total: m.total }) : [t("cv.mirror.in", { count: m.done }), m.left > 0 ? t("cv.mirror.left", { count: m.left }) : t("cv.mirror.follows")].join("\n")}
            </Txt>
          )}
          {m.state === "working" ? <ProgressBar value={m.total > 0 ? m.done / m.total : null} width={280} /> : null}
        </View>
        <SettingsPanel>
          {m.state === "gone" ? null : <SettingToggle icon="shield" hue="sky" label={t("cv.mirror.sensitive")} desc={t("cv.mirror.sensitive.d")} value={settings.mirror?.sensitive ?? false} onChange={mirror.setSensitive} />}
          <SettingRow icon="folder" hue="amber" label={t(m.state === "gone" ? "cv.mirror.again" : "cv.mirror.change")} onPress={later(() => void mirror.choose())} />
          <SettingRow icon="sync" hue="emerald" label={t("cv.mirror.now")} onPress={() => mirror.runNow()} chevron={false} />
          <SettingRow icon="close" hue="ink" label={t("cv.mirror.off")} desc={t("cv.mirror.off.d")} danger onPress={later(mirror.turnOff)} chevron={false} />
        </SettingsPanel>
      </View>
    </Sheet>
  );
}
