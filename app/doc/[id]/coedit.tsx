/** 一鍵協改: names, dates, amounts and other words changed everywhere in a document. */
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { useDocument } from "../../../src/state/docs.ts";
import { Canvas } from "../../../src/ui/ground.tsx";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { Coedit } from "../../../src/ui/words/coedit.tsx";

export default function CoeditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const open = useDocument(id);
  useEffect(() => {
    if (open === null) goBack();
  }, [open === null]);
  return (
    <Canvas>
      <Stack.Screen options={{ headerShown: false }} />
      {open ? <Coedit key={open.doc.id} open={open} /> : null}
    </Canvas>
  );
}
