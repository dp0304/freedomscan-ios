/**
 * "What do you want to do?": one field that finds functions in plain words and files by what stands in them. With an
 * empty field it lists what people do most; "All functions" holds the rest. Files are found in their names, text, tags
 * and details, or by a question ("上個月的收據"). `?q=` starts with a word.
 */
import type { DocumentType } from "@freedomscan/schema";
import { router, useLocalSearchParams } from "expo-router";
import { useState, type ReactNode } from "react";
import { FlatList, Keyboard, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { lastOnly } from "../src/lib/last-only.ts";
import type { ListedDocument, TypeCount } from "../src/lib/library/types.ts";
import { findDocuments, hasWords, isBlank, parseLocalQuery, PERIODS, rememberSearch, snippetOf, typesInOrder, type Found, type Period } from "../src/lib/search.ts";
import { isoDate } from "../src/lib/time.ts";
import { dueNow } from "../src/lib/study/mistakes.ts";
import { commonTools, type ToolId } from "../src/lib/tools.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { useMistakes } from "../src/state/mistakes.ts";
import { columnsIn, useColumn } from "../src/ui/column.tsx";
import { Marks, openDoc } from "../src/ui/doc-row.tsx";
import { docTypeIcon } from "../src/ui/glyphs.ts";
import { Canvas } from "../src/ui/ground.tsx";
import { HomeBar, useBarRoom } from "../src/ui/home-bar.tsx";
import { Icon } from "../src/ui/icons.tsx";
import { Button, Chip, IconButton, Sheet, StatusPill, TextLink, Txt, useKeyboardHeight } from "../src/ui/kit.tsx";
import { goBack } from "../src/ui/nav-bar.tsx";
import { openTool } from "../src/ui/navigate.ts";
import { Press } from "../src/ui/press.tsx";
import { UnsearchedScripts } from "../src/ui/read/script-offer.tsx";
import { BigTitle } from "../src/ui/screen.tsx";
import { ShelfPaper } from "../src/ui/shelf.tsx";
import { isCjkText, lightWeight, pageInset, useTheme } from "../src/ui/theme.ts";
import { useToolSearch } from "../src/ui/tool-search.ts";

/** Kinds of documents that have an amount. */
const WITH_AMOUNT: readonly DocumentType[] = ["receipt", "invoice", "bill"];
const INSET = pageInset + 4;
const GAP = 24;
/** So many functions stand over the files that were found; the others come out with one tap. */
const FEW = 3;

export default function AskScreen() {
  const asked = useLocalSearchParams<{ q?: string }>().q ?? "";
  // Opened again with another word while it is in front: it starts anew.
  return <Ask key={asked} asked={asked} />;
}

function Ask({ asked }: { asked: string }) {
  const { t, i18n, library, settings, update } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, side } = useColumn();
  const room = useBarRoom();
  const keyboard = useKeyboardHeight();
  const [q, setQ] = useState(asked);
  const [types, setTypes] = useState<readonly DocumentType[]>([]);
  const [period, setPeriod] = useState<Period>("any");
  const [filtering, setFiltering] = useState(false);
  const [more, setMore] = useState(false);
  /** Null until the library is open. */
  const counted = useLibraryQuery(async () => (library ? typesInOrder(await library.repo.countByType()) : null), [library], null as TypeCount[] | null);
  const query = parseLocalQuery(q, i18n.locale);
  const { terms } = query;
  const idle = isBlank(query);
  const [look] = useState(lastOnly);
  const found = useLibraryQuery(async (): Promise<Found | null> => (library && !idle ? look(() => findDocuments(library.repo, q, { now: new Date(), locale: i18n.locale, types: [...types], period })) : null), [library, q, types, period, idle], null);
  const results = idle ? [] : (found?.docs ?? []);
  const marks = found?.marks ?? [];
  const meant = found?.meant ?? null;
  const narrowed = types.length > 0 || period !== "any";
  const timeName = ({ start, end }: { start: string; end: string }) =>
    start.endsWith("-01-01") && end.endsWith("-12-31") ? t("se.year", { year: start.slice(0, 4) }) : start.endsWith("-01") && start.slice(0, 7) === end.slice(0, 7) ? i18n.month(start) : `${i18n.day(start)} – ${i18n.day(end)}`;
  const when = meant?.dates ? timeName(meant.dates) : "";
  // One letter finds half of them, one Chinese character says something already. Who narrows by type or time wants a file.
  const said = terms.join(" ");
  const tools = useToolSearch(!narrowed && (said.length > 1 || /[\u3400-\u9fff]/.test(said)) ? said : "");
  const shown = more ? tools : tools.slice(0, FEW);

  const type = (v: string) => {
    setQ(v);
    setMore(false);
  };
  const remember = () => q.trim() && update((s) => ({ ...s, recentSearches: rememberSearch(s.recentSearches, q) }));
  const open = (d: ListedDocument) => {
    remember();
    openDoc(d.id);
  };

  const inner = width - INSET * 2;
  const columns = columnsIn(inner, 150, GAP);
  const cell = Math.floor((inner - GAP * (columns - 1)) / columns);
  const foot = insets.bottom + room + (keyboard > 0 ? keyboard - insets.bottom : 0);

  return (
    <Canvas style={{ paddingTop: insets.top }}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingRight: 12 + side, paddingTop: 6 }}>
        <IconButton icon="close" label={t("common.close")} color={c.text} size={48} onPress={goBack} />
      </View>
      {idle ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: INSET + side, paddingTop: 8, paddingBottom: foot }}>
          <BigTitle>{t("ak.title")}</BigTitle>
          <View style={{ height: 24 }} />
          <Usual />
          <Before counted={counted} onPick={type} />
        </ScrollView>
      ) : (
        <FlatList
          key={columns}
          data={results}
          keyExtractor={(d) => d.id}
          numColumns={columns}
          columnWrapperStyle={{ gap: GAP, paddingHorizontal: INSET + side, marginBottom: 22 }}
          initialNumToRender={6}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingBottom: foot }}
          ListHeaderComponent={
            <View style={{ paddingHorizontal: INSET + side, paddingBottom: 14 }}>
              {shown.map((id, i) => (
                <Row key={id} line={i > 0} tall text={<Marks text={t(`act.${id}`)} terms={terms} />} label={t(`act.${id}`)} under={nameFor(t, id, terms)} onPress={() => (remember(), openTool(id))} />
              ))}
              {tools.length > shown.length ? <Row line small text={t("ak.moreTools", { count: tools.length - shown.length })} onPress={() => setMore(true)} icon="chevronDown" /> : null}
              {results.length > 0 || narrowed ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, marginTop: tools.length > 0 ? 20 : 4 }}>
                  <Txt v="secondary" color={c.textSecondary} style={{ flex: 1 }} tabular>
                    {found?.late ? t("se.late", { when, count: results.length }) : meant && meant.types.length === 0 && !when ? t("se.some", { count: results.length }) : t("ak.files", { count: results.length })}
                  </Txt>
                  <Press accessibilityRole="button" accessibilityLabel={t("ak.filter")} accessibilityState={{ selected: narrowed }} onPress={() => (Keyboard.dismiss(), setFiltering(true))} style={{ minHeight: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.quiet, overflow: "hidden" }}>
                    <Icon name="filter" size={18} color={c.textSecondary} />
                    <Txt v="secondary" weight="500">
                      {t("ak.filter")}
                    </Txt>
                    {narrowed ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.primary }} /> : null}
                  </Press>
                </View>
              ) : null}
              {results.length > 0 && meant && meant.types.length + when.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 4 }}>
                  {meant.types.map((x) => (
                    <StatusPill key={x} tone="info" icon={docTypeIcon(x)} label={i18n.docType(x)} />
                  ))}
                  {when ? <StatusPill tone={found?.late ? "neutral" : "info"} icon="calendar" label={when} /> : null}
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            found === null ? undefined : (
              <View style={{ paddingHorizontal: INSET + side, paddingTop: tools.length > 0 ? 4 : 12, gap: 10 }}>
                {tools.length > 0 ? (
                  narrowed ? null : (
                    <Txt v="secondary" color={c.textSecondary}>
                      {t("ak.noFile")}
                    </Txt>
                  )
                ) : (
                  <>
                    <BigTitle>{t("ak.none")}</BigTitle>
                    <Txt color={c.textSecondary}>{t("ak.none.d")}</Txt>
                    <View style={{ height: 8 }} />
                    <Row text={t("ak.all")} onPress={() => openTool("all")} />
                  </>
                )}
                {narrowed ? (
                  <TextLink
                    label={t("se.widen")}
                    onPress={() => {
                      setTypes([]);
                      setPeriod("any");
                    }}
                  />
                ) : null}
              </View>
            )
          }
          ListFooterComponent={
            terms.length > 0 ? (
              <View style={{ paddingHorizontal: INSET + side, paddingTop: 8 }}>
                <UnsearchedScripts />
              </View>
            ) : undefined
          }
          renderItem={({ item }) => {
            // The name tells it already; otherwise the line of the page that has the word.
            const line = item.text && !terms.every((w) => hasWords(item.title, w)) ? snippetOf(item.text, marks, 6, 44) : null;
            return <ShelfPaper doc={item} width={cell} height={Math.min(330, Math.round(cell * 1.42))} terms={marks} found={line} onOpen={open} />;
          }}
        />
      )}
      <HomeBar field={{ value: q, onChangeText: type, onSubmit: remember }} />
      <FilterSheet visible={filtering} kinds={(counted ?? []).map((x) => x.type)} types={types} period={period} onTypes={setTypes} onPeriod={setPeriod} onClose={() => setFiltering(false)} />
    </Canvas>
  );
}

