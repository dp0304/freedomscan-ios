/**
 * All pages of a document as a grid: hold and drag to sort, tap to select, then turn, move, copy,
 * save or delete them. With `pick=split` a tap says where a new document starts.
 */
import type { HueName } from "@freedomscan/ui/tokens";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { memo, useState } from "react";
import { View } from "react-native";
import { moveToTrash } from "../../../src/lib/library/documents.ts";
import { DocsError, useDocs, type PageState } from "../../../src/native/docs.ts";
import { saveToPhotos } from "../../../src/native/platform.ts";
import { useApp } from "../../../src/state/app.tsx";
import { captureModeOf, useDocument, usePageUri } from "../../../src/state/docs.ts";
import { AddPagesSheet } from "../../../src/ui/add-pages.tsx";
import { useHue } from "../../../src/ui/art.tsx";
import { ask } from "../../../src/ui/ask.tsx";
import { leaveDocument } from "../../../src/ui/capture/leave.ts";
import { ColumnLimit, columnsIn, PAGE_COLUMN, useColumn } from "../../../src/ui/column.tsx";
import { SelectDot } from "../../../src/ui/doc-row.tsx";
import { Dock } from "../../../src/ui/dock.tsx";
import { toastError, Told } from "../../../src/ui/errors.ts";
import { Canvas } from "../../../src/ui/ground.tsx";
import { BottomBar, Button, Chip, ChipRow, MenuList, Sheet, TextLink, Txt } from "../../../src/ui/kit.tsx";
import { goBack, NavBar, useUnder } from "../../../src/ui/nav-bar.tsx";
import { fitBox } from "../../../src/ui/zoom.tsx";
import { PaperThumb } from "../../../src/ui/paper.tsx";
import { Press } from "../../../src/ui/press.tsx";
import { SortGrid } from "../../../src/ui/sort-grid.tsx";
import { onHue, pageInset, radius, useTheme } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";

const GAP = 12;
/** Colours of the documents a file is split into, in turn. */
const GROUP_HUES: readonly HueName[] = ["cobalt", "emerald", "amber", "violet", "coral", "teal", "pink", "sky"];

export default function Pages() {
  return (
    <ColumnLimit max={PAGE_COLUMN}>
      <PageGrid />
    </ColumnLimit>
  );
}

