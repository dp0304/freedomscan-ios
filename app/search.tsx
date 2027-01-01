/**
 * Search in names, page text, tags and details, with the line a word was found on, or by a question ("上個月的收據").
 * Tools of that name stand on top. `?q=` starts with a word.
 */
import type { DocumentType } from "@freedomscan/schema";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, Keyboard, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ListedDocument, TypeCount } from "../src/lib/library/types.ts";
import { lastOnly } from "../src/lib/last-only.ts";
import { findDocuments, isBlank, parseLocalQuery, PERIODS, rememberSearch, snippetOf, typesInOrder, type Found, type Period } from "../src/lib/search.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { Panel, SectionTitle, ToolGrid } from "../src/ui/art.tsx";
import { useColumn } from "../src/ui/column.tsx";
import { ListCell } from "../src/ui/doc-list.tsx";
import { DocLine } from "../src/ui/doc-row.tsx";
import { ChoiceSheet } from "../src/ui/edit-sheets.tsx";
import { docTypeIcon } from "../src/ui/glyphs.ts";
import { Canvas } from "../src/ui/ground.tsx";
import { Chip, EmptyState, IconButton, SearchField, StatusPill, TextLink, Txt } from "../src/ui/kit.tsx";
import { goBack } from "../src/ui/nav-bar.tsx";
import { UnsearchedScripts } from "../src/ui/read/script-offer.tsx";
import { pageInset, useTheme } from "../src/ui/theme.ts";
import { TypeGrid } from "../src/ui/tile-grid.tsx";
import { useToolSearch } from "../src/ui/tool-search.ts";

/** Kinds of documents that have an amount. */
const WITH_AMOUNT: readonly DocumentType[] = ["receipt", "invoice", "bill"];

