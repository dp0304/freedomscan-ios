/** How to: one card per job, three steps each, and a button that starts it right away. */
import type { SceneArt } from "@freedomscan/ui/art/native";
import type { HueName } from "@freedomscan/ui/tokens";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ToolId } from "../src/lib/tools.ts";
import { useApp } from "../src/state/app.tsx";
import { Scene, useHue } from "../src/ui/art.tsx";
import { columnsIn, useColumn } from "../src/ui/column.tsx";
import { Canvas, Surface } from "../src/ui/ground.tsx";
import { Button, Sheet, Txt } from "../src/ui/kit.tsx";
import { NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { openTool } from "../src/ui/navigate.ts";
import { Press } from "../src/ui/press.tsx";
import { isCjkText, isIOS, pageInset, radius, useTheme } from "../src/ui/theme.ts";

interface Topic {
  id: string;
  scene: SceneArt;
  hue: HueName;
  go: ToolId | { path: string };
}
const TOPICS: readonly Topic[] = [
  { id: "scan", scene: "hero", hue: "cobalt", go: "scan" },
  { id: "book", scene: "book", hue: "amber", go: "book" },
  { id: "id", scene: "id_card", hue: "teal", go: "id_card" },
  { id: "exam", scene: "no_handwriting", hue: "pink", go: "no_handwriting" },
  { id: "word", scene: "word", hue: "cobalt", go: "word" },
  { id: "find", scene: "text", hue: "violet", go: { path: "/search" } },
  { id: "compare", scene: "compare", hue: "coral", go: "compare" },
  { id: "sign", scene: "sign", hue: "emerald", go: "sign" },
  { id: "pc", scene: "send_pc", hue: "sky", go: "send_pc" },
  { id: "ai", scene: "ai", hue: "violet", go: { path: "/me/ai" } },
  { id: "share", scene: "import_files", hue: "coral", go: { path: "/import?from=files" } },
  { id: "rules", scene: "packet", hue: "teal", go: { path: "/me/rules" } },
  { id: "backup", scene: "backup", hue: "sky", go: { path: "/me/storage" } },
];
const STEPS = [1, 2, 3] as const;

export default function Guide() {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const { width, side } = useColumn();
  const { under, onScroll } = useUnder();
  /** `open`: the topic someone asked for help with (the camera's question mark). */
  const params = useLocalSearchParams<{ open?: string }>();
  const asked = TOPICS.find((x) => x.id === params.open) ?? null;
  const [open, setOpen] = useState<Topic | null>(asked);
  const [last, setLast] = useState<Topic>(asked ?? (TOPICS[0] as Topic));
  const inner = width - pageInset * 2;
  const columns = columnsIn(inner, 156, 12);
  const col = Math.floor((inner - 12 * (columns - 1)) / columns);
  const start = (topic: Topic) => {
    setOpen(null);
    const run = () => (typeof topic.go === "string" ? openTool(topic.go) : router.push(topic.go.path as never));
    // Two system windows cannot open at once on iOS: let the sheet leave first.
    if (isIOS) setTimeout(run, 320);
    else run();
  };
  return (
    <Canvas>
      <NavBar title={t("gd.title")} line={under} />
      <ScrollView keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: insets.bottom + 32, flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {TOPICS.map((x) => (
          <TopicCard
            key={x.id}
            topic={x}
            width={col}
            onPress={() => {
              setLast(x);
              setOpen(x);
            }}
          />
        ))}
      </ScrollView>
      <Sheet visible={open !== null} onClose={() => setOpen(null)} title={t(`gd.${last.id}`)} closeLabel={t("common.close")} footer={<Button title={t("gd.try")} onPress={() => start(last)} />}>
        <Steps topic={last} width={width - pageInset * 2} />
      </Sheet>
    </Canvas>
  );
}

function TopicCard({ topic, width, onPress }: { topic: Topic; width: number; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const tone = useHue(topic.hue);
  const { fontScale } = useWindowDimensions();
  const art = Math.min(width, 168);
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={t(`gd.${topic.id}`)}
      onPress={onPress}
      // Two lines need more room above the picture: names in letters, and large type.
      style={{ width, height: 172 + (isCjkText() ? 0 : 16) + Math.round(Math.max(0, fontScale - 1) * 90), borderRadius: radius.card, overflow: "hidden", backgroundColor: tone.tint, backgroundImage: tone.css }}
    >
      <Scene name={topic.scene} width={art} style={{ position: "absolute", left: (width - art) / 2, bottom: 0 }} />
      <Txt v="subhead" weight="600" lines={2} color={c.text} style={{ fontSize: 15, lineHeight: isCjkText() ? 21 : 19, position: "absolute", left: 14, right: 12, top: 13 }}>
        {t(`gd.${topic.id}`)}
      </Txt>
    </Press>
  );
}

function Steps({ topic, width }: { topic: Topic; width: number }) {
  const { t } = useApp();
  const { c } = useTheme();
  const tone = useHue(topic.hue);
  return (
    <View style={{ gap: 20 }}>
      <Surface style={{ height: 172, borderRadius: radius.card, overflow: "hidden", alignItems: "center", justifyContent: "flex-end", backgroundColor: tone.tint, backgroundImage: tone.css }}>
        <Scene name={topic.scene} width={Math.min(width * 0.62, 220)} />
      </Surface>
      <View style={{ gap: 14 }}>
        {STEPS.map((n) => (
          <View key={n} style={{ flexDirection: "row", gap: 13 }}>
            <Surface style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: tone.tint2, alignItems: "center", justifyContent: "center" }}>
              <Txt v="label" weight="700" color={tone.text} tabular style={{ lineHeight: 17 }}>
                {String(n)}
              </Txt>
            </Surface>
            <Txt v="callout" color={c.text} style={{ flex: 1, paddingTop: 1 }}>
              {t(`gd.${topic.id}.${n}`)}
            </Txt>
          </View>
        ))}
      </View>
    </View>
  );
}
