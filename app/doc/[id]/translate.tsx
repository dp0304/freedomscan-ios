/** 拍照翻譯: `?page=` is the key of the page to start with. */
import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { EmptyState } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";
import { useTheme } from "../../../src/ui/theme.ts";
import { TranslatorView } from "../../../src/ui/translate/translator.tsx";

export default function TranslateScreen() {
  const { id, page } = useLocalSearchParams<{ id: string; page?: string }>();
  const { t } = useApp();
  const { c } = useTheme();
  const open = useDocument(id);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      {open ? <TranslatorView key={open.doc.id} open={open} first={page} /> : null}
      {open === null ? (
        <>
          <NavBar title={t("tool2.translate")} />
          <EmptyState icon="doc" title={t("er.gone")} />
        </>
      ) : null}
    </View>
  );
}