function PageGrid() {
  const { id, pick } = useLocalSearchParams<{ id: string; pick?: string }>();
  const navigation = useNavigation();
  const { t, deps, refresh } = useApp();
  const { c } = useTheme();
  const { width, side } = useColumn();
  const docs = useDocs();
  const open = useDocument(id);
  const splitting = pick === "split";
  const pages = open?.state.pages ?? [];
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  /** Pages a new document starts at (the first page always does). */
  const [starts, setStarts] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<null | "add" | "more">(null);
  const [busy, setBusy] = useState(false);
  const { under, onScroll } = useUnder();

  if (!open) return <Canvas />;
  const { doc } = open;
  const inner = width - pageInset * 2;
  const columns = splitting ? columnsIn(inner, 112, GAP, 3) : columnsIn(inner, 168, GAP);
  const cellW = (inner - GAP * (columns - 1)) / columns;
  const cellH = Math.round(cellW * (splitting ? 1.36 : 1.3));
  const selected = pages.filter((p) => chosen.has(p.key)).map((p) => p.key);
  const n = selected.length;

  const run = async (fn: () => Promise<string | null>, opts: { undo?: boolean } = {}) => {
    if (busy) return;
    setBusy(true);
    try {
      const text = await fn();
      refresh();
      if (text) toast(text, opts.undo ? { label: t("common.undo"), onPress: () => void docs.undoLast(id).then(refresh, (e: unknown) => toastError(t, e)) } : { tone: "success" });
    } catch (e) {
      if (e instanceof DocsError && e.code === "last_page") deleteAll();
      else toastError(t, e);
    } finally {
      setBusy(false);
    }
  };
  const deleteAll = () =>
    ask(t("pm.last"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("pm.deleteDoc"),
        style: "destructive",
        onPress: () =>
          void (async () => {
            if (!deps) return;
            await moveToTrash(id, deps);
            refresh();
            leaveDocument(navigation, id);
          })(),
      },
    ]);
  const toggle = (key: string) =>
    setChosen((x) => {
      const next = new Set(x);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const remove = () =>
    n === pages.length
      ? deleteAll()
      : void run(
          async () => {
            await docs.removePages(id, selected);
            setChosen(new Set());
            return t("pm.deleted", { count: n });
          },
          { undo: true },
        );
  const moreItems = [
    {
      icon: "download" as const,
      label: t("tool2.to_album"),
      onPress: () => {
        setSheet(null);
        void run(async () => {
          const uris: string[] = [];
          for (const k of selected) uris.push((await docs.ensurePageImage(id, k)).uri);
          if (!(await saveToPhotos(uris, t("app.name"), doc.title))) throw new Told(t("m.review.photosFailed"));
          return t("pm.saved", { count: n });
        });
      },
    },
    {
      icon: "addPage" as const,
      label: t("pm.extract"),
      onPress: () => {
        setSheet(null);
        void run(async () => {
          await docs.split(id, [selected], { titles: [doc.title] });
          setChosen(new Set());
          return t("pm.extracted", { count: n });
        });
      },
    },
    {
      icon: "duplicate" as const,
      label: t("pm.duplicate"),
      onPress: () => {
        setSheet(null);
        void run(
          async () => {
            const last = pages.findIndex((p) => p.key === selected[n - 1]);
            await docs.copyPages(id, selected, { docId: id, at: last + 1 });
            setChosen(new Set());
            return t("dp.added", { count: n });
          },
          { undo: true },
        );
      },
    },
    {
      icon: "collage" as const,
      label: t("pm.collage"),
      onPress: () => {
        setSheet(null);
        router.push(`/doc/${id}/collage?keys=${selected.join(",")}` as never);
      },
    },
  ];

  // Splitting -----------------------------------------------------------------------------------
  const groupOf: number[] = [];
  for (const [i, p] of pages.entries()) groupOf.push(i === 0 ? 0 : (groupOf[i - 1] as number) + (starts.has(p.key) ? 1 : 0));
  const groups: string[][] = [];
  for (const [i, p] of pages.entries()) (groups[groupOf[i] as number] ??= []).push(p.key);
  const every = (k: number) => setStarts(new Set(pages.filter((_, i) => i > 0 && i % k === 0).map((p) => p.key)));
  const split = () =>
    void run(async () => {
      await docs.split(id, groups, { titles: groups.map((_, i) => `${doc.title} ${i + 1}`) });
      goBack();
      return t("pm.split.done", { count: groups.length });
    });

  const all = n === pages.length;
  return (
    <Canvas>
      <NavBar
        line={under}
        icon={n > 0 ? "close" : "back"}
        onBack={n > 0 ? () => setChosen(new Set()) : goBack}
        title={splitting ? t("pm.split.title") : n > 0 ? t("pm.selected", { count: n }) : t("pm.title")}
        subtitle={splitting || n > 0 ? doc.title : t("pm.count", { count: pages.length })}
        actions={splitting ? null : <View style={{ paddingHorizontal: 10 }}><TextLink label={t(all ? "dl.none" : "dl.selectAll")} onPress={() => setChosen(all ? new Set() : new Set(pages.map((p) => p.key)))} /></View>}
      />
      <SortGrid
        data={pages}
        keyOf={(p) => p.key}
        columns={columns}
        width={width + side * 2}
        cellHeight={cellH}
        gap={GAP}
        inset={pageInset + side}
        onScroll={onScroll}
        sortable={!splitting && n === 0 && !busy}
        onOrder={(keys) => void run(async () => (await docs.orderPages(id, keys), t("pm.reordered")), { undo: true })}
        header={
          splitting ? (
            <View style={{ paddingHorizontal: pageInset + side, paddingTop: 4, paddingBottom: 16, gap: 12 }}>
              <Txt v="secondary" color={c.textSecondary}>
                {t("pm.split.body")}
              </Txt>
              {pages.length > 2 ? (
                <ChipRow>
                  {[1, 2, 4].filter((k) => k < pages.length).map((k) => (
                    <Chip key={k} label={t("pm.split.every", { count: k })} onPress={() => every(k)} />
                  ))}
                </ChipRow>
              ) : null}
            </View>
          ) : (
            <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: pageInset + side + 2, paddingTop: 2, paddingBottom: 12 }}>
              {pages.length > 1 ? t("pm.hint") : t("pm.none")}
            </Txt>
          )
        }
        render={(p, i) =>
          splitting ? (
            <SplitCell
              docId={id}
              page={p}
              index={i}
              width={cellW}
              height={cellH}
              group={groupOf[i] as number}
              starts={i === 0 || starts.has(p.key)}
              onPress={() =>
                i > 0 &&
                setStarts((x) => {
                  const next = new Set(x);
                  if (!next.delete(p.key)) next.add(p.key);
                  return next;
                })
              }
            />
          ) : (
            <PageCell docId={id} page={p} index={i} total={pages.length} width={cellW} height={cellH} selected={chosen.has(p.key)} onPress={() => toggle(p.key)} />
          )
        }
      />
      {splitting ? (
        <BottomBar>
          <Button title={t("pm.split.go", { count: groups.length })} disabled={groups.length < 2} loading={busy} onPress={split} />
        </BottomBar>
      ) : n > 0 ? (
        <Dock
          actions={[
            { icon: "share", label: t("common.share"), onPress: () => router.push(`/doc/${id}/images?as=pages&keys=${selected.join(",")}` as never) },
            { icon: "rotate", label: t("pm.rotate"), onPress: () => void run(async () => (await docs.rotatePages(id, selected, 90), null)) },
            { icon: "move", label: t("pm.moveCopy"), onPress: () => router.push({ pathname: "/move", params: { doc: id, keys: selected.join(",") } } as never) },
            { icon: "trash", label: t("common.delete"), danger: true, onPress: remove },
            { icon: "more", label: t("common.more"), onPress: () => setSheet("more") },
          ]}
        />
      ) : (
        <BottomBar>
          <Button kind="tonal" icon="addPage" title={t("dp.add")} onPress={() => setSheet("add")} />
        </BottomBar>
      )}
      <Sheet visible={sheet === "more"} onClose={() => setSheet(null)} title={t("pm.selected", { count: n })} closeLabel={t("common.close")}>
        <MenuList items={moreItems} />
      </Sheet>
      <AddPagesSheet visible={sheet === "add"} onClose={() => setSheet(null)} docId={id} mode={captureModeOf(doc)} count={pages.length} current={null} />
    </Canvas>
  );
}

