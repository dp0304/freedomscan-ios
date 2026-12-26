/** Toolbox: every tool, shown as what comes out of it. Search on top, AI banner, then sections. */
import { hue } from "@freedomscan/ui/tokens";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { TOOLBOX } from "../../src/lib/tools.ts";
import { useApp } from "../../src/state/app.tsx";
import { ArtIcon, Scene, SectionTitle, ToolboxRow, ToolGrid, Panel } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { SearchField, Txt } from "../../src/ui/kit.tsx";
import { Press } from "../../src/ui/press.tsx";
import { TabScreen } from "../../src/ui/screen.tsx";
import { alpha, onBrand, pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { useToolSearch } from "../../src/ui/tool-search.ts";

export default function Toolbox() {
  const { t } = useApp();
  const { c } = useTheme();
  const { width } = useColumn();
  const [query, setQuery] = useState("");
  const inner = width - pageInset * 2;
  const found = useToolSearch(query);
  return (
    <TabScreen title={t("tb.title")} gap={22}>
      <SearchField value={query} onChangeText={setQuery} placeholder={t("tb.search")} label={t("tb.search")} />
      {query.trim() ? (
        found.length > 0 ? (
          <Panel style={{ paddingVertical: 16, paddingHorizontal: 6 }}>
            <ToolGrid tools={found} />
          </Panel>
        ) : (
          <Txt v="secondary" center color={c.textSecondary} style={{ paddingVertical: 40 }}>
            {t("tb.noMatch")}
          </Txt>
        )
      ) : (
        <>
          <AiBanner />
          {TOOLBOX.map((s) => (
            <View key={s.id}>
              <SectionTitle title={t(`tb.${s.id}`)} />
              <View style={{ gap: 10 }}>
                {s.rows.map((row, i) => (
                  <ToolboxRow key={i} row={row} width={inner} />
                ))}
              </View>
            </View>
          ))}
          <Press accessibilityRole="button" accessibilityLabel={t("tool2.guide")} onPress={() => router.push("/guide" as never)} style={{ borderRadius: radius.card, overflow: "hidden" }}>
            <Panel style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 14 }}>
              <ArtIcon name="guide" size={44} />
              <View style={{ flex: 1 }}>
                <Txt v="callout" weight="600">
                  {t("tool2.guide")}
                </Txt>
                <Txt v="footnote" color={c.textSecondary}>
                  {t("tool2.guide.d")}
                </Txt>
              </View>
            </Panel>
          </Press>
        </>
      )}
    </TabScreen>
  );
}

function AiBanner() {
  const { t } = useApp();
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${t("tb.ai.title")}, ${t("tb.ai.body")}`}
      onPress={() => router.push("/ai" as never)}
      style={{
        minHeight: 108,
        borderRadius: radius.card,
        overflow: "hidden",
        backgroundColor: hue.cobalt.main,
        backgroundImage: `linear-gradient(112deg, ${hue.violet.main} 0%, ${hue.cobalt.main} 52%, ${hue.sky.main} 100%)`,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 18,
        paddingRight: 4,
      }}
    >
      <View pointerEvents="none" style={{ position: "absolute", right: -30, top: -50, width: 220, height: 220, borderRadius: 110, backgroundImage: `radial-gradient(circle at center, ${alpha(onBrand, 0.28)} 0%, transparent 65%)` }} />
      <View style={{ flex: 1, gap: 3, paddingVertical: 14 }}>
        <Txt v="title" color={onBrand} style={{ fontSize: 20 }}>
          {t("tb.ai.title")}
        </Txt>
        <Txt v="footnote" color={alpha(onBrand, 0.9)}>
          {t("tb.ai.body")}
        </Txt>
      </View>
      <Scene name="ai" width={164} />
    </Press>
  );
}
