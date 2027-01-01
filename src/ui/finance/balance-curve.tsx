/** How much was there from day to day. A finger on the curve reads it off. */
import { useMemo, useState } from "react";
import { View, type GestureResponderEvent } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from "react-native-svg";
import { useApp } from "../../state/app.tsx";
import { Txt } from "../kit.tsx";
import { useTheme } from "../theme.ts";

const TOP = 10;
const FOOT = 8;

export function BalanceCurve({ points, width, height = 92, money }: { points: readonly { date: string; balance: number }[]; width: number; height?: number; money: (n: number) => string }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const [at, setAt] = useState<number | null>(null);
  const shape = useMemo(() => {
    const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
    const [from, to] = [day(points[0]!.date), day(points.at(-1)!.date)];
    const values = points.map((p) => p.balance);
    const least = Math.min(...values);
    // The area says how much there was, so it stands on zero. An account that hardly moves would be a flat line that way: line only.
    const whole = least < 0.7 * Math.max(...values);
    const [lo, hi] = [whole ? Math.min(0, least) : least, Math.max(...values, whole ? 0 : least)];
    const x = points.map((p) => 5 + (to > from ? (day(p.date) - from) / (to - from) : 0) * (width - 10));
    const up = (v: number) => TOP + (hi > lo ? 1 - (v - lo) / (hi - lo) : 0.5) * (height - TOP - FOOT);
    const y = values.map(up);
    const zero = up(0);
    // A balance stays until the next booking: steps, not slopes.
    const line = points.map((_, i) => (i === 0 ? `M${x[0]} ${y[0]}` : `H${x[i]}V${y[i]}`)).join("");
    return { x, y, line, zero: whole ? zero : null, area: whole ? `${line}V${zero}H${x[0]}Z` : null };
  }, [points, width, height]);
  const find = (e: GestureResponderEvent) => {
    const px = e.nativeEvent.locationX;
    let best = 0;
    // The last booking before the finger.
    shape.x.forEach((x, i) => x <= px + 2 && (best = i));
    setAt(best);
  };
  const i = at ?? points.length - 1;
  const p = points[i]!;
  const first = points[0]!;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <Txt v="footnote" color={c.textSecondary}>
          {at === null ? t("fi.balance.end") : i18n.date(p.date, "medium")}
        </Txt>
        <Txt v="subhead" weight="600" tabular>
          {money(p.balance)}
        </Txt>
      </View>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={t("fi.balance.curve", { from: money(first.balance), to: money(points.at(-1)!.balance) })}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={find}
        onResponderMove={find}
        onResponderRelease={() => setAt(null)}
        onResponderTerminate={() => setAt(null)}
        style={{ width, height }}
      >
        <Svg width={width} height={height} pointerEvents="none">
          <Defs>
            <LinearGradient id="under" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={c.accent} stopOpacity={0.5} />
              <Stop offset="1" stopColor={c.accent} stopOpacity={0.02} />
            </LinearGradient>
          </Defs>
          {shape.area ? <Path d={shape.area} fill="url(#under)" /> : null}
          {shape.zero !== null ? <Line x1={0} x2={width} y1={shape.zero} y2={shape.zero} stroke={c.border} strokeWidth={1} /> : null}
          <Path d={shape.line} stroke={c.primary} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none" />
          {at !== null ? <Line x1={shape.x[i]} x2={shape.x[i]} y1={0} y2={height} stroke={c.borderStrong} strokeWidth={1} /> : null}
          <Circle cx={shape.x[i]} cy={shape.y[i]} r={5} fill={c.primary} stroke={c.surface} strokeWidth={2} />
        </Svg>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Txt v="caption" color={c.textTertiary} tabular>
          {i18n.date(first.date, "medium")}
        </Txt>
        <Txt v="caption" color={c.textTertiary} tabular>
          {i18n.date(points.at(-1)!.date, "medium")}
        </Txt>
      </View>
    </View>
  );
}
