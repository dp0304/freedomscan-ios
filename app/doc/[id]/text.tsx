/** 提取文字: `?page=` is the key of the page to start with, `?contact=1` opens what a business card gives the address book. */
import { Stack, useLocalSearchParams } from "expo-router";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { Canvas } from "../../../src/ui/ground.tsx";
import { EmptyState } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";
import { Reader } from "../../../src/ui/read/reader.tsx";

export default function TextScreen() {
  const { id, page, contact } = useLocalSearchParams<{ id: string; page?: string; contact?: string }>();
  const { t } = useApp();
  const open = useDocument(id);
  return (
    <Canvas>
      <Stack.Screen options={{ headerShown: false }} />
      {open ? <Reader key={open.doc.id} open={open} first={page} contactFirst={contact === "1"} /> : null}
      {open === null ? (
        <>
          <NavBar title={t("tool2.text")} />
          <EmptyState icon="doc" title={t("er.gone")} />
        </>
      ) : null}
    </Canvas>
  );
}
