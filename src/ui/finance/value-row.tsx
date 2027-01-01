/** A name and its value in a list of facts; a dot when somebody should look at it. */

import { useApp } from "../../state/app.tsx";
import { Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { View } from "../ground.tsx";
import { useTheme } from "../theme.ts";

export function ValueRow({ label, value, doubt, tabular, onPress }: { label: string; value: string | null; doubt?: boolean; tabular?: boolean; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={[label, value ?? t("fi.empty"), doubt ? t("fi.doubt") : ""].filter(Boolean).join(", ")} onPress={onPress} feedback="highlight" style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 10 }}>
      <Txt v="callout" color={c.textSecondary} lines={2} style={{ width: 92 }}>
        {label}
      </Txt>
      <Txt v="body" lines={3} tabular={tabular} color={value ? c.text : c.textTertiary} style={{ flex: 1, textAlign: "right" }}>
        {value ?? t("fi.empty")}
      </Txt>
      {doubt ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.warning, marginLeft: -4 }} /> : null}
    </Press>
  );
}
