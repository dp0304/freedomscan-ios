/** Choosing saved things: a searchable list of documents and the folder tree. */
import { folderHue } from "@freedomscan/ui/hues";
import { useMemo, useState } from "react";
import { FlatList, StyleSheet, View, type FlatListProps, type ListRenderItem } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ListedDocument, FolderRecord } from "../lib/library/types.ts";
import { findDocuments } from "../lib/search.ts";
import { useApp } from "../state/app.tsx";
import { useLibraryQuery } from "../state/hooks.ts";
import { NewFolderSheet } from "./add-sheet.tsx";
import { useHue } from "./art.tsx";
import { useColumn } from "./column.tsx";
import { DocLine, SelectDot } from "./doc-row.tsx";
import { Surface } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { EmptyState, SearchField, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { cardRadius, pageInset, SEAM, useTheme } from "./theme.ts";

export function DocPicker({
  onPick,
  exclude,
  bottom = 0,
  header,
  picked,
  onScroll,
}: {
  onPick: (doc: ListedDocument) => void;
  exclude?: string | readonly string[];
  bottom?: number;
  header?: React.ReactElement;
  /** Several can be chosen: their ids in order; `onPick` adds and takes away. */
  picked?: readonly string[];
  onScroll?: FlatListProps<ListedDocument>["onScroll"];
}) {
  const { t, library, locale } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const [q, setQ] = useState("");
  const docs = useLibraryQuery(
    async () => {
      if (!library) return null;
      const found = q.trim() ? (await findDocuments(library.repo, q, { now: new Date(), locale })).docs : await library.repo.listDocuments({ sort: "captured_at" });
      return found.filter((d) => (typeof exclude === "string" ? d.id !== exclude : !exclude?.includes(d.id)));
    },
    [library, q, String(exclude)],
    null as ListedDocument[] | null,
  );
  const render: ListRenderItem<ListedDocument> = ({ item, index }) => {
    const first = index === 0;
    const last = index === (docs?.length ?? 0) - 1;
    return (
      <Surface
        style={{
          marginHorizontal: pageInset,
          marginTop: first ? 0 : SEAM,
          backgroundColor: c.surface,
          overflow: "hidden",
          borderTopLeftRadius: first ? cardRadius : 0,
          borderTopRightRadius: first ? cardRadius : 0,
          borderBottomLeftRadius: last ? cardRadius : 0,
          borderBottomRightRadius: last ? cardRadius : 0,
        }}
      >
        {first ? null : <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 82, marginRight: 14 }} />}
        {picked ? (
          <DocLine doc={item} selected={picked.includes(item.id)} onPress={() => onPick(item)} onLongPress={() => onPick(item)} trailing={<View style={{ marginRight: 10 }}><SelectDot on={picked.includes(item.id)} index={picked.includes(item.id) ? picked.indexOf(item.id) + 1 : undefined} /></View>} />
        ) : (
          <DocLine doc={item} onPress={() => onPick(item)} trailing={<Icon name="chevron" size={20} color={c.textTertiary} style={{ marginRight: 8 }} />} />
        )}
      </Surface>
    );
  };
  return (
    <FlatList
      style={{ flex: 1 }}
      data={docs ?? []}
      extraData={picked}
      keyExtractor={(d) => d.id}
      renderItem={render}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      onScroll={onScroll}
      scrollEventThrottle={32}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 + bottom, paddingHorizontal: side }}
      ListHeaderComponent={
        <View style={{ paddingHorizontal: pageInset, paddingTop: 8, paddingBottom: 14, gap: 14 }}>
          {header}
          <SearchField value={q} onChangeText={setQ} placeholder={t("pk.search")} label={t("pk.search")} />
        </View>
      }
      ListEmptyComponent={docs ? <EmptyState icon="doc" title={t(q.trim() ? "pk.noMatch" : "pk.none")} /> : undefined}
    />
  );
}

/** Small folder glyph in the folder's own colour. */
export function FolderGlyph({ folder, size = 26 }: { folder: Pick<FolderRecord, "systemKey" | "name">; size?: number }) {
  return <Icon name="folder" size={size} color={useHue(folderHue(folder)).glyph} filled />;
}

/** Parents before children, siblings by name; `depth` 0 = in the library's root. */
export function folderTree(folders: readonly FolderRecord[]): { folder: FolderRecord; depth: number }[] {
  return [...folders]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((folder) => ({ folder, depth: folder.path.split("/").length - 1 }));
}

export function FolderPicker({ value, current, onChange }: { value: string | null; /** Where the documents are now. */ current?: string | null; onChange: (f: FolderRecord) => void }) {
  const { t, library } = useApp();
  const { c } = useTheme();
  const [creating, setCreating] = useState(false);
  const folders = useLibraryQuery(async () => (library ? await library.repo.listFolders() : []), [library], [] as FolderRecord[]);
  const rows = useMemo(() => folderTree(folders), [folders]);
  const parent = folders.find((f) => f.path === value) ?? null;

  return (
    <>
      <Surface style={{ backgroundColor: c.surface, borderRadius: cardRadius, overflow: "hidden" }}>
        {/* First, because it is looked for when none of the others fits; into the chosen folder, or at the top. */}
        <Press accessibilityRole="button" accessibilityLabel={parent ? `${t("fo.sub.new")}: ${parent.name}` : t("m.docs.newFolder")} onPress={() => setCreating(true)} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, paddingHorizontal: 16 }}>
          <Icon name="folderAdd" size={26} color={c.primary} />
          <Txt v="callout" weight="500" color={c.primary} lines={1} style={{ flex: 1 }}>
            {parent ? t("fo.sub.new") : t("m.docs.newFolder")}
          </Txt>
        </Press>
        {rows.map(({ folder, depth }) => {
          const on = folder.path === value;
          return (
            <Press ground={on ? "surface" : undefined}
              key={folder.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={folder.path.split("/").join(", ")}
              onPress={() => onChange(folder)}
              feedback="highlight"
              style={{ backgroundColor: on ? c.primarySubtle : undefined }}
            >
              <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 54 + depth * 22 }} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, paddingLeft: 16 + depth * 22, paddingRight: 16 }}>
                <FolderGlyph folder={folder} />
                <Txt v="callout" weight={on ? "600" : undefined} lines={1} style={{ flex: 1 }}>
                  {folder.name}
                </Txt>
                {folder.path === current ? (
                  <Txt v="footnote" color={c.textTertiary}>
                    {t("mv.here")}
                  </Txt>
                ) : null}
                {on ? <Icon name="check" size={22} color={c.primary} /> : null}
              </View>
            </Press>
          );
        })}
      </Surface>
      <NewFolderSheet visible={creating} parent={parent} onClose={() => setCreating(false)} onDone={onChange} />
    </>
  );
}
