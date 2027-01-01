/** Open-source licences: every part of the app, who made it and on what terms. `?of=<name>` shows one of them. */
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Linking, ScrollView, SectionList, StyleSheet, View, type ScrollViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SOURCE_URL } from "../../src/lib/links.ts";
import { type Licences, licences, type Part } from "../../src/native/licences.ts";
import { appVersion } from "../../src/native/platform.ts";
import { useApp } from "../../src/state/app.tsx";
import { SectionTitle } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { errorText } from "../../src/ui/errors.ts";
import { Canvas, Surface } from "../../src/ui/ground.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { Button, EmptyState, SearchField, Txt } from "../../src/ui/kit.tsx";
import { NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { BrandTile } from "../../src/ui/paper.tsx";
import { Press } from "../../src/ui/press.tsx";
import { pageInset, radius, SEAM, useTheme } from "../../src/ui/theme.ts";

/** The app itself, among the names in the address. */
const OWN = "freedomscan";
const open = (name: string) => router.push(`/me/licences?of=${encodeURIComponent(name)}` as never);

export default function LicencesScreen() {
  const { of } = useLocalSearchParams<{ of?: string }>();
  const { t } = useApp();
  const [list, setList] = useState<Licences | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const { under, onScroll } = useUnder();
  useEffect(() => {
    let on = true;
    licences().then(
      (l) => on && setList(l),
      (e: unknown) => on && setFailed(e),
    );
    return () => {
      on = false;
    };
  }, []);
  const part = list && of ? (of === OWN ? own(list, t("app.name")) : list.groups.flatMap((g) => g.items).find((i) => i.name === of)) : undefined;
  return (
    <Canvas>
      <NavBar title={part?.name ?? t("li.title")} subtitle={part?.licence} line={under} />
      {failed ? <EmptyState icon="error" title={errorText(t, failed) ?? ""} /> : !list ? null : part ? <One part={part} texts={list.texts} onScroll={onScroll} /> : <All list={list} onScroll={onScroll} />}
    </Canvas>
  );
}

const own = (list: Licences, name: string): Part => ({ name, version: appVersion, licence: "AGPL-3.0", url: SOURCE_URL, text: [list.own] });

function All({ list, onScroll }: { list: Licences; onScroll: ScrollViewProps["onScroll"] }) {
  const { t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const [query, setQuery] = useState("");
  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const fits = (i: Part) => !q || [i.name, i.licence, ...(i.holders ?? []), ...(i.members ?? [])].some((s) => s.toLowerCase().includes(q));
    return list.groups.map((g) => ({ id: g.id, data: g.items.filter(fits) })).filter((g) => g.data.length > 0);
  }, [list, query]);
  return (
    <SectionList
      sections={sections}
      keyExtractor={(i, at) => `${i.name} ${at}`}
      onScroll={onScroll}
      scrollEventThrottle={32}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={14}
      contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
      ListHeaderComponent={
        <View style={{ gap: 16, paddingBottom: 4 }}>
          <Press ground="surface" accessibilityRole="button" accessibilityLabel={`${t("app.name")}, AGPL-3.0`} onPress={() => open(OWN)} style={{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: radius.card, backgroundColor: c.surface, padding: 16 }}>
            <BrandTile size={44} />
            <View style={{ flex: 1, gap: 1 }}>
              <Txt v="callout" weight="600" lines={1}>
                {t("app.name")}  ·  AGPL-3.0
              </Txt>
              <Txt v="footnote" color={c.textSecondary}>
                {t("li.lead")}
              </Txt>
            </View>
            <Icon name="chevron" size={18} color={c.textTertiary} />
          </Press>
          <SearchField label={t("li.search")} placeholder={t("li.search")} value={query} onChangeText={setQuery} />
        </View>
      }
      ListEmptyComponent={<EmptyState icon="search" title={t("li.none")} compact />}
      renderSectionHeader={({ section }) => (
        <View style={{ paddingTop: 22 }}>
          <SectionTitle title={t(`li.${section.id}`)} />
        </View>
      )}
      renderItem={({ item, index, section }) => <Row part={item} first={index === 0} last={index === section.data.length - 1} />}
    />
  );
}

function Row({ part, first, last }: { part: Part; first: boolean; last: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const about = part.note ? t(`li.n.${part.note}`) : part.version;
  const r = radius.card;
  return (
    <Surface style={{ marginTop: first ? 0 : SEAM, backgroundColor: c.surface, borderTopLeftRadius: first ? r : 0, borderTopRightRadius: first ? r : 0, borderBottomLeftRadius: last ? r : 0, borderBottomRightRadius: last ? r : 0, overflow: "hidden" }}>
      {first ? null : <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 16 }} />}
      <Press accessibilityRole="button" accessibilityLabel={[part.name, about, part.licence].filter(Boolean).join(", ")} onPress={() => open(part.name)} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 }}>
        <View style={{ flex: 1 }}>
          <Txt v="secondary" weight="500" lines={2}>
            {part.name}
          </Txt>
          {about ? (
            <Txt v="footnote" color={c.textTertiary} lines={1} tabular>
              {about}
            </Txt>
          ) : null}
        </View>
        <Txt v="footnote" color={c.textSecondary} lines={2} style={{ maxWidth: "44%", textAlign: "right" }}>
          {part.licence}
        </Txt>
        <Icon name="chevron" size={16} color={c.textTertiary} />
      </Press>
    </Surface>
  );
}

function One({ part, texts, onScroll }: { part: Part; texts: readonly string[]; onScroll: ScrollViewProps["onScroll"] }) {
  const { t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 18, width: "100%", maxWidth: 640, alignSelf: "center" }}>
      {part.version || part.holders ? (
        <View style={{ gap: 3 }}>
          {part.version ? (
            <Txt v="footnote" color={c.textTertiary} tabular>
              {t("li.version", { version: part.version })}
            </Txt>
          ) : null}
          {part.holders?.map((h) => (
            <Txt key={h} v="secondary" weight="500" selectable>
              {h}
            </Txt>
          ))}
        </View>
      ) : null}
      {part.members ? (
        <Txt v="footnote" color={c.textSecondary} selectable>
          {part.members.join("  ·  ")}
        </Txt>
      ) : null}
      {part.url ? <Button kind="tonal" icon="externalLink" title={t("lg.source")} onPress={() => void Linking.openURL(part.url as string)} /> : null}
      {part.text.length > 0 ? (
        part.text.map((n) => (
          <Surface key={n} style={{ borderRadius: radius.card, backgroundColor: c.surface, padding: 16 }}>
            <Txt v="footnote" color={c.textSecondary} selectable>
              {flowing(texts[n] ?? "")}
            </Txt>
          </Surface>
        ))
      ) : (
        <Txt v="secondary" color={c.textSecondary}>
          {t("li.noText")}
        </Txt>
      )}
    </ScrollView>
  );
}

/** Licence texts are broken into lines of eighty characters; on a phone only their paragraphs count. */
function flowing(text: string): string {
  return text
    .replace(/^(?:\/\/|%%Copyright:|\/?\*+\/?| \*) ?/gm, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^-{5,}$|^={5,}$/gm, "").replace(/\s*\n\s*(?![-*•\d(])/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}
