/** 識別公式: `?page=` is the key of the page to start with. */
import { Stack, useLocalSearchParams } from "expo-router";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { FormulaView } from "../../../src/ui/formula/formulas.tsx";
import { Canvas } from "../../../src/ui/ground.tsx";
import { EmptyState } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";

export default function FormulaScreen() {
  const { id, page } = useLocalSearchParams<{ id: string; page?: string }>();
  const { t } = useApp();
  const open = useDocument(id);
  return (
    <Canvas>
      <Stack.Screen options={{ headerShown: false }} />
      {open ? <FormulaView key={open.doc.id} open={open} first={page} /> : null}
      {open === null ? (
        <>
          <NavBar title={t("tool2.formula")} />
          <EmptyState icon="doc" title={t("er.gone")} />
        </>
      ) : null}
    </Canvas>
  );
}
