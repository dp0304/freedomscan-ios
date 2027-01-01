/** Small drawings of the six looks: the top of a page as it will be printed, so its colours are fixed. */
import { View, type DimensionValue } from "react-native";
import type { SheetLook } from "../../lib/words/sheet-html.ts";
import { Surface } from "../ground.tsx";
import { useTheme } from "../theme.ts";

interface Ink {
  title: string;
  accent: string;
  line: string;
  soft?: string;
}
const INKS: Record<SheetLook, Ink> = {
  clean: { title: "#1D2433", accent: "#2F5BEA", line: "#C3CAD8" },
  classic: { title: "#1A1A1A", accent: "#1A1A1A", line: "#BDBDBD" },
  band: { title: "#FFFFFF", accent: "#2F5BEA", line: "#C3CEEA", soft: "#E3EAFF" },
  warm: { title: "#7D3410", accent: "#E9A877", line: "#DCCBBE", soft: "#FFDFC4" },
  official: { title: "#000000", accent: "#000000", line: "#ADADAD" },
  compact: { title: "#1F2933", accent: "#0F766E", line: "#BCC8C7" },
};

function Bar({ w, h = 1.6, color, left, top = 0 }: { w: DimensionValue; h?: number; color: string; left?: number; top?: number }) {
  return <View style={{ width: w, height: h, borderRadius: h / 2, backgroundColor: color, marginLeft: left, marginTop: top }} />;
}

export function LookDrawing({ look }: { look: SheetLook }) {
  const { shadow } = useTheme();
  const ink = INKS[look];
  const lines = (n: number, first?: number) => Array.from({ length: n }, (_, i) => <Bar key={i} w={i === 0 && first ? 36 - first : i === n - 1 ? "62%" : "100%"} left={i === 0 ? first : undefined} color={ink.line} />);
  return (
    <Surface style={{ width: 48, height: 58, marginTop: 10, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: "#FFFFFF", boxShadow: shadow.sm, paddingHorizontal: 6, paddingTop: 7, gap: 3 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {look === "clean" ? (
        <>
          <Bar w={25} h={4} color={ink.title} />
          <Bar w={9} h={1.6} color={ink.accent} />
          <View style={{ height: 1 }} />
          {lines(3)}
          <Bar w={16} h={2.6} color={ink.title} top={2} />
          {lines(3)}
        </>
      ) : look === "classic" ? (
        <>
          <View style={{ alignItems: "center", gap: 2.4 }}>
            <Bar w={24} h={3.6} color={ink.title} />
            <View style={{ width: "100%", height: 2.6, borderTopWidth: 0.6, borderBottomWidth: 1, borderColor: ink.accent }} />
          </View>
          <View style={{ height: 0.5 }} />
          {lines(4, 5)}
          <Bar w={15} h={2.6} color={ink.title} top={1.6} />
          {lines(3, 5)}
        </>
      ) : look === "band" ? (
        <>
          <View style={{ height: 13, marginHorizontal: -2, marginTop: -2, borderRadius: 2.5, justifyContent: "center", paddingLeft: 4, backgroundColor: ink.accent, backgroundImage: "linear-gradient(118deg, #17358F 0%, #2F5BEA 100%)" }}>
            <Bar w={20} h={3.2} color={ink.title} />
          </View>
          {lines(2)}
          <View style={{ height: 5.5, marginTop: 1, borderLeftWidth: 1.6, borderLeftColor: ink.accent, backgroundColor: ink.soft }} />
          {lines(3)}
        </>
      ) : look === "warm" ? (
        <>
          <View>
            <View style={{ position: "absolute", left: -1, top: 2.6, width: 27, height: 3, backgroundColor: ink.soft }} />
            <Bar w={25} h={4} color={ink.title} />
          </View>
          <View style={{ height: 0.5 }} />
          {lines(2)}
          <View style={{ width: 19, height: 6, borderRadius: 3, marginTop: 1, backgroundColor: ink.soft, justifyContent: "center", paddingLeft: 3.5 }}>
            <Bar w={12} h={1.8} color={ink.accent} />
          </View>
          {lines(3)}
        </>
      ) : look === "official" ? (
        <>
          <View style={{ alignItems: "center", paddingBottom: 2 }}>
            <Bar w={26} h={4} color={ink.title} />
          </View>
          {lines(3, 5)}
          <View style={{ height: 17, marginTop: 1.5, borderWidth: 0.7, borderColor: ink.accent }}>
            <View style={{ position: "absolute", left: 11, top: 0, bottom: 0, width: 0.6, backgroundColor: ink.accent }} />
            <View style={{ position: "absolute", left: 0, right: 0, top: 4.8, height: 0.6, backgroundColor: ink.accent }} />
            <View style={{ position: "absolute", left: 0, right: 0, top: 10, height: 0.6, backgroundColor: ink.accent }} />
          </View>
        </>
      ) : (
        <>
          <Bar w={26} h={3.6} color={ink.title} />
          <Bar w="100%" h={1.2} color={ink.accent} />
          <View style={{ flexDirection: "row", gap: 3.5, marginTop: 1 }}>
            {[0, 1].map((k) => (
              <View key={k} style={{ flex: 1, gap: 2.4 }}>
                <Bar w={10} h={2} color={ink.accent} />
                {Array.from({ length: 4 }, (_, i) => (
                  <Bar key={i} w={i === 3 ? "60%" : "100%"} h={1.3} color={ink.line} />
                ))}
                <Bar w={8} h={2} color={ink.accent} top={0.6} />
                {Array.from({ length: 3 }, (_, i) => (
                  <Bar key={i} w="100%" h={1.3} color={ink.line} />
                ))}
              </View>
            ))}
          </View>
        </>
      )}
    </Surface>
  );
}
