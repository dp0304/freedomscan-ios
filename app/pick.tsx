/** Choose a saved document, then run a tool on it (`?tool=word`). */
import { router, useLocalSearchParams } from "expo-router";
import type { ToolId } from "../src/lib/tools.ts";
import { useApp } from "../src/state/app.tsx";
import { DocPicker } from "../src/ui/doc-picker.tsx";
import { Canvas } from "../src/ui/ground.tsx";
import { NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { openToolOn } from "../src/ui/navigate.ts";

export default function Pick() {
  const { tool } = useLocalSearchParams<{ tool: ToolId }>();
  const { t } = useApp();
  const { under, onScroll } = useUnder();
  return (
    <Canvas>
      <NavBar title={t("pk.title")} subtitle={t(`tool2.${tool}`)} line={under} />
      <DocPicker onScroll={onScroll} onPick={(d) => (router.canGoBack() ? openToolOn(tool, d.id, "replace") : openToolOn(tool, d.id))} />
    </Canvas>
  );
}
