/** One thing somebody should look at: where it stands, what was read, why it is in doubt, and the answers. */
import type { Bounds } from "@freedomscan/ocr";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { PageRef } from "../../state/finance.ts";
import { useApp } from "../../state/app.tsx";
import { Panel } from "../art.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { useTheme } from "../theme.ts";
import { PageCrop } from "./page-crop.tsx";

export interface DoubtAction {
  icon?: IconName;
  label: string;
  main?: boolean;
  onPress: () => void;
}

export function DoubtCard({ page, box, strip, label, value, why, left, actions }: { page: PageRef; box?: Bounds; /** A row across the page, see `PageCrop`. */ strip?: boolean; label: string; value: string; why: string; /** How many there are to look at, this one included. */ left: number; actions: readonly DoubtAction[] }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  return (
    <Panel style={{ padding: 14, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name="warning" size={18} color={c.warning} />
        <Txt v="subhead" weight="600" style={{ flex: 1 }}>
          {t("fi.look", { count: left })}
        </Txt>
      </View>
      <Press accessibilityRole="button" accessibilityLabel={t("fi.place")} ripple={false} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))} onPress={() => router.push(`/doc/${page.docId}/view?page=${page.key}` as never)} style={{ height: 116 }}>
        {width > 0 ? <PageCrop page={page} box={box} width={width} height={116} strip={strip} /> : null}
      </Press>
      <View style={{ gap: 2 }}>
        <Txt v="footnote" color={c.textSecondary}>
          {label}
        </Txt>
        <Txt v="title" lines={2} tabular>
          {value}
        </Txt>
        <Txt v="footnote" color={c.textSecondary} lines={3}>
          {why}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {actions.map((a) => (
          <Button key={a.label} kind={a.main ? "primary" : "tonal"} size="sm" icon={a.icon} title={a.label} onPress={a.onPress} style={{ flex: 1 }} />
        ))}
      </View>
    </Panel>
  );
}
