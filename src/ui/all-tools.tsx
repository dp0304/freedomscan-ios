/** Every tool as an icon, grouped by what it is for (camera sheet, toolbox search page). */
import { View } from "react-native";
import { ALL_TOOLS, type ToolId } from "../lib/tools.ts";
import { useApp } from "../state/app.tsx";
import { SectionTitle, ToolGrid } from "./art.tsx";

export function AllTools({ onTool }: { onTool: (id: ToolId) => void }) {
  const { t } = useApp();
  return (
    <View style={{ gap: 22 }}>
      {ALL_TOOLS.map((g) => (
        <View key={g.id}>
          <SectionTitle title={t(g.id === "photo" ? "tb.photo" : g.id === "special" ? "tb.special" : g.id === "output" ? "tb.more.output" : `tb.${g.id}`)} />
          <ToolGrid tools={g.tools} size={44} onTool={onTool} />
        </View>
      ))}
    </View>
  );
}
