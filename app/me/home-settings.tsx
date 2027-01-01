/** The seven tools on the home screen: tap to take one away, choose others below, drag to sort. */
import { useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { wordScale } from "../../src/lib/even-lines.ts";
import { ALL_TOOLS, homeTools, type ToolId } from "../../src/lib/tools.ts";
import { useApp } from "../../src/state/app.tsx";
import { ArtIcon, Panel, SectionTitle } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { Canvas } from "../../src/ui/ground.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { TextLink, Txt } from "../../src/ui/kit.tsx";
import { NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { Press } from "../../src/ui/press.tsx";
import { SortGrid } from "../../src/ui/sort-grid.tsx";
import { isCjkText, LIGHT_THEME, onHue, pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

const MAX = 7;
const labelLine = () => (isCjkText() ? 16 : 14);

/** How much larger the names may get: the longest word of all tools fits into a cell, and all names have the same size. */
function useLabelScale(cell: number): number {
  const { t } = useApp();
  return Math.min(...ALL_TOOLS.flatMap((g) => g.tools).map((id) => wordScale(t(`tool2.${id}`), 12, cell - 8)));
}

export default function HomeTools() {
  const { t, settings, update, useProfile } = useApp();
  const { c, shadow } = useTheme();
  const { width, side } = useColumn();
  const chosen = homeTools(useProfile, settings.homeTools);
  const [list, setList] = useState<ToolId[]>(chosen);
  const save = (next: ToolId[]) => {
    setList(next);
    update((s) => ({ ...s, homeTools: next }));
  };
  const cell = (width - pageInset * 2 - 30) / 4;
  const { fontScale } = useWindowDimensions();
  const maxScale = useLabelScale(cell);
  // One line in Chinese; words in letters, and large type, take two.
  const h = isCjkText() && fontScale < 1.1 ? 92 : 64 + 2 * Math.ceil(labelLine() * Math.min(fontScale, maxScale));
  return (
    <Canvas>
      <NavBar
        title={t("me2.home")}
        subtitle={t("ht.sub", { count: list.length, max: MAX })}
        actions={
          <View style={{ paddingHorizontal: 10 }}>
            <TextLink
              label={t("ht.reset")}
              onPress={() => {
                update((s) => ({ ...s, homeTools: null }));
                setList(homeTools(useProfile, null));
              }}
            />
          </View>
        }
      />
      <View style={{ height: Math.ceil(Math.max(list.length, 1) / 4) * (h + 10) + 22 }}>
        <SortGrid
          data={list}
          keyOf={(x) => x}
          columns={4}
          width={width + side * 2}
          cellHeight={h}
          gap={10}
          inset={pageInset + side}
          bottom={8}
          header={<View style={{ height: 12 }} />}
          onOrder={(keys) => save(keys as ToolId[])}
          render={(id) => (
            <Press ground="surface"
              accessibilityRole="button"
              accessibilityLabel={`${t(`tool2.${id}`)}, ${t("ht.remove")}`}
              onPress={() => list.length > 1 && save(list.filter((x) => x !== id))}
              ripple={false}
              style={{ width: cell, height: h, borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.sm, alignItems: "center", justifyContent: "center", gap: 6 }}
            >
              <ArtIcon name={id} size={40} />
              <Txt v="caption" center lines={2} maxScale={maxScale} style={{ letterSpacing: 0, lineHeight: labelLine(), paddingHorizontal: 4 }}>
                {t(`tool2.${id}`)}
              </Txt>
              <View style={{ position: "absolute", right: -5, top: -5, width: 21, height: 21, borderRadius: 11, backgroundColor: LIGHT_THEME.c.textTertiary, alignItems: "center", justifyContent: "center" }}>
                <Icon name="minus" size={15} color={onHue} />
              </View>
            </Press>
          )}
        />
      </View>
      <OtherTools list={list} full={list.length >= MAX} onAdd={(id) => (list.length < MAX ? save([...list, id]) : toast(t("ht.full", { max: MAX })))} />
    </Canvas>
  );
}

function OtherTools({ list, onAdd, full }: { list: readonly ToolId[]; onAdd: (id: ToolId) => void; full: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { width, side } = useColumn();
  const insets = useSafeAreaInsets();
  const { under, onScroll } = useUnder();
  const w = (width - pageInset * 2 - 12) / 4;
  const maxScale = useLabelScale(w);
  return (
    <ScrollView
      onScroll={onScroll}
      scrollEventThrottle={32}
      style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: under ? c.borderStrong : "transparent" }}
      contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 10, paddingBottom: insets.bottom + 32, gap: 20 }}
    >
      {ALL_TOOLS.map((g) => {
        const rest = g.tools.filter((x) => !list.includes(x));
        if (rest.length === 0) return null;
        return (
          <View key={g.id}>
            <SectionTitle title={t(g.id === "output" ? "tb.more.output" : `tb.${g.id}`)} />
            <Panel style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 6, paddingVertical: 12, rowGap: 12 }}>
              {rest.map((id) => (
                <Press key={id} accessibilityRole="button" accessibilityLabel={`${t(`tool2.${id}`)}, ${t("ht.add")}`} onPress={() => onAdd(id)} ripple={false} scaleOnAndroid style={{ width: w, alignItems: "center", gap: 6 }}>
                  <ArtIcon name={id} size={40} />
                  <Txt v="caption" center lines={2} maxScale={maxScale} style={{ letterSpacing: 0, lineHeight: labelLine(), paddingHorizontal: 2 }}>
                    {t(`tool2.${id}`)}
                  </Txt>
                  {full ? null : (
                    <View style={{ position: "absolute", right: w / 2 - 28, top: -4, width: 19, height: 19, borderRadius: 10, backgroundColor: c.chosen, alignItems: "center", justifyContent: "center" }}>
                      <Icon name="plus" size={14} color={c.onChosen} />
                    </View>
                  )}
                </Press>
              ))}
            </Panel>
          </View>
        );
      })}
    </ScrollView>
  );
}
