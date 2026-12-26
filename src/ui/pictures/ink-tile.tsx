/** A kind of handwriting as a scribble in its colour; one that goes is faint and crossed by the eraser. */
import { View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import type { InkKind } from "../../lib/pictures/ink-kinds.ts";
import { Icon } from "../icons.tsx";
import { useTheme } from "../theme.ts";
import { OptionTile } from "./studio.tsx";

const SCRIBBLE = "M4 21 C8 8 13 8 13 18 C13 27 19 27 21 17 C23 9 28 10 27 18 C26 27 33 26 35 18 C37 11 42 12 42 18 C42 23 46 23 48 19";

export function InkTile({ kind, label, goes, onPress }: { kind: InkKind; label: string; goes: boolean; onPress: () => void }) {
  const { c, scheme } = useTheme();
  const dark = scheme === "dark";
  const tone: Record<InkKind, string> = {
    blue: dark ? "#7EA2FF" : "#2C56C9",
    red: dark ? "#FF8A7F" : "#D0342A",
    pencil: dark ? "#A9AFBA" : "#80858F",
    other: dark ? "#C79BFF" : "#7A3FC4",
    marker: dark ? "#C9A93B" : "#FFD84A",
    stamp: dark ? "#FF8A7F" : "#D0342A",
    black: dark ? "#EDEFF4" : "#1B1F27",
  };
  const ink = tone[kind];
  return (
    <OptionTile label={label} on={goes} onPress={onPress} width={70} height={54}>
      <View style={{ opacity: goes ? 0.36 : 1 }}>
        <Svg width={52} height={34} viewBox="0 0 52 34">
          {kind === "stamp" ? (
            <>
              <Circle cx={26} cy={17} r={14} stroke={ink} strokeWidth={2.4} fill="none" />
              <Path d="M26 9.5 L28.2 14.6 L33.6 15 L29.4 18.5 L30.8 23.8 L26 20.9 L21.2 23.8 L22.6 18.5 L18.4 15 L23.8 14.6 Z" fill={ink} />
            </>
          ) : kind === "marker" ? (
            <>
              <Rect x={3} y={9} width={46} height={16} rx={3} fill={ink} />
              <Path d="M8 17 H44" stroke={dark ? "#14171F" : "#3A3F4B"} strokeWidth={2.4} strokeLinecap="round" />
            </>
          ) : (
            <Path d={SCRIBBLE} stroke={ink} strokeWidth={kind === "pencil" ? 1.7 : 2.8} strokeLinecap="round" fill="none" />
          )}
        </Svg>
      </View>
      {goes ? (
        <View style={{ position: "absolute", right: 5, bottom: 4 }}>
          <Icon name="eraser" size={17} color={c.primary} filled />
        </View>
      ) : null}
    </OptionTile>
  );
}
