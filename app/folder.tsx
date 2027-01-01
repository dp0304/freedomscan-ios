/** Inside a folder: its folders, then its documents, newest first, with month headings when long. */
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isInFolder, type SortKey } from "../src/lib/library/types.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { AddSheet } from "../src/ui/add-sheet.tsx";
import { SectionTitle } from "../src/ui/art.tsx";
import { useColumn } from "../src/ui/column.tsx";
import { DocCell, docItems, MonthLabel } from "../src/ui/doc-list.tsx";
import { FolderActions } from "../src/ui/folder-actions.tsx";
import { FolderGrid } from "../src/ui/folder-card.tsx";
import { Canvas } from "../src/ui/ground.tsx";
import { Icon } from "../src/ui/icons.tsx";
import { Button, EmptyState, IconButton, OptionList, Sheet, Txt } from "../src/ui/kit.tsx";
import { goBack, NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { openCamera } from "../src/ui/navigate.ts";
import { Press } from "../src/ui/press.tsx";
import { useSeenIn } from "../src/ui/server/news-row.tsx";
import { pageInset, radius, useTheme } from "../src/ui/theme.ts";

const SORTS: { value: SortKey; label: string }[] = [
  { value: "document_date", label: "m.docs.sort.documentDate" },
  { value: "captured_at", label: "m.docs.sort.added" },
  { value: "title", label: "m.docs.sort.name" },
];

export default function Folder() {
  const params = useLocalSearchParams<{ path: string }>();
  const { t, i18n, library, useProfile } = useApp();
  const { c } = useTheme();
  const { width, side } = useColumn();
  const insets = useSafeAreaInsets();
  const [path, setPath] = useState(params.path);
  const [sort, setSort] = useState<SortKey>("captured_at");
  const [sheet, setSheet] = useState<null | "add" | "sort" | "actions">(null);
  const { under, onScroll } = useUnder();
  const sortLabel = t(SORTS.find((s) => s.value === sort)?.label ?? "");
  const data = useLibraryQuery(
    async () => {
      if (!library) return null;
      const { repo } = library;
      const [folders, docs] = await Promise.all([repo.listFolders(), repo.listDocuments({ folderPath: path, sort })]);
      const self = folders.find((f) => f.path === path) ?? null;
      const inside = folders.filter((f) => self && f.parentId === self.id);
      const below = inside.length > 0 ? await repo.listDocuments({ folderPath: path, includeSubfolders: true }) : [];
      return {
        self,
        docs,
        // As many as the folder's card says: with those in the folders inside.
        total: inside.length > 0 ? below.length : docs.length,
        inside: inside.map((folder) => {
          const mine = below.filter((d) => isInFolder(d.folderPath, folder.path, true));
          return { folder, count: mine.length, previews: mine.slice(0, 3) };
        }),
      };
    },
    [library, path, sort],
    null,
  );
  const docs = data?.docs;
  useSeenIn(path);
  const items = useMemo(() => docItems(docs ?? [], sort, i18n.month), [docs, sort, i18n]);
  const empty = docs?.length === 0 && data?.inside.length === 0;
  return (
    <Canvas>
      <NavBar
        title={data?.self?.name ?? path.split("/").pop() ?? path}
        subtitle={data && data.total > 0 ? t("dl.count", { count: data.total }) : undefined}
        actions={
          data?.self ? (
            <>
              <IconButton icon="plus" label={t("dl.add")} onPress={() => setSheet("add")} size={44} />
              <IconButton icon="more" label={t("common.more")} onPress={() => setSheet("actions")} size={44} />
            </>
          ) : null
        }
        line={under}
      />
      <FlatList
        keyboardShouldPersistTaps="handled"
        data={items}
        keyExtractor={(x) => x.key}
        initialNumToRender={10}
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 32, paddingHorizontal: side }}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: pageInset, gap: 18 }}>
            {data && data.inside.length > 0 ? (
              <View>
                <SectionTitle title={t("fo.sub")} />
                <FolderGrid folders={data.inside} width={width - pageInset * 2} />
              </View>
            ) : null}
            {docs && (docs.length > 1 || (docs.length > 0 && data && data.inside.length > 0)) ? (
              <View style={{ flexDirection: "row", alignItems: "center", minHeight: 36, marginTop: -6, marginBottom: 4 }}>
                <Txt v="headline" header lines={1} style={{ flex: 1, fontSize: 18, paddingHorizontal: 2 }}>
                  {data && data.inside.length > 0 ? t("nav.documents") : ""}
                </Txt>
                {docs.length > 1 ? (
                  <Press
                    accessibilityRole="button"
                    accessibilityLabel={`${t("m.docs.sortBy")}: ${sortLabel}`}
                    onPress={() => setSheet("sort")}
                    feedback="highlight"
                    hitSlop={6}
                    style={{ flexDirection: "row", alignItems: "center", gap: 3, minHeight: 36, paddingLeft: 10, paddingRight: 4, borderRadius: radius.full, overflow: "hidden" }}
                  >
                    <Txt v="subhead" color={c.textSecondary}>
                      {sortLabel}
                    </Txt>
                    <Icon name="chevronDown" size={18} color={c.textSecondary} />
                  </Press>
                ) : null}
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          empty ? (
            <View style={{ paddingHorizontal: pageInset }}>
              <EmptyState icon="folderOpen" title={t("fo.empty")} body={t("fo.empty.body")}>
                <Button kind="hero" icon="scan" title={t("common.scan")} onPress={() => openCamera(useProfile.cameraDefaultMode, { folder: path })} />
              </EmptyState>
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => (item.kind === "month" ? <MonthLabel label={item.label} first={index === 0} /> : <DocCell doc={item.doc} sort={sort} first={item.first} last={item.last} />)}
      />
      <Sheet visible={sheet === "sort"} onClose={() => setSheet(null)} title={t("m.docs.sortBy")} closeLabel={t("common.close")}>
        <OptionList
          options={SORTS.map((s) => ({ value: s.value, label: t(s.label) }))}
          value={sort}
          onChange={(s) => {
            setSort(s);
            setSheet(null);
          }}
        />
      </Sheet>
      <AddSheet visible={sheet === "add"} folder={data?.self} onClose={() => setSheet(null)} />
      <FolderActions
        item={sheet === "actions" && data?.self ? { folder: data.self } : null}
        onClose={() => setSheet(null)}
        onDone={(next) => (next === null ? goBack() : setPath(next))}
      />
    </Canvas>
  );
}
