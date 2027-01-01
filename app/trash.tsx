/** Recycle bin: kept for 30 days, back with one tap, or gone for good. */
import { TRASH_RETENTION_DAYS } from "@freedomscan/schema";
import { useState } from "react";
import { FlatList } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { daysLeftInTrash, deleteFromTrash, restoreFromTrash } from "../src/lib/library/documents.ts";
import type { ListedDocument } from "../src/lib/library/types.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { ask } from "../src/ui/ask.tsx";
import { useColumn } from "../src/ui/column.tsx";
import { ListCell } from "../src/ui/doc-list.tsx";
import { DocLine } from "../src/ui/doc-row.tsx";
import { toastError } from "../src/ui/errors.ts";
import { Canvas } from "../src/ui/ground.tsx";
import { Button, EmptyState, IconButton, Txt } from "../src/ui/kit.tsx";
import { NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { pageInset, useTheme } from "../src/ui/theme.ts";
import { toast } from "../src/ui/toast.tsx";

export default function Trash() {
  const { t, i18n, library, deps, refresh } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const { under, onScroll } = useUnder();
  // What went in last is looked for first.
  const docs = useLibraryQuery(
    async () => (library ? (await library.repo.listDocuments({ trashed: true })).sort((a, b) => (b.trashedAt ?? "").localeCompare(a.trashedAt ?? "")) : null),
    [library],
    null as ListedDocument[] | null,
  );
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    if (!deps || busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const restore = (d: ListedDocument) =>
    run(async () => {
      if (deps) await restoreFromTrash(d.id, deps);
      toast(t("tr.restored", { folder: d.folderPath.split("/").pop() ?? "" }), { tone: "success" });
    });
  const sure = (title: string, body: string, go: () => void) =>
    ask(title, body, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: go },
    ]);
  const list = docs ?? [];
  const size = list.reduce((n, d) => n + d.sizeBytes, 0);

  return (
    <Canvas>
      <NavBar
        title={t("nav.trash")}
        line={under}
        subtitle={list.length > 0 ? `${t("dl.count", { count: list.length })} · ${i18n.bytes(size)}` : undefined}
        actions={
          list.length > 0 ? (
            <Button
              kind="text"
              size="sm"
              title={t("tr.empty")}
              disabled={busy}
              onPress={() =>
                sure(t("tr.empty"), t("tr.empty.ask", { count: list.length }), () =>
                  void run(async () => {
                    for (const d of list) if (deps) await deleteFromTrash(d.id, deps);
                  }),
                )
              }
              style={{ paddingHorizontal: 12 }}
            />
          ) : null
        }
      />
      <FlatList
        data={list}
        onScroll={onScroll}
        scrollEventThrottle={32}
        keyExtractor={(d) => d.id}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 32, paddingHorizontal: side }}
        ListHeaderComponent={
          list.length > 0 ? (
            <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: pageInset + 4, paddingBottom: 12 }}>
              {t("tr.note", { days: TRASH_RETENTION_DAYS })}
            </Txt>
          ) : undefined
        }
        ListEmptyComponent={docs ? <EmptyState icon="trash" title={t("m.trash.emptyTitle")} body={t("m.trash.emptyBody", { days: TRASH_RETENTION_DAYS })} /> : undefined}
        renderItem={({ item: d, index }) => {
          const days = d.trashedAt ? daysLeftInTrash(d.trashedAt, new Date()) : TRASH_RETENTION_DAYS;
          return (
            <ListCell first={index === 0} last={index === list.length - 1}>
              <DocLine
                doc={d}
                sort="document_date"
                when={t("m.trash.daysLeft", { count: days })}
                urgent={days <= 3}
                still
                trailing={
                  <>
                    <IconButton icon="restore" label={`${t("common.restore")}, ${d.title}`} color={c.primaryText} disabled={busy} onPress={() => void restore(d)} />
                    <IconButton
                      icon="trash"
                      label={`${t("m.trash.deleteForever")}, ${d.title}`}
                      color={c.textSecondary}
                      disabled={busy}
                      onPress={() => sure(t("m.trash.deleteForever"), t("m.trash.deleteForever.confirm", { title: d.title }), () => void run(async () => void (deps && (await deleteFromTrash(d.id, deps)))))}
                    />
                  </>
                }
              />
            </ListCell>
          );
        }}
      />
    </Canvas>
  );
}
