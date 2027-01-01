/**
 * Tab bar (spec › Mobile screens › Tab bar): four tabs and a centre scan button — a 64 circle with the
 * brand gradient, a black scan icon at 28, the `brand` shadow, raised 12 above the bar with a 4 px ring in
 * the colour of the bar. The bar is the forest green in both modes. iOS: caption labels; Android: label labels and the
 * Material 3 active-indicator pill behind the selected icon.
 *
 * The scan button is drawn by the tabs layout on top of the navigator (`ScanButton`), not inside the
 * bar: on Android the screens container would otherwise draw over the part raised above the bar.
 */
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useSyncExternalStore } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColumn } from "./column.tsx";
import { Surface, Text } from "./ground.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { BAR_LABEL } from "./kit.tsx";
import { Press } from "./press.tsx";
import { useDarkBottom } from "./system-buttons.tsx";
import { gradient, isIOS, layout, onBrand, scanButtonRise, tabBarHeight, textStyle, useTheme } from "./theme.ts";

const RING = 4;

let hidden = false;
const listeners = new Set<() => void>();
/** A tab that shows its own bar at the bottom (selecting documents) hides the tabs meanwhile. */
export const tabBar = {
  setHidden(v: boolean): void {
    if (v === hidden) return;
    hidden = v;
    for (const fn of listeners) fn();
  },
};
const useHidden = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => hidden,
  );

export function AppTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
  icons,
  dots,
}: BottomTabBarProps & {
  icons: Record<string, IconName>;
  /** Tabs with something that needs a look: the route's name → what a screen reader says about it. */
  dots?: Record<string, string>;
}) {
  const { c } = useTheme();
  const { side } = useColumn();
  const hidden = useHidden();
  useDarkBottom(!hidden);
  if (hidden) return null;
  return (
    <Surface
      on="forest"
      accessibilityRole="tablist"
      style={{
        height: tabBarHeight + insets.bottom,
        paddingBottom: insets.bottom,
        backgroundColor: c.bar,
        flexDirection: "row",
        paddingHorizontal: Math.max(insets.left, insets.right, 4, side),
      }}
    >
      {state.routes.map((route, index) => {
        if (route.name === "scan") return <View key={route.key} style={{ flex: 1 }} importantForAccessibility="no" />;
        const focused = index === state.index;
        const options = descriptors[route.key]?.options;
        const label = typeof options?.title === "string" ? options.title : route.name;
        const dot = dots?.[route.name];
        const onPress = () => {
          const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        };
        const tint = focused ? c.primary : c.textSecondary;
        return (
          <Press
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={dot ? `${label}, ${dot}` : label}
            onPress={onPress}
            onLongPress={() => emitter.emit({ type: "tabLongPress", target: route.key })}
            feedback="none"
            ripple="borderless"
            style={{ flex: 1, alignItems: "center", justifyContent: isIOS ? "flex-start" : "center", paddingTop: isIOS ? 7 : 0, gap: isIOS ? 2 : 4 }}
          >
            <View
              // Without a colour Android leaves such a view out, and one that comes back when the tab is chosen has lost its round corners.
              collapsable={false}
              style={{
                width: isIOS ? 32 : 56,
                height: isIOS ? 26 : 32,
                borderRadius: 16,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: !isIOS && focused ? c.bgSecondary : "transparent",
              }}
            >
              <Icon name={icons[route.name] ?? "home"} size={24} color={tint} filled={focused} />
              {dot ? <View style={{ position: "absolute", top: isIOS ? 0 : 3, left: "50%", marginLeft: 5, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: c.bar, backgroundColor: c.badge }} /> : null}
            </View>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={BAR_LABEL}
              style={[textStyle(isIOS ? "caption" : "label"), { color: focused ? (isIOS ? c.primary : c.text) : c.textSecondary, fontWeight: focused && !isIOS ? "600" : "500" }]}
            >
              {label}
            </Text>
          </Press>
        );
      })}
    </Surface>
  );
}

/** The raised centre button; render it after the tab navigator so it sits above screens and bar. */
export function ScanButton({ label, hint, onPress, onLongPress }: { label: string; hint: string; onPress: () => void; onLongPress: () => void }) {
  const { c, shadow, fx } = useTheme();
  const insets = useSafeAreaInsets();
  const size = layout.scanButton;
  const ring = size + RING * 2;
  if (useHidden()) return null;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: insets.bottom + tabBarHeight + scanButtonRise - size - RING, alignItems: "center" }}>
      <View
        style={{
          width: ring,
          height: ring,
          borderRadius: ring / 2,
          backgroundColor: c.bar,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Press
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={hint}
          onPress={onPress}
          onLongPress={onLongPress}
          delayLongPress={350}
          scaleOnAndroid
          ripple={false}
          style={{ width: size, height: size, borderRadius: size / 2 }}
        >
          <View
            style={{
              width: size,
              height: size,
              borderRadius: size / 2,
              alignItems: "center",
              justifyContent: "center",
              backgroundImage: gradient.brandCss,
              boxShadow: `${shadow.brand}, ${fx.highlight}`,
            }}
          >
            <Icon name="scan" size={layout.icon.scanButton} color={onBrand} />
          </View>
        </Press>
      </View>
    </View>
  );
}
