/**
 * Building blocks for the tool screens (spec › Mobile screens › Tools): the tool's name at the top,
 * content on the canvas, and the main action pinned to the bottom.
 */
import { Stack } from "expo-router";
import type { ReactNode, RefObject } from "react";
import { ScrollView, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColumn } from "./column.tsx";
import { Canvas, Text, View } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { BottomBar } from "./kit.tsx";
import { NavBar } from "./nav-bar.tsx";
import { isIOS, onBrand, pageInset, textStyle, useTheme } from "./theme.ts";

export function ToolScreen({
  children,
  bar,
  scrollRef,
  title,
  subtitle,
  busy,
  actions,
  onBack,
  scroll = true,
  gap = 24,
}: {
  children: ReactNode;
  /** The main action (`Button`), pinned to the bottom. */
  bar?: ReactNode;
  scrollRef?: RefObject<ScrollViewInstance | null>;
  /** Draws the screen's own top bar; without it the native header is used (older screens). */
  title?: string;
  subtitle?: string;
  busy?: boolean;
  actions?: ReactNode;
  onBack?: () => void;
  /** False: `children` fill the space themselves (lists, chats). */
  scroll?: boolean;
  gap?: number;
}) {
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const top = title === undefined ? null : (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <NavBar title={title} subtitle={subtitle} busy={busy} actions={actions} onBack={onBack} />
    </>
  );
  const bottom = bar ? <BottomBar>{bar}</BottomBar> : null;
  if (!scroll)
    return (
      <Canvas>
        {top}
        <View style={{ flex: 1 }}>{children}</View>
        {bottom}
      </Canvas>
    );
  return (
    <Canvas>
      {top}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 12, paddingBottom: bar ? 24 : insets.bottom + 32, gap }}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {bottom}
    </Canvas>
  );
}

/**
 * Selection mark for picker rows. `order`: a numbered disc (merge order) on both platforms.
 * `single`: iOS shows a trailing checkmark only when selected; Android shows a Material radio button.
 */
export function SelectMark({ selected, kind, index }: { selected: boolean; kind: "order" | "single"; index?: number }) {
  const { c } = useTheme();
  if (kind === "single" && isIOS) return selected ? <Icon name="check" size={20} color={c.primary} /> : <View style={{ width: 20 }} />;
  if (kind === "single") {
    return (
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: selected ? c.primary : c.borderControl, alignItems: "center", justifyContent: "center" }}>
        {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.primary }} /> : null}
      </View>
    );
  }
  if (!selected) return <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: c.borderControl }} />;
  return (
    <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c.chosen, alignItems: "center", justifyContent: "center" }}>
      {index !== undefined ? (
        <Text allowFontScaling={false} style={[textStyle("label"), { color: c.onChosen, fontWeight: "700", lineHeight: 16, fontVariant: ["tabular-nums"] }]}>
          {index}
        </Text>
      ) : (
        <Icon name="check" size={16} color={c.onChosen} />
      )}
    </View>
  );
}
