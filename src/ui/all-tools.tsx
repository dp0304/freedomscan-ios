/** Every tool as an icon, grouped by what it is for (the camera's sheet). */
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
          <SectionTitle title={t(`al.${g.id}`)} />
          <ToolGrid tools={g.tools} size={44} onTool={onTool} />
        </View>
      ))}
    </View>
  );
}
