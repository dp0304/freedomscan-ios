/** AI assistant: what the app can do with the content of a page, in four groups. */
import { hue } from "@freedomscan/ui/tokens";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Animated, ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AI_TABS, tool, type AiTab, type ToolId } from "../src/lib/tools.ts";
import { useApp } from "../src/state/app.tsx";
import { ArtIcon, Scene } from "../src/ui/art.tsx";
import { useColumn } from "../src/ui/column.tsx";
import { Canvas, Surface } from "../src/ui/ground.tsx";
import { Icon } from "../src/ui/icons.tsx";
import { IconButton, Txt } from "../src/ui/kit.tsx";
import { duration, ease } from "../src/ui/motion.ts";
import { goBack } from "../src/ui/nav-bar.tsx";
import { openTool } from "../src/ui/navigate.ts";
import { Press } from "../src/ui/press.tsx";
import { alpha, barHeight, brand, pageInset, radius, useTheme } from "../src/ui/theme.ts";

export default function AiPage() {
  const { t } = useApp();
  const { c, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, side, window } = useColumn();
  const [tab, setTab] = useState(0);
  const pager = useRef<ScrollViewInstance>(null);
  const x = useRef(new Animated.Value(0)).current;
  const tabW = (width - pageInset * 2) / AI_TABS.length;
  // Two lights behind the title: green ones in the dark, a white and a lime one on the pale ground.
  const lights = scheme === "dark" ? [alpha(hue.sky.main, 0.32), alpha(hue.cobalt.main, 0.32), alpha(hue.sky.main, 0), alpha(hue.cobalt.main, 0)] : [alpha("#FFFFFF", 0.55), alpha(brand[300], 0.5), alpha("#FFFFFF", 0), alpha(brand[300], 0)];
  const select = (i: number) => {
    setTab(i);
    pager.current?.scrollTo({ x: i * window, animated: true });
    Animated.timing(x, { toValue: i, duration: duration.normal, easing: ease, useNativeDriver: true }).start();
  };
  return (
    <Canvas>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          height: insets.top + 320,
          overflow: "hidden",
          backgroundImage: [
            `radial-gradient(circle 300px at 86% 8%, ${lights[0]} 0%, ${lights[2]} 100%)`,
            `radial-gradient(circle 300px at 20% 0%, ${lights[1]} 0%, ${lights[3]} 100%)`,
          ].join(", "),
        }}
      />
      <View style={{ paddingTop: insets.top, height: insets.top + barHeight, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 + side }}>
        <IconButton icon="back" label={t("common.back")} onPress={() => goBack()} size={44} />
      </View>
      <View style={{ paddingHorizontal: pageInset + side, minHeight: 148 }}>
        <Scene name="ai" width={212} style={{ position: "absolute", right: side - 6, top: -30 }} />
        <View style={{ width: width - 230, minWidth: 150, paddingTop: 14, gap: 8 }}>
          <Txt v="display" header style={{ fontSize: 30 }}>
            {t("ai.title")}
          </Txt>
          <Txt v="footnote" color={c.textSecondary}>
            {t("ai.sub")}
          </Txt>
        </View>
      </View>

      <View style={{ paddingHorizontal: pageInset + side, marginTop: 8 }}>
        <View style={{ flexDirection: "row" }} accessibilityRole="tablist">
          {AI_TABS.map((s, i) => (
            <Press key={s.id} accessibilityRole="tab" accessibilityState={{ selected: i === tab }} accessibilityLabel={t(`ai.tab.${s.id}`)} onPress={() => select(i)} ripple={false} style={{ width: tabW, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Txt v="callout" weight={i === tab ? "700" : "500"} color={i === tab ? c.text : c.textSecondary}>
                {t(`ai.tab.${s.id}`)}
              </Txt>
            </Press>
          ))}
        </View>
        <Animated.View style={{ height: 3, width: 26, borderRadius: 2, backgroundColor: c.primary, transform: [{ translateX: Animated.add(Animated.multiply(x, tabW), (tabW - 26) / 2) }] }} />
      </View>

      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => {
          const i = Math.round(e.nativeEvent.contentOffset.x / window);
          if (i !== tab) {
            setTab(i);
            Animated.timing(x, { toValue: i, duration: duration.normal, easing: ease, useNativeDriver: true }).start();
          }
        }}
        style={{ flex: 1 }}
      >
        {AI_TABS.map((s) => (
          <ScrollView key={s.id} style={{ width: window }} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 16, gap: 10, paddingBottom: insets.bottom + 24 }}>
            {s.tools.map((id) => (
              <AiCard key={id} id={id} />
            ))}
            <SetupCard tab={s.id} />
            <Txt v="label" center color={c.textTertiary} room={19} style={{ marginTop: 10, fontWeight: "400", paddingHorizontal: 12 }}>
              {t("ai.note")}
            </Txt>
          </ScrollView>
        ))}
      </ScrollView>
    </Canvas>
  );
}

function AiCard({ id }: { id: ToolId }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const offline = !tool(id).ai;
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={`${t(`tool2.${id}`)}, ${t(`tool2.${id}.d`)}${offline ? `, ${t("ai.offline")}` : ""}`}
      onPress={() => openTool(id)}
      style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 82, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, paddingHorizontal: 16, paddingVertical: 14, overflow: "hidden" }}
    >
      <ArtIcon name={id} size={50} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Txt v="headline" lines={1} style={{ flexShrink: 1 }}>
            {t(`tool2.${id}`)}
          </Txt>
          {offline ? (
            <Surface style={{ borderRadius: 9, backgroundColor: c.successBg, paddingHorizontal: 7, paddingVertical: 1 }}>
              <Txt v="caption" color={c.success}>
                {t("ai.offline")}
              </Txt>
            </Surface>
          ) : null}
        </View>
        <Txt v="footnote" color={c.textSecondary} lines={2}>
          {t(`tool2.${id}.d`)}
        </Txt>
      </View>
      <Icon name="chevron" size={20} color={c.textTertiary} />
    </Press>
  );
}

function SetupCard({ tab }: { tab: AiTab }) {
  const { t } = useApp();
  const { c } = useTheme();
  if (tab === "edit") return null;
  return (
    <Press accessibilityRole="button" accessibilityLabel={`${t("ai.setup")}, ${t("ai.key")}`} onPress={() => router.push("/me/ai" as never)} style={{ borderRadius: radius.card, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong }}>
        <Icon name="settings" size={22} color={c.textSecondary} />
        <View style={{ flex: 1 }}>
          <Txt v="subhead" weight="600">
            {t("ai.setup")}
          </Txt>
          <Txt v="label" color={c.textSecondary} style={{ fontWeight: "400" }}>
            {t("ai.key")}
          </Txt>
        </View>
        <Icon name="chevron" size={20} color={c.textTertiary} />
      </View>
    </Press>
  );
}