/** What a function is called elsewhere in the app, where that is the word somebody typed and the plain words don't have it. */
function nameFor(t: (key: string) => string, id: ToolId, terms: readonly string[]): ReactNode {
  const name = t(`tool2.${id}`);
  return terms.some((w) => hasWords(name, w) && !hasWords(t(`act.${id}`), w)) ? <Marks text={name} terms={terms} /> : null;
}

/** One thing to do: a line of large light type. */
function Row({ text, label, under, line = false, tall, small, icon = "chevron", onPress }: { text: ReactNode; label?: string; under?: ReactNode; line?: boolean; tall?: boolean; small?: boolean; icon?: "chevron" | "chevronDown"; onPress: () => void }) {
  const { c } = useTheme();
  const size = small ? 19 : tall ? 24 : 23;
  return (
    <Press accessibilityRole="button" accessibilityLabel={label ?? (typeof text === "string" ? text : undefined)} onPress={onPress} feedback="highlight" style={{ minHeight: tall ? 76 : small ? 60 : 66, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderTopWidth: line ? StyleSheet.hairlineWidth : 0, borderTopColor: c.borderStrong }}>
      <View style={{ flex: 1 }}>
        <Txt v="title" maxScale={1.7} color={small ? c.textSecondary : c.text} style={{ fontSize: size, lineHeight: Math.round(size * (isCjkText() ? 1.44 : 1.28)), fontWeight: small ? "400" : lightWeight() }}>
          {text}
        </Txt>
        {under ? (
          <Txt v="secondary" color={c.textSecondary}>
            {under}
          </Txt>
        ) : null}
      </View>
      <Icon name={icon} size={22} color={c.textTertiary} />
    </Press>
  );
}

