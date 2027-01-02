/** All functions, by what somebody wants, as words. A tap starts one; the field at the bottom finds them in other words. */
import { router } from "expo-router";
import { View } from "react-native";
import { ALL_TOOLS } from "../../src/lib/tools.ts";
import { useApp } from "../../src/state/app.tsx";
import { HomeBar, useBarRoom } from "../../src/ui/home-bar.tsx";
import { Txt } from "../../src/ui/kit.tsx";
import { openTool } from "../../src/ui/navigate.ts";
import { Press } from "../../src/ui/press.tsx";
import { TitleScreen } from "../../src/ui/screen.tsx";
import { useTheme } from "../../src/ui/theme.ts";

export default function AllFunctions() {
  const { t } = useApp();
  const { c } = useTheme();
  const room = useBarRoom();
  return (
    <View style={{ flex: 1 }}>
      <TitleScreen title={t("ak.all")} gap={30} bottom={room}>
        {ALL_TOOLS.map((g) => (
          <View key={g.id} style={{ gap: 12 }}>
            <Txt v="secondary" color={c.textSecondary} header>
              {t(`al.${g.id}`)}
            </Txt>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {/* Several of them in one place, with an account of one's own. */}
              {g.id === "write" ? <Word name={t("al.ai")} about={t("tb.ai.body")} onPress={() => router.push("/ai" as never)} /> : null}
              {g.tools.map((id) => (
                <Word key={id} name={t(`tool2.${id}`)} about={t(`tool2.${id}.d`)} onPress={() => openTool(id)} />
              ))}
            </View>
          </View>
        ))}
      </TitleScreen>
      <HomeBar />
    </View>
  );
}

function Word({ name, about, onPress }: { name: string; about: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={name} accessibilityHint={about} onPress={onPress} hitSlop={2} scaleOnAndroid style={{ minHeight: 46, borderRadius: 23, paddingHorizontal: 17, paddingVertical: 8, justifyContent: "center", backgroundColor: c.quiet, overflow: "hidden" }}>
      <Txt v="callout" weight="500">
        {name}
      </Txt>
    </Press>
  );
}
