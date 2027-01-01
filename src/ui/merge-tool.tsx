/** Several documents become one: the new document on top, its parts below in the order they will have. */
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { ListedDocument } from "../lib/library/types.ts";
import { docs } from "../native/docs.ts";
import { useApp } from "../state/app.tsx";
import { usePref } from "../state/prefs.ts";
import { Panel } from "./art.tsx";
import { useColumn } from "./column.tsx";
import { docDate, useThumbUri } from "./doc-row.tsx";
import { DocsSheet } from "./docs-sheet.tsx";
import { TextSheet } from "./edit-sheets.tsx";
import { toastError } from "./errors.ts";
import { Surface } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { Button, IconButton, Toggle, Txt } from "./kit.tsx";
import { goBack } from "./nav-bar.tsx";
import { PaperFan, PaperThumb } from "./paper.tsx";
import { useJob } from "./pictures/use-render.ts";
import { Press } from "./press.tsx";
import { BusyOverlay } from "./progress.tsx";
import { SortGrid } from "./sort-grid.tsx";
import { pageInset, radius, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";
import { ToolScreen } from "./tool.tsx";

const ROW = 80;

export function MergeTool({ ids }: { ids: readonly string[] }) {
  const app = useApp();
  const { t, library } = app;
  const { c } = useTheme();
  const { width, side } = useColumn();
  const thumb = useThumbUri();
  const job = useJob();
  const [items, setItems] = useState<ListedDocument[] | null>(null);
  const [ownTitle, setOwnTitle] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [bin, setBin] = usePref<boolean>("merge.bin", false);
  const asked = useRef(false);

  useEffect(() => {
    if (!library || items) return;
    void Promise.all(ids.map((id) => library.repo.getDocument(id))).then((all) => {
      const known = all.filter((d) => d !== null);
      setItems(known);
      // Nothing to merge yet: the first thing people do is choose.
      if (known.length < 2) setTimeout(() => setAdding(true), 60);
    });
  }, [library]);

  const list = items ?? [];
  const pages = list.reduce((n, d) => n + d.pages, 0);
  const first = list[0];
  const title = ownTitle ?? (first ? (list.length > 1 ? t("cv.merge.name", { name: first.title, count: list.length - 1 }) : first.title) : "");
  const ready = list.length > 1;

  const merge = () =>
    job
      .run("merge", async () => {
        if (!first || !library) return;
        const folder = await library.repo.getFolder(first.folderId);
        if (!folder) throw new Error("no folder");
        const doc = await docs.merge(list.map((d) => d.id), { title, folder, keepOriginals: !bin });
        app.refresh();
        toast(t("cv.merge.done", { count: list.length }), { tone: "success" });
        router.replace({ pathname: "/document/[id]", params: { id: doc.id } });
      })
      .catch((e: unknown) => toastError(t, e, title));

  const header = (
    <View style={{ paddingTop: 8, paddingBottom: 18, paddingHorizontal: pageInset, gap: 16 }}>
      <Panel>
        <View style={{ alignItems: "center", paddingTop: 20, paddingBottom: 14, paddingHorizontal: 16, gap: 10 }}>
          <PaperFan uris={list.slice(0, 3).map((d) => thumb(d))} seeds={list.length > 0 ? list.slice(0, 3).map((d) => d.id) : ["a", "b"]} width={70} height={96} />
          <Press accessibilityRole="button" accessibilityLabel={`${title}, ${t("cv.merge.rename")}`} disabled={!first} onPress={() => setRenaming(true)} ripple={false} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, maxWidth: "100%" }}>
            <Txt v="headline" lines={2} center style={{ flexShrink: 1 }}>
              {title}
            </Txt>
            {first ? <Icon name="edit" size={17} color={c.textTertiary} /> : null}
          </Press>
          <Txt v="footnote" color={c.textSecondary} tabular style={{ marginTop: -14 }}>
            {ready ? t("common.pages", { count: pages }) : t("cv.merge.more")}
          </Txt>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingLeft: 16, paddingRight: 12, borderTopWidth: 1, borderTopColor: c.border }}>
          <Txt v="callout" style={{ flex: 1 }} lines={2}>
            {t("cv.merge.bin")}
          </Txt>
          <Toggle label={t("cv.merge.bin")} value={bin} onChange={setBin} />
        </View>
      </Panel>
      {ready ? (
        <Txt v="footnote" color={c.textTertiary} center>
          {t("cv.merge.drag")}
        </Txt>
      ) : null}
    </View>
  );

  return (
    <>
      <ToolScreen
        title={t("tool2.merge")}
        scroll={false}
        bar={
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="secondary" icon="plus" title={t("cv.merge.add")} onPress={() => setAdding(true)} />
            <Button kind="hero" icon="merge" title={t("cv.merge.go")} disabled={!ready} onPress={() => void merge()} style={{ flex: 1 }} />
          </View>
        }
      >
        <SortGrid<ListedDocument>
          data={list}
          keyOf={(d) => d.id}
          columns={1}
          width={width + side * 2}
          cellHeight={ROW}
          gap={10}
          inset={pageInset + side}
          header={header}
          sortable={ready}
          onOrder={(keys) => setItems((all) => keys.flatMap((k) => all?.find((d) => d.id === k) ?? []))}
          render={(d, i) => <Part doc={d} place={i + 1} uri={thumb(d)} onRemove={() => setItems((all) => (all ?? []).filter((x) => x.id !== d.id))} />}
        />
      </ToolScreen>
      <DocsSheet
        visible={adding}
        title={t("cv.merge.add.title")}
        exclude={list.map((d) => d.id)}
        onAdd={(more) => {
          asked.current = true;
          setItems((all) => [...(all ?? []), ...more]);
        }}
        onClose={() => {
          setAdding(false);
          // Went back without choosing anything: there is nothing to look at here.
          if (!asked.current && list.length === 0) goBack();
        }}
      />
      <TextSheet visible={renaming} title={t("cv.merge.title")} initial={title} onSave={setOwnTitle} onClose={() => setRenaming(false)} />
      <BusyOverlay visible={job.running !== null} art="merge" title={t("cv.merge.making")} />
    </>
  );
}

function Part({ doc, place, uri, onRemove }: { doc: ListedDocument; place: number; uri: string | null; onRemove: () => void }) {
  const { t, i18n } = useApp();
  const { c, shadow } = useTheme();
  return (
    <Surface style={{ height: ROW, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14, paddingRight: 4, borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.xs }}>
      <Txt v="footnote" tabular color={c.textTertiary} style={{ width: 18, textAlign: "center", fontWeight: "600" }}>
        {place}
      </Txt>
      <View style={{ width: 46, alignItems: "center" }}>
        <PaperThumb uri={uri} width={44} maxHeight={58} seed={doc.id} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="callout" weight="600" lines={1}>
          {doc.title}
        </Txt>
        <Txt v="label" color={c.textTertiary} lines={1} tabular style={{ fontWeight: "400", letterSpacing: 0 }}>
          {`${t("common.pages", { count: doc.pages })}  ·  ${i18n.date(docDate(doc), "short")}`}
        </Txt>
      </View>
      <IconButton icon="close" size={40} color={c.textTertiary} label={t("cv.merge.remove", { name: doc.title })} onPress={onRemove} />
      <View style={{ width: 34, alignItems: "center" }}>
        <Icon name="drag" size={22} color={c.textTertiary} />
      </View>
    </Surface>
  );
}
