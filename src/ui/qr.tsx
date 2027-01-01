/** A QR code, always dark on white with its quiet zone: cameras don't read light codes on dark. */
import { encodeQr } from "@freedomscan/studio/qr";
import { useMemo } from "react";
import Svg, { Path } from "react-native-svg";
import { Surface } from "./ground.tsx";
import { colorsFor, radius, useTheme } from "./theme.ts";

const QUIET = 3;
const INK = colorsFor("light").text;

export function QrCode({ text, size, label }: { text: string; size: number; label: string }) {
  const { c } = useTheme();
  const { d, n } = useMemo(() => {
    const qr = encodeQr(text, { level: "M" });
    let path = "";
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (!qr.isDark(x, y)) continue;
        const from = x;
        while (x + 1 < qr.size && qr.isDark(x + 1, y)) x++;
        path += `M${from + QUIET} ${y + QUIET}h${x - from + 1}v1h-${x - from + 1}z`;
      }
    }
    return { d: path, n: qr.size + 2 * QUIET };
  }, [text]);
  return (
    <Surface accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: size, height: size, borderRadius: radius.md, backgroundColor: c.paper, overflow: "hidden" }}>
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
        <Path d={d} fill={INK} />
      </Svg>
    </Surface>
  );
}
