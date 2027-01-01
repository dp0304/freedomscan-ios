/** "My data cards" (§8.14): one card for each person, from which forms are filled in. */
import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ProfileCard } from "@freedomscan/schema";
import { type HueName } from "@freedomscan/ui/tokens";
import { textOf, valueOf, type Relation } from "@freedomscan/core/cards";
import { useCards } from "../../src/native/card-store.ts";
import { useApp } from "../../src/state/app.tsx";
import { Scene, useHue } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { cardValueText } from "../../src/ui/forms/card-words.ts";
import { Canvas } from "../../src/ui/ground.tsx";
import { Icon, type IconName } from "../../src/ui/icons.tsx";
import { BottomBar, Button, Txt } from "../../src/ui/kit.tsx";
import { NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { Press } from "../../src/ui/press.tsx";
import { alpha, onHue, pageInset, radius, useTheme } from "../../src/ui/theme.ts";

const LOOK: Record<Relation, { hue: HueName; icon: IconName }> = { self: { hue: "cobalt", icon: "me" }, spouse: { hue: "coral", icon: "me" }, child: { hue: "amber", icon: "family" }, parent: { hue: "teal", icon: "family" }, other: { hue: "violet", icon: "me" } };

export default function Cards() {
  const { t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const { under, onScroll } = useUnder();
  const cards = useCards();
  return (
    <Canvas>
      <NavBar title={t("dc.title")} line={under} />
      <ScrollView onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: 24 + insets.bottom, gap: 12, flexGrow: 1 }}>
        {cards.length === 0 ? (
          <View style={{ alignItems: "center", paddingTop: 28, gap: 8 }}>
            <Scene name="id_card" width={230} />
            <Txt v="title" center style={{ marginTop: 10 }}>
              {t("dc.empty")}
            </Txt>
            <Txt v="secondary" color={c.textSecondary} center style={{ maxWidth: 320 }}>
              {t("dc.empty.d")}
            </Txt>
          </View>
        ) : null}
        {cards.map((x) => (
          <PersonCard key={x.id} card={x} />
        ))}
        <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 4, paddingTop: 6, justifyContent: cards.length === 0 ? "center" : "flex-start" }}>
          <Icon name="device" size={17} color={c.success} />
          <Txt v="footnote" color={c.textTertiary} style={{ flexShrink: 1 }}>
            {t("dc.private")}
          </Txt>
        </View>
      </ScrollView>
      <BottomBar>
        <Button kind="hero" icon="personAdd" title={t("dc.new")} onPress={() => router.push("/me/card" as never)} />
      </BottomBar>
    </Canvas>
  );
}

function PersonCard({ card }: { card: ProfileCard }) {
  const { t, i18n } = useApp();
  const { shadow, scheme } = useTheme();
  const look = LOOK[card.relation];
  const tone = useHue(look.hue);
  const ink = tone.text;
  const soft = alpha(ink, 0.9);
  const born = textOf(valueOf(card, "birthDate"));
  const lines = [born && cardValueText(i18n, "birthDate", born), textOf(valueOf(card, "phone")), t("dc.count", { count: card.values.length })].filter(Boolean);
  const name = card.displayName || t(`dc.r.${card.relation}`);
  return (
    <Press
      ground="surface"
      accessibilityRole="button"
      accessibilityLabel={[name, t(`dc.r.${card.relation}`), ...lines].join(", ")}
      onPress={() => router.push({ pathname: "/me/card", params: { id: card.id } } as never)}
      style={{ borderRadius: radius.xl, minHeight: 96, backgroundColor: tone.tint, backgroundImage: `linear-gradient(140deg, ${tone.tint} 0%, ${tone.tint2} 100%)`, boxShadow: shadow.sm, overflow: "hidden", flexDirection: "row", alignItems: "center", gap: 14, padding: 16 }}
    >
      <View style={{ position: "absolute", right: -60, top: -70, width: 220, height: 220, borderRadius: 110, backgroundColor: alpha(tone.soft, scheme === "dark" ? 0.07 : 0.22) }} />
      <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: tone.main, alignItems: "center", justifyContent: "center" }}>
        <Icon name={look.icon} size={28} color={onHue} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="footnote" color={soft}>
          {t(`dc.r.${card.relation}`)}
        </Txt>
        <Txt v="title" color={ink} lines={1}>
          {name}
        </Txt>
        <Txt v="footnote" color={soft} lines={2} tabular>
          {lines.join(" · ")}
        </Txt>
      </View>
      <Icon name="chevron" size={20} color={soft} />
    </Press>
  );
}