const PageCell = memo(function PageCell({ docId, page, index, total, width, height, selected, onPress }: { docId: string; page: PageState; index: number; total: number; width: number; height: number; selected: boolean; onPress: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const uri = usePageUri(docId, page, "thumb");
  const box = fitBox(page.width / page.height, width - 28, height - 58);
  return (
    <Press ground="surface"
      accessibilityRole="checkbox"
      accessibilityLabel={t("common.pageOf", { page: index + 1, total })}
      accessibilityState={{ checked: selected }}
      accessibilityHint={total > 1 ? t("pm.hint") : undefined}
      onPress={onPress}
      ripple={false}
      style={{ width, height, borderRadius: radius.card, backgroundColor: selected ? c.primarySubtle : c.surface, boxShadow: selected ? `0 0 0 2px ${c.primary}` : shadow.sm }}
    >
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 12 }}>
        <PaperThumb uri={uri} width={box.w} maxHeight={box.h} aspect={page.width / page.height} seed={page.key} />
      </View>
      <View style={{ height: 38, flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
        <Txt v="footnote" weight="600" tabular color={selected ? c.primaryText : c.textSecondary}>
          {String(index + 1)}
        </Txt>
      </View>
      <View style={{ position: "absolute", right: 9, bottom: 7 }}>
        <SelectDot on={selected} />
      </View>
    </Press>
  );
});

const SplitCell = memo(function SplitCell({ docId, page, index, width, height, group, starts, onPress }: { docId: string; page: PageState; index: number; width: number; height: number; group: number; starts: boolean; onPress: () => void }) {
  const { t } = useApp();
  const tone = useHue(GROUP_HUES[group % GROUP_HUES.length] as HueName);
  const uri = usePageUri(docId, page, "thumb");
  const box = fitBox(page.width / page.height, width - 22, height - 48);
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={`${t("aix.page", { page: index + 1 })}, ${t("pm.split.doc", { number: group + 1 })}`}
      accessibilityState={{ selected: starts }}
      onPress={onPress}
      ripple={false}
      style={{ width, height, borderRadius: radius.lg, backgroundColor: tone.tint, boxShadow: starts ? `0 0 0 2px ${tone.main}` : undefined }}
    >
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 26 }}>
        <PaperThumb uri={uri} width={box.w} maxHeight={box.h} aspect={page.width / page.height} seed={page.key} />
      </View>
      <Txt v="caption" center tabular color={tone.text} style={{ height: 20 }}>
        {String(index + 1)}
      </Txt>
      {starts ? (
        <View style={{ position: "absolute", left: 6, top: 6, borderRadius: radius.full, backgroundColor: tone.deep, paddingHorizontal: 8, height: 20, justifyContent: "center" }}>
          <Txt v="caption" color={onHue} lines={1} style={{ letterSpacing: 0 }}>
            {t("pm.split.doc", { number: group + 1 })}
          </Txt>
        </View>
      ) : null}
    </Press>
  );
});
