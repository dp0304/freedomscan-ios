/** Places on a checked page: numbered frames, the same thing at another place, and where the signs are strongest. */
import { Image } from "expo-image";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming } from "react-native-reanimated";
import type { PageReport, Spot } from "../../lib/tamper/report.ts";
import { Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { alpha, LIGHT_THEME, onBrand } from "../theme.ts";
import type { PaperView } from "../zoom.tsx";

/** Paper is white in both themes, so the frames keep the colours made for light ground. */
export const spotColor = (s: Pick<Spot, "strong">): string => (s.strong ? LIGHT_THEME.c.danger : LIGHT_THEME.c.warning);

export function Badge({ n, color, size = 22 }: { n: number; color: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, borderWidth: 1.5, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
      <Txt v="label" color={onBrand} lines={1} tabular style={{ fontWeight: "700", fontSize: size * (n > 99 ? 0.4 : 0.54), lineHeight: size * 0.74, letterSpacing: 0 }}>
        {String(n)}
      </Txt>
    </View>
  );
}

const GAP = 4;
const BADGE = 22;

export function SpotOverlay({ spots, chosen, heat, w, h, view }: { spots: readonly Spot[]; chosen: number | null; heat: PageReport["heat"]; w: number; h: number; view: PaperView }) {
  return (
    <>
      {heat ? (
        <Animated.View entering={FadeIn.duration(180)} style={{ position: "absolute", left: heat.box[0] * w, top: heat.box[1] * h, width: (heat.box[2] - heat.box[0]) * w, height: (heat.box[3] - heat.box[1]) * h }}>
          <Image source={{ uri: heat.uri }} contentFit="fill" style={{ flex: 1 }} />
        </Animated.View>
      ) : null}
      {[...spots].sort((a, b) => Number(a.n === chosen) - Number(b.n === chosen)).map((s) => (
        <SpotFrame key={s.n} spot={s} on={s.n === chosen} quiet={chosen !== null && s.n !== chosen && spots.some((o) => o.n === chosen)} clear={heat !== null} w={w} h={h} view={view} />
      ))}
    </>
  );
}

/** `clear`: nothing in the frame, the heat below has to show. */
function SpotFrame({ spot: s, on, quiet, clear, w, h, view }: { spot: Spot; on: boolean; quiet: boolean; clear: boolean; w: number; h: number; view: PaperView }) {
  const color = spotColor(s);
  // The page grows under the fingers, the figure stays readable and out of the way.
  const steady = useAnimatedStyle(() => ({ transform: [{ scale: 1 / Math.max(1, view.s.value) }] }));
  const place = (b: Spot["box"]) => ({ left: b[0] * w - GAP, top: b[1] * h - GAP, width: (b[2] - b[0]) * w + 2 * GAP, height: (b[3] - b[1]) * h + 2 * GAP });
  const at = place(s.box);
  return (
    <Animated.View entering={FadeIn.duration(220)} pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: w, height: h }}>
      <View style={{ position: "absolute", left: 0, top: 0, width: w, height: h, opacity: quiet ? 0.5 : 1 }}>
        {s.twin ? <View style={{ position: "absolute", ...place(s.twin), borderRadius: 6, borderWidth: 2, borderStyle: "dashed", borderColor: color, backgroundColor: on && !clear ? alpha(color, 0.1) : undefined }} /> : null}
        <View style={{ position: "absolute", ...at, borderRadius: 6, borderWidth: on && !clear ? 2.5 : 1.75, borderColor: color, backgroundColor: clear ? undefined : alpha(color, on ? 0.16 : 0.06) }} />
        <Animated.View style={[{ position: "absolute", left: Math.min(w - BADGE, Math.max(0, at.left - BADGE * 0.82)), top: Math.min(h - BADGE, Math.max(0, at.top - BADGE * 0.82)) }, steady]}>
          <Badge n={s.n} color={color} size={BADGE} />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

/** A light that goes down the page while it is looked at. */
export function ScanLight({ w, h, color }: { w: number; h: number; color: string }) {
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  useEffect(() => {
    if (!reduced) y.value = withRepeat(withDelay(120, withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.quad) })), -1, true);
  }, [reduced]);
  const band = Math.max(44, h * 0.16);
  const move = useAnimatedStyle(() => ({ transform: [{ translateY: y.value * h - band / 2 }] }));
  if (reduced) return null;
  return (
    <Animated.View entering={FadeIn.duration(200)} pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, width: w, height: band }, move]}>
      <View style={{ flex: 1, backgroundImage: `linear-gradient(180deg, ${alpha(color, 0)} 0%, ${alpha(color, 0.22)} 50%, ${alpha(color, 0)} 100%)` }} />
      <View style={{ position: "absolute", left: 0, right: 0, top: band / 2 - 1, height: 2, backgroundColor: alpha(color, 0.75) }} />
    </Animated.View>
  );
}
