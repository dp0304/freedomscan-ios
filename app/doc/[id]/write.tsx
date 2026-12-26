/** The writing tools of a document: `?task=proofread` (糾錯), `polish` (潤色) or `beautify` (美化排版). */
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useDocument } from "../../../src/state/docs.ts";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { useTheme } from "../../../src/ui/theme.ts";
import { Beautify } from "../../../src/ui/words/beautify.tsx";
import { Polish } from "../../../src/ui/words/polish.tsx";
import { Proof } from "../../../src/ui/words/proof.tsx";

const TASKS = { proofread: Proof, polish: Polish, beautify: Beautify };

export default function WriteScreen() {
  const { id, task } = useLocalSearchParams<{ id: string; task?: string }>();
  const { c } = useTheme();
  const open = useDocument(id);
  // Deleted meanwhile, or never there.
  useEffect(() => {
    if (open === null) goBack();
  }, [open === null]);
  const Task = TASKS[(task ?? "proofread") as keyof typeof TASKS] ?? Proof;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      {open ? <Task key={open.doc.id} open={open} /> : null}
    </View>
  );
}
