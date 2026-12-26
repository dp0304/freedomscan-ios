/** Lists the app keeps by itself: to confirm, expiring, by tag, this year's receipts… */
import { router, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { smartFolder, type SmartId } from "../../src/lib/smart.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { useColumn } from "../../src/ui/column.tsx";
import { DocCell, docItems, MonthLabel } from "../../src/ui/doc-list.tsx";
import type { IconName } from "../../src/ui/icons.tsx";
import { EmptyState, IconButton } from "../../src/ui/kit.tsx";
import { NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { pageInset, useTheme } from "../../src/ui/theme.ts";

const EMPTY_ICON: Partial<Record<SmartId, IconName>> = { toSort: "checkCircle", expiring: "clock", tag: "tag", sensitive: "lock", receiptsThisYear: "receipt" };

export default function Smart() {
  const { id, tag } = useLocalSearchParams<{ id: SmartId; tag?: string }>();
  const { t, i18n, library } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const { under, onScroll } = useUnder();
  const data = useLibraryQuery(async () => (library ? smartFolder(library.repo, id, { tag, now: new Date() }) : null), [library, id, tag], null);
  const title = id === "tag" ? `#${tag}` : t(id === "toSort" ? "m.docs.filter.toSort" : id === "pendingPdf" ? "m.docs.filter.pendingPdf" : `m.docs.smart.${id}`);
  // Sorted by what is due next, the day in the row is that one, and months would only be in the way.
  const items = useMemo(() => docItems(data?.docs ?? [], data?.sort ?? "captured_at", data?.due ? undefined : i18n.month), [data, i18n]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={title} line={under} subtitle={data?.docs.length ? t("dl.count", { count: data.docs.length }) : undefined} actions={<IconButton icon="search" label={t("common.search")} onPress={() => router.push("/search")} />} />
      <FlatList
        data={items}
        keyExtractor={(x) => x.key}
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 32, paddingHorizontal: side }}
        ListEmptyComponent={
          data ? (
            <View style={{ paddingHorizontal: pageInset }}>
              <EmptyState icon={EMPTY_ICON[id] ?? "doc"} title={id === "toSort" ? t("empty.review") : id === "expiring" ? t("empty.reminders") : t("m.docs.folderEmpty")} />
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          if (item.kind === "month") return <MonthLabel label={item.label} first={index === 0} />;
          const due = data?.due?.get(item.doc.id);
          return <DocCell doc={item.doc} sort={data?.sort ?? "captured_at"} when={due ? `${i18n.day(due)} · ${i18n.relativeDays(due)}` : undefined} known={id === "toSort" || id === "pendingPdf" ? id : undefined} first={item.first} last={item.last} />;
        }}
      />
    </View>
  );
}
