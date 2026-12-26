/** 一鍵協改: names, dates, amounts and other words changed everywhere in a document. */
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useDocument } from "../../../src/state/docs.ts";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { useTheme } from "../../../src/ui/theme.ts";
import { Coedit } from "../../../src/ui/words/coedit.tsx";

export default function CoeditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const open = useDocument(id);
  useEffect(() => {
    if (open === null) goBack();
  }, [open === null]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      {open ? <Coedit key={open.doc.id} open={open} /> : null}
    </View>
  );
}
