/** P 圖檢測: where a picture or a PDF may have been altered. `?page=` is the key of the page to start with. */
import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { EmptyState } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";
import { Checker } from "../../../src/ui/tamper/checker.tsx";
import { useTheme } from "../../../src/ui/theme.ts";

export default function TamperScreen() {
  const { id, page } = useLocalSearchParams<{ id: string; page?: string }>();
  const { t } = useApp();
  const { c } = useTheme();
  const open = useDocument(id);
  const ready = open && open.state.pages.length > 0;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      {ready ? <Checker key={open.doc.id} open={open} first={page} /> : <NavBar title={t("tool2.tamper")} />}
      {open === null ? <EmptyState icon="doc" title={t("er.gone")} /> : null}
    </View>
  );
}