export default function Search() {
  const { t, i18n, library, settings, update } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const asked = useLocalSearchParams<{ q?: string }>().q ?? "";
  const [q, setQ] = useState(asked);
  const [type, setType] = useState<DocumentType | null>(null);
  /** The type the search began with: its chip stands first, and stays there. */
  const [lead, setLead] = useState<DocumentType | null>(null);
  const [period, setPeriod] = useState<Period>("any");
  const [sheet, setSheet] = useState(false);
  /** Null until the library is open. */
  const counted = useLibraryQuery(async () => (library ? typesInOrder(await library.repo.countByType()) : null), [library], null as TypeCount[] | null);
  const types = (counted ?? []).map((x) => x.type);
  const tags = useLibraryQuery(async () => (library ? library.repo.listTags() : []), [library], [] as { name: string; count: number }[]);
  const query = parseLocalQuery(q, i18n.locale);
  const { terms } = query;
  const idle = isBlank(query) && type === null && period === "any";
  const [look] = useState(lastOnly);
  const found = useLibraryQuery(async (): Promise<Found | null> => (library && !idle ? look(() => findDocuments(library.repo, q, { now: new Date(), locale: i18n.locale, types: type ? [type] : [], period })) : null), [library, q, type, period, idle], null);
  const results = found?.docs ?? null;
  const meant = found?.meant ?? null;
  const timeName = ({ start, end }: { start: string; end: string }) =>
    start.endsWith("-01-01") && end.endsWith("-12-31") ? t("se.year", { year: start.slice(0, 4) }) : start.endsWith("-01") && start.slice(0, 7) === end.slice(0, 7) ? i18n.month(start) : `${i18n.day(start)} – ${i18n.day(end)}`;
  const when = meant?.dates ? timeName(meant.dates) : "";
  // One letter finds half the toolbox; and who narrows by type or time wants a document.
  const tools = useToolSearch(type === null && period === "any" && terms.join("").length > 1 ? terms.join(" ") : "", "names").slice(0, 4);
  const remember = () => q.trim() && update((s) => ({ ...s, recentSearches: rememberSearch(s.recentSearches, q) }));
  const open = (d: ListedDocument) => {
    remember();
    router.push({ pathname: "/document/[id]", params: { id: d.id } });
  };
  const kinds = types.filter((x) => x !== "other");
  const asIs = (q: string) => ({ label: q, q });
  const examples = [
    ...kinds.slice(0, 1).map((x) => asIs(t("se.try.month", { type: i18n.docType(x) }))),
    ...kinds.slice(1, 2).map((x) => asIs(t("se.try.year", { type: i18n.docType(x) }))),
    // Said in words; the field then shows how it is written.
    ...(kinds.some((x) => WITH_AMOUNT.includes(x)) ? [{ label: t("se.try.over"), q: t("se.try.amount") }] : []),
  ];
  const browse = (x: DocumentType) => {
    Keyboard.dismiss();
    setLead(x);
    setType(x);
  };

  return (
    <Canvas style={{ paddingTop: insets.top }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingLeft: 6 + side, paddingRight: pageInset + side, paddingVertical: 6 }}>
        <IconButton icon="back" label={t("common.back")} size={44} onPress={goBack} />
        <View style={{ flex: 1 }}>
          <SearchField value={q} onChangeText={setQ} autoFocus={!asked} placeholder={t("se.placeholder")} label={t("common.search")} onSubmit={remember} clearLabel={t("se.clear")} />
        </View>
      </View>

      {!idle && types.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: pageInset + side, paddingTop: 4, paddingBottom: 10 }}>
          <Chip icon="calendar" label={t(`se.period.${period}`)} selected={period !== "any"} onPress={() => (Keyboard.dismiss(), setSheet(true))} />
          {[...types.filter((x) => x === lead), ...types.filter((x) => x !== lead)].map((x) => (
            <Chip key={x} icon={docTypeIcon(x)} label={i18n.docType(x)} selected={type === x} onPress={() => setType(type === x ? null : x)} />
          ))}
        </ScrollView>
      ) : null}

      {results === null || idle ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 10, paddingBottom: insets.bottom + 32, gap: 26 }}>
          {settings.recentSearches.length > 0 ? (
            <View>
              <SectionTitle title={t("se.recent")} link={t("se.forget")} onLink={() => update((s) => ({ ...s, recentSearches: [] }))} />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {settings.recentSearches.map((x) => (
                  <Chip key={x} icon="clock" label={x} onPress={() => setQ(x)} />
                ))}
              </View>
            </View>
          ) : null}
          {examples.length > 0 && settings.recentSearches.length < 3 ? (
            <View>
              <SectionTitle title={t("se.try")} />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {examples.map((x) => (
                  <Chip key={x.q} icon="search" label={x.label} onPress={() => (Keyboard.dismiss(), setQ(x.q))} />
                ))}
              </View>
            </View>
          ) : null}
          {types.length > 0 ? (
            <View>
              <SectionTitle title={t("se.byType")} />
              <Panel style={{ paddingVertical: 8, paddingHorizontal: 6 }}>
                <TypeGrid types={types} counts={new Map((counted ?? []).map((x) => [x.type, x.count]))} onPick={browse} />
              </Panel>
            </View>
          ) : null}
          {tags.length > 0 ? (
            <View>
              <SectionTitle title={t("ds.tags")} />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {tags.map((x) => (
                  <Chip key={x.name} label={`#${x.name}`} onPress={() => router.push({ pathname: "/smart/[id]", params: { id: "tag", tag: x.name } })} />
                ))}
              </View>
            </View>
          ) : null}
          {counted?.length === 0 ? <EmptyState icon="search" title={t("se.nothing")} body={t("se.nothing.body")} /> : null}
        </ScrollView>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(d) => d.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 32, paddingHorizontal: side }}
          ListHeaderComponent={
            <View style={{ paddingHorizontal: pageInset }}>
              {tools.length > 0 ? (
                <View style={{ paddingTop: 4, paddingBottom: 20 }}>
                  <SectionTitle title={t("se.tools")} />
                  <Panel style={{ paddingVertical: 14, paddingHorizontal: 6 }}>
                    <ToolGrid tools={tools} />
                  </Panel>
                </View>
              ) : null}
              {results.length > 0 && meant && meant.types.length + when.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: 4, paddingBottom: 8 }}>
                  {meant.types.map((x) => (
                    <StatusPill key={x} tone="info" icon={docTypeIcon(x)} label={i18n.docType(x)} />
                  ))}
                  {when ? <StatusPill tone={found?.late ? "neutral" : "info"} icon="calendar" label={when} /> : null}
                </View>
              ) : null}
              {results.length > 0 ? (
                <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 4, paddingBottom: 9 }}>
                  {found?.late ? t("se.late", { when, count: results.length }) : meant && meant.types.length === 0 && !when ? t("se.some", { count: results.length }) : t("m.search.results", { count: results.length })}
                </Txt>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <EmptyState icon="search" title={t("se.none")} body={t("se.none.body")} compact={tools.length > 0}>
              {type !== null || period !== "any" ? (
                <TextLink
                  label={t("se.widen")}
                  onPress={() => {
                    setType(null);
                    setPeriod("any");
                  }}
                />
              ) : null}
            </EmptyState>
          }
          ListFooterComponent={
            terms.length > 0 ? (
              <View style={{ paddingHorizontal: pageInset, paddingTop: 20 }}>
                <UnsearchedScripts />
              </View>
            ) : undefined
          }
          renderItem={({ item, index }) => (
            <ListCell first={index === 0} last={index === results.length - 1}>
              <DocLine doc={item} sort="document_date" terms={found?.marks ?? []} found={item.text ? snippetOf(item.text, found?.marks ?? []) : null} place onPress={() => open(item)} />
            </ListCell>
          )}
        />
      )}
      <ChoiceSheet<Period> visible={sheet} title={t("se.period")} options={PERIODS.map((p) => ({ value: p, label: t(`se.period.${p}`) }))} value={period} onPick={setPeriod} onClose={() => setSheet(false)} />
    </Canvas>
  );
}
