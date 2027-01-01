/** Slanted lines: the part of a bar that is still empty. Lies under the filled part and takes the size of its parent. */
import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, Line, Pattern, Rect } from "react-native-svg";
import { hatch, useTheme } from "./theme.ts";

export function Hatch({ gap = hatch.gap, color }: { gap?: number; color?: string }) {
  const { fx } = useTheme();
  const id = `hatch${useId().replace(/\W/g, "")}`;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id={id} width={gap} height={gap} patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
            <Line x1={gap / 2} y1={0} x2={gap / 2} y2={gap} stroke={color ?? fx.hatch} strokeWidth={hatch.width} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
