/**
 * Documents: filter chips that only show what the library has, folders, then every document as a
 * list or grid (remembered). A long press selects; the bar at the bottom then works on all of them.
 */
import type { DocumentType } from "@freedomscan/schema";
import { TRASH_RETENTION_DAYS } from "@freedomscan/schema";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { BackHandler, ScrollView, View } from "react-native";
import { folderPreviews } from "../../src/lib/home.ts";
import { moveToTrash, restoreFromTrash, updateDocumentMeta } from "../../src/lib/library/documents.ts";
import type { ListedDocument, SortKey } from "../../src/lib/library/types.ts";
import { CARD_TYPES, comingUp, dueDays, EXPIRING_DAYS } from "../../src/lib/smart.ts";
import { shareDocuments } from "../../src/native/share.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { AddSheet } from "../../src/ui/add-sheet.tsx";
import { SectionTitle } from "../../src/ui/art.tsx";
import { ColumnLimit, columnsIn, PAGE_COLUMN, TEXT_COLUMN, useColumn } from "../../src/ui/column.tsx";
import { DocCell, docItems, MonthLabel, type DocItem } from "../../src/ui/doc-list.tsx";
import { DocGridCard } from "../../src/ui/doc-row.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { FolderTile } from "../../src/ui/folder-card.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { ActionBar, Button, Chip, EmptyState, IconButton, OptionList, Sheet, TextField, Txt } from "../../src/ui/kit.tsx";
import { openCamera } from "../../src/ui/navigate.ts";
import { Press } from "../../src/ui/press.tsx";
import { TabList } from "../../src/ui/screen.tsx";
import { sheets } from "../../src/ui/sheet-store.ts";
import { tabBar } from "../../src/ui/tab-bar.tsx";
import { pageInset, radius, scanButtonRise, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

const SORTS: SortKey[] = ["captured_at", "document_date", "title"];
const sortLabelKey = (s: SortKey) => (s === "document_date" ? "m.docs.sort.documentDate" : s === "captured_at" ? "m.docs.sort.added" : "m.docs.sort.name");
const MONEY: ReadonlySet<DocumentType> = new Set<DocumentType>(["receipt", "invoice", "bill", "bank_statement", "pay_stub", "tax_form"]);
/** Narrowest picture of a document in the grid, and the room between two. */
const CELL = 168;
const GAP = 14;

export default function Documents() {
  const grid = useApp().settings.documentsView === "grid";
  return (
    <ColumnLimit max={grid ? PAGE_COLUMN : TEXT_COLUMN}>
      <DocumentsTab />
    </ColumnLimit>
  );
}

function DocumentsTab() {
  const app = useApp();
  const { t, i18n, library, deps, refresh, settings, update, useProfile, syncReminders } = app;
  const { c } = useTheme();
  const { width } = useColumn();
  const params = useLocalSearchParams<{ filter?: string }>();
  const [filter, setFilter] = useState(params.filter ?? "all");
  const [sort, setSort] = useState<SortKey>("captured_at");
  const [sheet, setSheet] = useState<null | "sort" | "add" | "tag">(null);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const selecting = selected !== null;
  const view = settings.documentsView;
  useEffect(() => {
    if (params.filter) setFilter(params.filter);
  }, [params.filter]);

  const data = useLibraryQuery(
    async () => {
      if (!library) return null;
      const [folders, docs, tags, reminders] = await Promise.all([
        library.repo.listFolders(),
        library.repo.listDocuments({ sort }),
        library.repo.listTags(),
        library.repo.listReminders(comingUp(new Date(), EXPIRING_DAYS)),
      ]);
      return { folders: folderPreviews(folders, docs), docs, tags, due: dueDays(reminders) };
    },
    [library, sort],
    null,
  );
  const all: readonly ListedDocument[] = data?.docs ?? [];

  const filters = useMemo(() => {
    const tests: { id: string; label: string; test: (d: ListedDocument) => boolean }[] = [
      { id: "toSort", label: t("m.docs.filter.toSort"), test: (d) => d.needsReview },
      { id: "expiring", label: t("m.docs.smart.expiring"), test: (d) => data?.due.has(d.id) ?? false },
      { id: "ids", label: t("dl.ids"), test: (d) => CARD_TYPES.includes(d.type) },
      { id: "money", label: t("dl.money"), test: (d) => MONEY.has(d.type) },
      { id: "sensitive", label: t("m.docs.smart.sensitive"), test: (d) => d.sensitivity === "sensitive" },
      ...(data?.tags ?? []).map((x) => ({ id: `tag:${x.name}`, label: `#${x.name}`, test: (d: ListedDocument) => d.tags.includes(x.name) })),
    ];
    return tests.map((f) => ({ ...f, count: all.filter(f.test).length })).filter((f) => f.count > 0);
  }, [data, t]);
  const active = filters.find((f) => f.id === filter) ?? null;
  // What expires is looked at in the order it expires, with the day it does.
  const due = active?.id === "expiring" ? data?.due : undefined;
  const docs = useMemo(() => {
    if (!active) return all;
    const some = all.filter(active.test);
    return due ? some.sort((a, b) => (due.get(a.id) ?? "").localeCompare(due.get(b.id) ?? "")) : some;
  }, [all, active, due]);
  const known = active?.id === "toSort" ? "toSort" : undefined;

  const items = useMemo(() => docItems(docs, sort, view === "list" && !due ? i18n.month : undefined), [docs, view, sort, due, i18n]);

  // Selecting ----------------------------------------------------------------------------------
  useEffect(() => {
    tabBar.setHidden(selecting);
    if (!selecting) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setSelected(null);
      return true;
    });
    return () => back.remove();
  }, [selecting]);
  useFocusEffect(
    useCallback(
      () => () => {
        tabBar.setHidden(false);
        setSelected(null);
      },
      [],
    ),
  );
  /** Also what starts selecting: a long press. */
  const toggle = useCallback(
    (id: string) =>
      setSelected((s) => {
        const next = new Set(s ?? []);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  const ids = [...(selected ?? [])];
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      toastError(t, e);
    }
    refresh();
  };
  const trash = () =>
    run(async () => {
      if (!deps) return;
      for (const id of ids) await moveToTrash(id, deps);
      setSelected(null);
      void syncReminders();
      toast(t("dl.trashed", { count: ids.length, days: TRASH_RETENTION_DAYS }), {
        label: t("common.undo"),
        onPress: () => void Promise.all(ids.map((id) => restoreFromTrash(id, deps))).then(refresh),
      });
    });
  const share = () => {
    if (ids.length === 1) sheets.open({ kind: "share", id: ids[0] as string });
    else void run(() => shareDocuments(app, ids));
  };
  const tagAll = (tag: string) =>
    run(async () => {
      if (!deps || !tag) return;
      const has = (d: ListedDocument) => d.tags.includes(tag);
      const chosen = all.filter((d) => ids.includes(d.id));
      const off = chosen.every(has);
      for (const d of chosen) await updateDocumentMeta(d.id, { tags: off ? d.tags.filter((x) => x !== tag) : [...new Set([...d.tags, tag])] }, deps);
    });

  const inner = width - pageInset * 2;
  const columns = view === "grid" ? columnsIn(inner, CELL, GAP) : 1;
  const col = Math.floor((inner - GAP * (columns - 1)) / columns);
  const tile = Math.min(150, Math.round(inner * 0.4));

  const header = (
    <View style={{ gap: 18, paddingBottom: 12 }}>
      {filters.length > 0 ? (
        <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: pageInset, paddingVertical: 2 }}>
          <Chip label={t("dl.all")} selected={!active} onPress={() => setFilter("all")} />
          {filters.map((f) => (
            <Chip key={f.id} label={`${f.label} ${f.count}`} selected={active?.id === f.id} onPress={() => setFilter(active?.id === f.id ? "all" : f.id)} />
          ))}
        </ScrollView>
      ) : null}
      {!active && !selecting && data && data.folders.length > 0 ? (
        <View>
          <View style={{ paddingHorizontal: pageInset }}>
            <SectionTitle title={t("m.docs.folders")} link={t("dl.manage")} onLink={() => router.push("/folders" as never)} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingHorizontal: pageInset, paddingTop: 2, paddingBottom: 4 }}>
            {data.folders.map((f) => (
              <FolderTile key={f.folder.id} {...f} width={tile} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      {docs.length > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: pageInset, minHeight: 36, marginBottom: -4 }}>
          <Txt v="headline" header lines={1} style={{ flex: 1, fontSize: 18 }}>
            {active ? active.label : t("dl.everything")}
          </Txt>
          {due ? null : (
            <Press
              accessibilityRole="button"
              accessibilityLabel={`${t("m.docs.sortBy")}: ${t(sortLabelKey(sort))}`}
              onPress={() => setSheet("sort")}
              feedback="highlight"
              hitSlop={4}
              style={{ flexDirection: "row", alignItems: "center", gap: 3, minHeight: 36, paddingHorizontal: 10, borderRadius: radius.full, overflow: "hidden" }}
            >
              <Txt v="subhead" color={c.textSecondary}>
                {t(sortLabelKey(sort))}
              </Txt>
              <Icon name="chevronDown" size={18} color={c.textSecondary} />
            </Press>
          )}
          <IconButton
            icon={view === "grid" ? "list" : "grid"}
            label={t(view === "grid" ? "m.docs.view.list" : "m.docs.view.grid")}
            color={c.textSecondary}
            onPress={() => update((s) => ({ ...s, documentsView: s.documentsView === "grid" ? "list" : "grid" }))}
          />
        </View>
      ) : null}
    </View>
  );

  const everything = docs.length > 0 && ids.length === docs.length;
  return (
    <View style={{ flex: 1 }}>
      <TabList<DocItem>
        title={selecting ? t("dl.selected", { count: ids.length }) : t("nav.documents")}
        actions={
          selecting ? (
            <>
              <Button kind="text" size="sm" title={everything ? t("dl.none") : t("dl.selectAll")} onPress={() => setSelected(new Set(everything ? [] : docs.map((d) => d.id)))} style={{ paddingHorizontal: 8 }} />
              <IconButton icon="close" label={t("common.cancel")} onPress={() => setSelected(null)} />
            </>
          ) : (
            <>
              <IconButton icon="search" label={t("common.search")} onPress={() => router.push("/search")} />
              {all.length > 0 ? <IconButton icon="selectAll" label={t("dl.select")} onPress={() => setSelected(new Set())} /> : null}
              <IconButton icon="plus" label={t("dl.add")} onPress={() => setSheet("add")} />
            </>
          )
        }
        header={header}
        data={items}
        columns={columns}
        gap={GAP}
        extraData={selected}
        keyExtractor={(x) => x.key}
        bottom={selecting ? 24 : scanButtonRise + 44}
        empty={
          data ? (
            <View style={{ paddingHorizontal: pageInset }}>
              <EmptyState icon="scan" title={t("m.home.empty.title")} body={t("m.home.empty.body")}>
                <Button kind="hero" title={t("common.scan")} icon="scan" onPress={() => openCamera(useProfile.cameraDefaultMode)} />
              </EmptyState>
            </View>
          ) : null
        }
        renderItem={({ item, index }) => {
          if (item.kind === "month") return <MonthLabel label={item.label} first={index === 0} />;
          const on = selected?.has(item.doc.id) ?? false;
          const day = due?.get(item.doc.id);
          const when = day ? `${i18n.day(day)} · ${i18n.relativeDays(day)}` : undefined;
          return view === "grid" ? (
            <GridCell doc={item.doc} sort={sort} when={when} known={known} width={col} selecting={selecting} on={on} onToggle={toggle} />
          ) : (
            <DocCell doc={item.doc} sort={sort} when={when} known={known} first={item.first} last={item.last} selecting={selecting} on={on} onToggle={toggle} />
          );
        }}
      />

      {selecting ? (
        <ActionBar
          actions={[
            { icon: "share", label: t("common.share"), disabled: ids.length === 0, onPress: share },
            { icon: "merge", label: t("tool2.merge"), disabled: ids.length < 2, onPress: () => router.push({ pathname: "/tools/merge", params: { ids: ids.join(",") } } as never) },
            // Two papers can be laid beside each other; for any other number there is nothing to offer.
            ...(ids.length === 2 ? [{ icon: "compare" as const, label: t("df.two"), onPress: () => router.push({ pathname: "/doc/[id]/compare", params: { id: ids[0], with: ids[1] } } as never) }] : []),
            { icon: "move", label: t("dl.move"), disabled: ids.length === 0, onPress: () => router.push({ pathname: "/move", params: { ids: ids.join(",") } } as never) },
            { icon: "tag", label: t("ds.tag"), disabled: ids.length === 0, onPress: () => (setName(""), setSheet("tag")) },
            { icon: "trash", label: t("common.delete"), danger: true, disabled: ids.length === 0, onPress: () => void trash() },
          ]}
        />
      ) : null}

      <Sheet visible={sheet === "sort"} onClose={() => setSheet(null)} title={t("m.docs.sortBy")} closeLabel={t("common.close")}>
        <OptionList
          options={SORTS.map((s) => ({ value: s, label: t(sortLabelKey(s)) }))}
          value={sort}
          onChange={(s) => {
            setSort(s);
            setSheet(null);
          }}
        />
      </Sheet>

      <AddSheet visible={sheet === "add"} onClose={() => setSheet(null)} />

      <Sheet visible={sheet === "tag"} onClose={() => setSheet(null)} title={t("ds.tags")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={() => setSheet(null)} />}>
        <TextField
          value={name}
          onChangeText={setName}
          placeholder={t("ds.tags.new")}
          accessibilityLabel={t("ds.tags.new")}
          returnKeyType="done"
          onSubmitEditing={() => {
            const tag = name.trim().replace(/^#/, "");
            setName("");
            void tagAll(tag);
          }}
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {(data?.tags ?? []).map((x) => (
            <Chip key={x.name} label={x.name} selected={ids.length > 0 && all.filter((d) => ids.includes(d.id)).every((d) => d.tags.includes(x.name))} onPress={() => void tagAll(x.name)} />
          ))}
        </View>
      </Sheet>
    </View>
  );
}

/** Takes plain values, like `DocCell`: only the documents that changed are drawn again. */
const GridCell = memo(function GridCell({ doc, sort, when, known, width, selecting, on, onToggle }: { doc: ListedDocument; sort: SortKey; when?: string; known?: "toSort"; width: number; selecting: boolean; on: boolean; onToggle: (id: string) => void }) {
  const toggle = () => onToggle(doc.id);
  return (
    <View style={{ paddingBottom: 20 }}>
      <DocGridCard doc={doc} sort={sort} when={when} known={known} width={width} selecting={selecting} selected={on} onLongPress={toggle} onPress={selecting ? toggle : undefined} />
    </View>
  );
});
