/**
 * A document: its pages one below the other as white paper, what was read on them at the top, and
 * everything you can do with it at the bottom. Tap a page to look at it closely.
 */
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, useWindowDimensions, View } from "react-native";
import { docLineText } from "../../src/lib/doc-line.ts";
import { renameDocument } from "../../src/lib/library/documents.ts";
import { safeFileName } from "../../src/lib/pipeline/document.ts";
import { suggestTools } from "../../src/lib/suggest.ts";
import { useDocs, type PageState } from "../../src/native/docs.ts";
import { organizer } from "../../src/native/organize.ts";
import { prepareStage } from "../../src/native/stage.tsx";
import { useApp } from "../../src/state/app.tsx";
import { captureModeOf, useDocStatus, useDocument, usePageUri } from "../../src/state/docs.ts";
import { AddPagesSheet } from "../../src/ui/add-pages.tsx";
import { Dock, SuggestionRow } from "../../src/ui/dock.tsx";
import { cameIn, ownDay } from "../../src/ui/doc-row.tsx";
import { DocSummary } from "../../src/ui/doc-summary.tsx";
import { TextSheet } from "../../src/ui/edit-sheets.tsx";
import { LeftEditNotice } from "../../src/ui/editor/left.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Banner, EmptyState, IconButton, Txt } from "../../src/ui/kit.tsx";
import { NavBar } from "../../src/ui/nav-bar.tsx";
import { openToolOn } from "../../src/ui/navigate.ts";
import { PaperLines } from "../../src/ui/paper.tsx";
import { Press } from "../../src/ui/press.tsx";
import { OwnScript } from "../../src/ui/read/script-offer.tsx";
import { sheets } from "../../src/ui/sheet-store.ts";
import { camera, onCamera, pageInset, radius, useTheme } from "../../src/ui/theme.ts";

const GAP = 14;

