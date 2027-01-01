/** The shutter. A ring runs around it while the camera is about to take the picture by itself. */
import { View } from "react-native";
import Animated, { useAnimatedProps, type SharedValue } from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { ActivityIndicator } from "../ground.tsx";
import { Press } from "../press.tsx";
import { alpha, camera, DARK_THEME, onBrand } from "../theme.ts";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const SIZE = 78;
const R = SIZE / 2 - 2.5;
const AROUND = 2 * Math.PI * R;

export function Shutter({ label, disabled, busy, progress, onPress }: { label: string; disabled: boolean; busy: boolean; /** 0…1 of the wait before the picture is taken. */ progress: SharedValue<number>; onPress: () => void }) {
  const ring = useAnimatedProps(() => ({ strokeDashoffset: AROUND * (1 - progress.value), opacity: progress.value > 0.02 ? 1 : 0 }));
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      scaleOnAndroid
      ripple={false}
      hitSlop={8}
      style={{ width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" }}
    >
      <Svg width={SIZE} height={SIZE} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={alpha(camera.shutter, 0.92)} strokeWidth={4} fill="none" />
        <AnimatedCircle animatedProps={ring} cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={DARK_THEME.c.primary} strokeWidth={5} fill="none" strokeLinecap="round" strokeDasharray={[AROUND, AROUND]} />
      </Svg>
      <View style={{ width: SIZE - 18, height: SIZE - 18, borderRadius: (SIZE - 18) / 2, backgroundColor: camera.shutter, opacity: disabled && !busy ? 0.45 : 1, alignItems: "center", justifyContent: "center" }}>
        {busy ? <ActivityIndicator color={onBrand} /> : null}
      </View>
    </Press>
  );
}
