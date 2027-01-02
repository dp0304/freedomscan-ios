/** What "What do you want to do?" lists before anything is typed: up to seven functions, in the order somebody wants. */
import { StyleSheet, View } from "react-native";
import { ALL_TOOLS, COMMON, commonTools, type ToolId } from "../../src/lib/tools.ts";
import { useApp } from "../../src/state/app.tsx";
import { Panel } from "../../src/ui/art.tsx";
import { Chip, IconButton, TextLink, Txt } from "../../src/ui/kit.tsx";
import { BarScreen } from "../../src/ui/nav-bar.tsx";
import { useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

export default function Often() {
  const { t, settings, update, useProfile } = useApp();
  const { c } = useTheme();
  const list = commonTools(useProfile, settings.homeTools);
  const save = (next: ToolId[] | null) => update((s) => ({ ...s, homeTools: next }));
  const up = (i: number) => save([...list.slice(0, i - 1), list[i] as ToolId, list[i - 1] as ToolId, ...list.slice(i + 1)]);
  return (
    <BarScreen
      bar={{
        title: t("cm.title"),
        subtitle: t("cm.sub", { count: list.length, max: COMMON }),
        actions: settings.homeTools ? (
          <View style={{ paddingHorizontal: 10 }}>
            <TextLink label={t("cm.reset")} onPress={() => save(null)} />
          </View>
        ) : undefined,
      }}
    >
      <Panel style={{ paddingVertical: 4 }}>
        {list.map((id, i) => {
          const name = t(`act.${id}`);
          return (
            <View key={id} style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 60, paddingLeft: 18, paddingRight: 8, borderTopWidth: i > 0 ? StyleSheet.hairlineWidth : 0, borderTopColor: c.border }}>
              <Txt v="body" style={{ flex: 1, paddingVertical: 10 }}>
                {name}
              </Txt>
              {i > 0 ? <IconButton icon="moveUp" label={`${t("cm.up")}, ${name}`} color={c.textSecondary} onPress={() => up(i)} /> : null}
              {/* One has to stay: an empty list would mean "as it was". */}
              {list.length > 1 ? <IconButton icon="close" label={`${t("cm.remove")}, ${name}`} color={c.textSecondary} onPress={() => save(list.filter((x) => x !== id))} /> : null}
            </View>
          );
        })}
      </Panel>
      <View style={{ gap: 20 }}>
        <Txt v="headline" header>
          {t("cm.add")}
        </Txt>
        {ALL_TOOLS.map((g) => (
          <View key={g.id} style={{ gap: 10 }}>
            <Txt v="secondary" color={c.textSecondary} header>
              {t(`al.${g.id}`)}
            </Txt>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {g.tools
                .filter((id) => !list.includes(id))
                .map((id) => (
                  <Chip key={id} icon="plus" label={t(`tool2.${id}`)} onPress={() => (list.length < COMMON ? save([...list, id]) : toast(t("cm.full")))} />
                ))}
            </View>
          </View>
        ))}
      </View>
    </BarScreen>
  );
}