export default function DocumentPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n, deps, refresh } = useApp();
  const { c } = useTheme();
  const { width, height } = useWindowDimensions();
  const docs = useDocs();
  const open = useDocument(id);
  const status = useDocStatus(id);
  const [current, setCurrent] = useState(0);
  const [headerH, setHeaderH] = useState(0);
  const [sheet, setSheet] = useState<null | "add" | "rename">(null);

  const pages = open?.state.pages ?? [];
  const paperW = Math.min(width - pageInset * 2, 720);
  const heights = useMemo(() => pages.map((p) => Math.round(paperW / (p.width / p.height || Math.SQRT1_2))), [pages, paperW]);
  const suggested = useMemo(() => (open ? suggestTools(open.doc) : []), [open?.doc]);
  const view = useCallback((key: string) => router.push(`/doc/${id}/view?page=${key}` as never), [id]);

  // The editor is one tap away: its page is laid out ready.
  useEffect(prepareStage, []);

  if (open === undefined) return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  if (open === null)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title="" />
        <EmptyState icon="doc" title={t("dp.empty")} />
      </View>
    );

  const { doc } = open;
  const inView = Math.min(current, pages.length - 1);
  const onScroll = (y: number, viewH: number) => {
    // The page in the middle of the screen is the one the buttons work on.
    const middle = y + viewH / 2 - headerH;
    let top = 0;
    let i = 0;
    while (i < heights.length - 1 && top + (heights[i] as number) + GAP < middle) {
      top += (heights[i] as number) + GAP;
      i++;
    }
    if (i !== current) setCurrent(i);
  };
  const reading = status.reading > 0;
  // The day stands under the name, so a name that begins with it gives its room to the words after it.
  const line = docLineText(doc, "document_date");
  const meta = reading
    ? t("dp.reading", { count: status.reading })
    : [doc.documentDate ? ownDay(i18n, doc.documentDate) : cameIn(i18n, doc.capturedAt), t("common.pages", { count: pages.length }), doc.sizeBytes ? i18n.bytes(doc.sizeBytes) : null].filter(Boolean).join(" · ");
  const details = () => router.push(`/doc/${id}/info` as never);
  const rename = async (title: string) => {
    if (!deps) return;
    try {
      organizer.decided(id, { title: true });
      await renameDocument(id, title, safeFileName(title), deps);
      refresh();
    } catch (e) {
      toastError(t, e);
    }
  };
  const key = pages[inView]?.key ?? "";

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar
        title={line.lead ? doc.title : line.name}
        subtitle={meta}
        busy={reading}
        onTitle={() => setSheet("rename")}
        titleHint={t("dp.rename")}
        actions={
          <>
            <IconButton icon="grid" label={t("dp.manage")} onPress={() => router.push(`/doc/${id}/pages` as never)} size={42} />
            <IconButton icon="info" label={t("dp.details")} onPress={details} size={42} />
          </>
        }
      />
      <View style={{ flex: 1 }}>
        <FlatList
          keyboardShouldPersistTaps="handled"
          data={pages}
          keyExtractor={(p) => p.key}
          initialNumToRender={2}
          windowSize={5}
          maxToRenderPerBatch={3}
          scrollEventThrottle={32}
          onScroll={(e) => onScroll(e.nativeEvent.contentOffset.y, e.nativeEvent.layoutMeasurement.height)}
          contentContainerStyle={{ paddingBottom: 28, alignItems: "center", minHeight: height * 0.4 }}
          ListHeaderComponent={
            <View onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)} style={{ width: paperW, paddingTop: 6, paddingBottom: GAP, gap: 12 }}>
              {status.pdf === "failed" ? <Banner kind="warning" text={t("dp.pdfFailed")} action={{ label: t("dp.retry"), onPress: () => void docs.ensurePdf(id).then(refresh, (e: unknown) => toastError(t, e)) }} /> : null}
              <LeftEditNotice docId={id} state={open.state} />
              <DocSummary doc={doc} onDetails={details} />
              <OwnScript read={pages.some((p) => p.ocr !== null)} />
            </View>
          }
          ItemSeparatorComponent={Gap}
          renderItem={({ item, index }) => <PageCard docId={id} page={item} width={paperW} height={heights[index] as number} label={t("common.pageOf", { page: index + 1, total: pages.length })} onOpen={view} />}
        />
        {pages.length > 1 ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 12, alignItems: "center" }}>
            <View style={{ borderRadius: radius.full, backgroundColor: camera.hintPillBg, paddingHorizontal: 12, height: 28, justifyContent: "center" }}>
              <Txt v="label" color={onCamera} tabular>
                {`${inView + 1} / ${pages.length}`}
              </Txt>
            </View>
          </View>
        ) : null}
      </View>
      <Dock
        actions={[
          { icon: "addPage", label: t("dp.add"), onPress: () => setSheet("add") },
          { icon: "edit", label: t("dp.edit"), onPress: () => router.push(`/doc/${id}/edit?page=${key}` as never) },
          { icon: "share", label: t("common.share"), hero: true, onPress: () => sheets.open({ kind: "share", id }) },
          { icon: "text", label: t("dp.text"), onPress: () => router.push(`/doc/${id}/text?page=${key}` as never) },
          { icon: "more", label: t("common.more"), onPress: () => sheets.open({ kind: "doc", id }) },
        ]}
      >
        <SuggestionRow
          tools={suggested}
          onTool={(tool) => openToolOn(tool, id)}
          first={doc.type === "business_card" ? { icon: "personAdd", hue: "violet", label: t("rd.ct.add"), onPress: () => router.push(`/doc/${id}/text?page=${key}&contact=1` as never) } : undefined}
        />
      </Dock>
      <AddPagesSheet visible={sheet === "add"} onClose={() => setSheet(null)} docId={id} mode={captureModeOf(doc)} count={pages.length} current={pages.length > 1 ? inView : null} />
      <TextSheet visible={sheet === "rename"} title={t("dp.rename")} initial={doc.title} onClose={() => setSheet(null)} onSave={(v) => void rename(v)} />
    </View>
  );
}

const Gap = () => <View style={{ height: GAP }} />;

const PageCard = memo(function PageCard({ docId, page, width, height, label, onOpen }: { docId: string; page: PageState; width: number; height: number; label: string; onOpen: (key: string) => void }) {
  const { c, shadow } = useTheme();
  const docs = useDocs();
  const uri = usePageUri(docId, page, "image");
  const [shown, setShown] = useState(false);
  return (
    <Press accessibilityRole="imagebutton" accessibilityLabel={label} onPress={() => onOpen(page.key)} style={{ width, height, borderRadius: radius.paper + 2, backgroundColor: c.paper, boxShadow: shadow.paper }}>
      {!shown && !page.thumb ? <PaperLines width={width} height={height} seed={page.key} /> : null}
      <Image cachePolicy="memory"
        source={uri ? { uri } : null}
        placeholder={page.thumb ? { uri: docs.uri(page.thumb) } : null}
        placeholderContentFit="fill"
        contentFit="fill"
        transition={80}
        recyclingKey={page.key}
        onLoad={() => setShown(true)}
        style={{ width, height, borderRadius: radius.paper + 2 }}
        accessibilityIgnoresInvertColors
      />
    </Press>
  );
});
