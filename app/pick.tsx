/** Choose a saved document, then run a tool on it (`?tool=word`). */
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import type { ToolId } from "../src/lib/tools.ts";
import { useApp } from "../src/state/app.tsx";
import { DocPicker } from "../src/ui/doc-picker.tsx";
import { NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { openToolOn } from "../src/ui/navigate.ts";
import { useTheme } from "../src/ui/theme.ts";

export default function Pick() {
  const { tool } = useLocalSearchParams<{ tool: ToolId }>();
  const { t } = useApp();
  const { c } = useTheme();
  const { under, onScroll } = useUnder();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={t("pk.title")} subtitle={t(`tool2.${tool}`)} line={under} />
      <DocPicker onScroll={onScroll} onPick={(d) => (router.canGoBack() ? openToolOn(tool, d.id, "replace") : openToolOn(tool, d.id))} />
    </View>
  );
}