/** What is due today, then what people do most, then everything. */
function Usual() {
  const { t, useProfile, settings } = useApp();
  const mistakes = useMistakes();
  const due = dueNow(mistakes ?? [], isoDate()).length;
  const tools = commonTools(useProfile, settings.homeTools).filter((id) => id !== "mistakes" || due === 0);
  return (
    <>
      {due > 0 ? <Row text={t("ak.review", { count: due })} onPress={() => router.push("/tools/mistakes?review=1" as never)} /> : null}
      {tools.map((id, i) => (
        <Row key={id} line={i > 0 || due > 0} text={t(`act.${id}`)} onPress={() => openTool(id)} />
      ))}
      <Row line small text={t("ak.all")} onPress={() => openTool("all")} />
    </>
  );
}

/** What was looked for before; who has not looked for anything yet sees that a sentence works, too. */
function Before({ counted, onPick }: { counted: TypeCount[] | null; onPick: (q: string) => void }) {
  const { t, i18n, settings, update } = useApp();
  const { c } = useTheme();
  const kinds = (counted ?? []).map((x) => x.type).filter((x) => x !== "other");
  const asIs = (q: string) => ({ label: q, q });
  const examples = [
    ...kinds.slice(0, 1).map((x) => asIs(t("se.try.month", { type: i18n.docType(x) }))),
    ...kinds.slice(1, 2).map((x) => asIs(t("se.try.year", { type: i18n.docType(x) }))),
    // Said in words; the field then shows how it is written.
    ...(kinds.some((x) => WITH_AMOUNT.includes(x)) ? [{ label: t("se.try.over"), q: t("se.try.amount") }] : []),
  ];
  const recent = settings.recentSearches;
  const list = recent.length > 0 ? recent.map(asIs) : examples;
  if (list.length === 0) return null;
  return (
    <View style={{ paddingTop: 22, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Txt v="secondary" color={c.textSecondary} header style={{ flex: 1 }}>
          {t(recent.length > 0 ? "ak.recent" : "ak.try")}
        </Txt>
        {recent.length > 0 ? <TextLink label={t("se.forget")} color={c.textSecondary} onPress={() => update((s) => ({ ...s, recentSearches: [] }))} /> : null}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {list.map((x) => (
          <Chip key={x.q} label={x.label} onPress={() => (Keyboard.dismiss(), onPick(x.q))} />
        ))}
      </View>
    </View>
  );
}

/** When it was, and what kind it is. */
function FilterSheet({ visible, kinds, types, period, onTypes, onPeriod, onClose }: { visible: boolean; kinds: readonly DocumentType[]; types: readonly DocumentType[]; period: Period; onTypes: (v: readonly DocumentType[]) => void; onPeriod: (v: Period) => void; onClose: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ak.filter")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={onClose} />}>
      <Txt v="secondary" color={c.textSecondary} header>
        {t("se.period")}
      </Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingBottom: 12 }}>
        {PERIODS.map((p) => (
          <Chip key={p} label={t(`se.period.${p}`)} selected={p === period} onPress={() => onPeriod(p)} />
        ))}
      </View>
      {kinds.length > 0 ? (
        <>
          <Txt v="secondary" color={c.textSecondary} header>
            {t("se.byType")}
          </Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {kinds.map((x) => (
              <Chip key={x} label={i18n.docType(x)} selected={types.includes(x)} onPress={() => onTypes(types.includes(x) ? types.filter((y) => y !== x) : [...types, x])} />
            ))}
          </View>
        </>
      ) : null}
    </Sheet>
  );
}
