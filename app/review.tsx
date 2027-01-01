/**
 * After the camera: the pages as they will be saved. One screen, nothing to scroll: swipe through
 * the pages, pick a look, fix corners, sort, save. Name, type and folder are filled in by the app;
 * what the user wants to decide is in the title and behind the dots.
 */
import { MODES_SAVE_TO_PHOTOS_BY_DEFAULT } from "@freedomscan/schema";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { copiesFirst, copyPlan, copySheetKey, offersCopies } from "../src/lib/copies.ts";
import { lookLabel } from "../src/lib/looks.ts";
import { nextRotation, NO_ADJUST } from "../src/lib/pipeline/page-edits.ts";
import { sessionStore, type CaptureSession, type SessionPage } from "../src/lib/session.ts";
import { TOOL_IDS, type ToolId } from "../src/lib/tools.ts";
import { adjustPreview, blankPreview, byCapture } from "../src/native/capture.ts";
import { buildCopySheet } from "../src/native/copies.ts";
import { quickDraft, saveScan } from "../src/native/quick-save.ts";
import type { SaveProgress } from "../src/native/save-flow.ts";
import { useApp, useSession } from "../src/state/app.tsx";
import { useDocument } from "../src/state/docs.ts";
import { usePref } from "../src/state/prefs.ts";
import { AdjustBar } from "../src/ui/capture/adjust-bar.tsx";
import { leaveCapture } from "../src/ui/capture/leave.ts";
import { FixSheet, LookHead } from "../src/ui/capture/look-head.tsx";
import { LookPager, type LookItem, type LookNote, type LookPicture } from "../src/ui/capture/look-pager.tsx";
import { CopyChips, hasModeChips, ModeChips, modeNote } from "../src/ui/capture/mode-chips.tsx";
import { allPageIds, editPages, pagesDrawn, splitBook } from "../src/ui/capture/session-edits.ts";
import { askToLeave, endScan } from "../src/ui/capture/unfinished.ts";
import { ask } from "../src/ui/ask.tsx";
import { BESIDE_COLUMN, columnsIn, PAGE_COLUMN, SHEET_COLUMN, useBeside } from "../src/ui/column.tsx";
import { DarkBarAction, DarkScreen, DarkTools, DarkTopBar } from "../src/ui/dark.tsx";
import { FolderPicker } from "../src/ui/doc-picker.tsx";
import { TextSheet } from "../src/ui/edit-sheets.tsx";
import { toastError } from "../src/ui/errors.ts";
import { Icon } from "../src/ui/icons.tsx";
import { Button, EmptyState, IconButton, Sheet, TextLink, Txt } from "../src/ui/kit.tsx";
import { goBack } from "../src/ui/nav-bar.tsx";
import { openCamera, openToolOn } from "../src/ui/navigate.ts";
import { PaperThumb } from "../src/ui/paper.tsx";
import { Press } from "../src/ui/press.tsx";
import { BusyOverlay } from "../src/ui/progress.tsx";
import { BrushEditor } from "../src/ui/review/brush-editor.tsx";
import { FilterStrip } from "../src/ui/review/filter-strip.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "../src/ui/setting-row.tsx";
import { SortGrid } from "../src/ui/sort-grid.tsx";
import { camera, DARK_THEME, onCamera, radius, useTheme } from "../src/ui/theme.ts";
import { toast, useToastLift } from "../src/ui/toast.tsx";
import { useBack } from "../src/ui/use-back.ts";
import { fitBox } from "../src/ui/zoom.tsx";

const COPY = "copy:";
/** Heights of the options: of a page (with the row a mode has of its own), of a true-size copy. */
const PAGE_H = 206;
const MODE_H = 42;
const COPY_H = 92;
const isTool = (id: string | null): id is ToolId => id !== null && (TOOL_IDS as string[]).includes(id);

/** What the pager shows: the pages, and the true-size copy where it will stand in the document. */
function itemsOf(session: CaptureSession, label: (p: SessionPage | null, n: number) => string): LookItem[] {
  const blank = session.mode === "exam_paper" && session.options.handwriting !== "keep" && session.options.examView === "blank";
  const pages = session.pages.map((p, i): LookItem => {
    const alt = blank && p.blankUri !== null;
    return {
      key: p.id,
      uri: alt ? p.blankUri : p.outputUri,
      thumb: alt ? p.blankThumbUri : p.thumbUri,
      aspect: p.outputWidth > 0 ? p.outputWidth / p.outputHeight : p.rotation === 90 || p.rotation === 270 ? 1 / p.aspect : p.aspect,
      label: label(p, i + 1),
      busy: p.status === "processing",
    };
  });
  const wanted = session.options.copies.enabled && offersCopies(session.mode) && copyPlan(session.mode, session.pages).length > 0;
  if (!wanted) return pages;
  const paper = session.options.copies.paper === "Letter" ? 8.5 / 11 : Math.SQRT1_2;
  const made = session.copySheet?.pages ?? [];
  const copies: LookItem[] = made.length > 0 ? made.map((c, i) => ({ key: `${COPY}${i}`, uri: c.uri, thumb: c.thumbUri, aspect: c.width / c.height, label: label(null, i + 1), tall: true })) : [{ key: `${COPY}0`, uri: null, aspect: paper, label: label(null, 1), busy: true, tall: true }];
  return copiesFirst(session.mode) ? [...copies, ...pages] : [...pages, ...copies];
}

export default function Review() {
  const app = useApp();
  const { t, library } = app;
  const params = useLocalSearchParams<{ autosave?: string; from?: string; page?: string }>();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const live = useSession();
  // Saving ends the session; the last pages stay on the screen until the next one is there.
  const kept = useRef(live);
  if (live) kept.current = live;
  const [saving, setSaving] = useState<SaveProgress | { phase: "wait" } | null>(null);
  const [gone, setGone] = useState(false);
  const session = live ?? (gone ? kept.current : null);

  const [key, setKey] = useState<string | null>(params.page ?? null);
  const [allPages, setAllPages] = usePref<boolean>("review.all", true);
  const [panel, setPanel] = useState<"looks" | "adjust" | "sort">("looks");
  const [picture, setPicture] = useState<LookPicture | null>(null);
  const [sheet, setSheet] = useState<null | "title" | "fix" | "more" | "folder" | "brush">(null);
  const [album, setAlbum] = useState(session ? MODES_SAVE_TO_PHOTOS_BY_DEFAULT.has(session.mode) : false);
  const [barsH, setBarsH] = useState(0);
  /** A window lying down: the page takes the height, the options stand at its right. */
  const beside = useBeside();
  useToastLift(beside ? insets.bottom + 1 : barsH);
  const target = useDocument(session?.addTo?.docId);

  const items = useMemo(
    () => (session ? itemsOf(session, (p, n) => (p ? (p.part ? `${t("m.camera.thumbnail", { n })}, ${t(p.part === "left" ? "m.book.left" : "m.book.right")}` : t("m.camera.thumbnail", { n })) : t("mc.copyPage"))) : []),
    [session?.pages, session?.options, session?.copySheet, session?.mode, t],
  );
  const at = Math.max(0, items.findIndex((it) => it.key === key));
  const item = items[at];
  const page = item ? (session?.pages.find((p) => p.id === item.key) ?? null) : null;

  // The true-size copy follows its pages (quick here, 300 dpi when it is saved).
  const drawn = session !== null && session.pages.length > 0 && session.pages.every((p) => p.status === "ready");
  const copyKey = session && !gone && offersCopies(session.mode) && drawn ? copySheetKey(session, false) : null;
  useEffect(() => {
    const s = sessionStore.get();
    if (!s || !copyKey) return;
    if (!s.options.copies.enabled) {
      if (s.copySheet) sessionStore.setCopySheet(null);
      return;
    }
    if (s.copySheet?.key === copyKey) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      buildCopySheet(s, false).then(
        (made) => !cancelled && sessionStore.get()?.id === s.id && sessionStore.setCopySheet(made),
        (e: unknown) => !cancelled && toastError(t, e),
      );
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [copyKey]);

  const fromCamera = params.from === "camera";
  const leave = () => {
    if (!session || session.pages.length === 0 || fromCamera) {
      goBack();
      return;
    }
    askToLeave(t, session.pages.length, t("lk.leave.stay"), (keep) => {
      setGone(true);
      endScan(keep);
      goBack();
    });
  };
  useBack(panel !== "looks" ? () => setPanel("looks") : fromCamera || gone ? null : leave);

  const save = async () => {
    const s = sessionStore.get();
    if (!s || saving) return;
    setSaving({ phase: "wait" });
    try {
      await pagesDrawn();
      const then = isTool(s.then) ? s.then : null;
      setGone(true);
      const out = await saveScan(app, { copyToPhotos: album, onProgress: setSaving });
      setSaving(null);
      if (out.outcome) {
        leaveCapture(navigation, out.docId);
        if (then) openToolOn(then, out.docId);
        const n = out.outcome.documents;
        const where = t("status.savedTo", { path: out.outcome.destination });
        toast(n > 1 ? `${where} ${t("m.review.savedSeparately", { count: n })}` : where, { tone: "success" });
        if (out.outcome.photos === "failed") toast(t("m.review.photosFailed"), { tone: "warning" });
      } else {
        leaveCapture(navigation, null);
        toast(t("dp.added", { count: out.added }), { tone: "success" });
      }
    } catch (e) {
      setGone(false);
      setSaving(null);
      toastError(t, e);
    }
  };
  // Settings › after the photo: save at once.
  const auto = params.autosave === "1" && library !== null && live !== null && live.pages.length > 0;
  const autoDone = useRef(false);
  useEffect(() => {
    if (!auto || autoDone.current) return;
    autoDone.current = true;
    void save();
  }, [auto]);

  if (!session || session.pages.length === 0) {
    return (
      <DarkScreen>
        <DarkTopBar title="" left={<IconButton color={onCamera} icon="back" label={t("common.back")} onPress={() => goBack()} />} />
        <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
          <EmptyState icon="scan" title={t("m.tools.noDocs")}>
            <Button title={t("common.scan")} icon="scan" onPress={() => openCamera(app.useProfile.cameraDefaultMode)} />
          </EmptyState>
        </View>
      </DarkScreen>
    );
  }

  const { mode, options } = session;
  const several = session.pages.length > 1;
  const captures = byCapture(session.pages).length;
  const variant: "main" | "blank" = mode === "exam_paper" && options.handwriting !== "keep" && options.examView === "blank" && page?.blankUri ? "blank" : "main";
  const then = isTool(session.then) ? session.then : null;
  const title = session.addTo ? t("rv.addTo", { name: target?.doc.title ?? "" }) : (session.title ?? quickDraft(app, session, new Date(session.startedAt)).fileName);

  const optionsH = PAGE_H + (hasModeChips(session) ? MODE_H : 0);
  /** A copy has fewer options than a page: its paper, the first thing people see of a card, takes the room. */
  const lift = !beside && items.some((it) => it.tall) ? optionsH - COPY_H : 0;

  /** The page in view first, then the others when the change is for all of them. */
  const targets = (all: boolean) => (page ? (all && several ? [page.id, ...allPageIds().filter((id) => id !== page.id)] : [page.id]) : []);
  const turn = () => page && void editPages([page.id], (p) => ({ rotation: nextRotation(p.rotation), upright: "user" }));
  const openCrop = () => page && router.push({ pathname: "/crop", params: { page: page.id } });
  const retake = () => page && openCamera(mode, { retake: page.id, from: "review" });
  const addPages = () => (fromCamera ? goBack() : openCamera(mode, { from: "review" }));

  const removeAt = (p: SessionPage) => {
    if (!several) {
      ask(t("rv.lastPage"), undefined, [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          onPress: () => {
            sessionStore.removePage(p.id);
            if (!fromCamera) sessionStore.clear();
            goBack();
          },
        },
      ]);
      return;
    }
    const where = session.pages.findIndex((x) => x.id === p.id);
    const next = session.pages[where + 1] ?? session.pages[where - 1];
    if (p.id === item?.key && next) setKey(next.id);
    sessionStore.removePage(p.id);
    toast(t("rv.pageGone"), {
      label: t("common.undo"),
      onPress: () => {
        sessionStore.insertPage(p, where);
        setKey(p.id);
      },
    });
  };

  const note: LookNote | null = !page
    ? null
    : page.status === "error"
      ? { text: t("lk.failed"), icon: "error", tone: "error", action: t("lk.retry"), onPress: () => void editPages([page.id]) }
      : page.cornersUncertain
        ? { text: t("rv.corners"), icon: "crop", tone: "warning", action: t("cr.title"), onPress: openCrop }
        : page.flaw
          ? { text: t(`rv.flaw.${page.flaw}`), icon: "warning", tone: "warning", action: t("common.retake"), onPress: retake }
          : page.upright === "auto" && page.rotation !== 0
            ? { text: t("rv.turned"), icon: "rotate", action: t("common.undo"), onPress: () => void editPages([page.id], () => ({ rotation: 0, upright: "user" })) }
            : modeNote(session, page, t);

  /** The page before anything was changed on it, to compare with. */
  const original =
    page && page.status === "ready" && panel === "looks"
      ? () => adjustPreview(mode, options, { ...page, id: `${page.id}~photo`, filter: "original", autoFix: false }, NO_ADJUST, 1200, "main")
      : null;

  const phase = saving?.phase;
  const detail = saving?.phase === "render" ? t("m.review.rendering", { done: Math.min(saving.done + 1, saving.total), total: saving.total }) : phase === "copies" ? t("m.review.renderingCopies") : phase === "pdf" ? t("m.review.writingPdf") : t("rv.preparing");

  return (
    <DarkScreen>
      {panel === "sort" ? (
        <DarkTopBar title={t("lk.sort")} subtitle={t("rv.sorting")} right={<DarkBarAction label={t("common.done")} onPress={() => setPanel("looks")} />} />
      ) : (
        <DarkTopBar
          title={title}
          titleHint={t("rv.rename")}
          onTitle={session.addTo ? undefined : () => setSheet("title")}
          left={<IconButton size={44} color={onCamera} icon={fromCamera ? "back" : "close"} label={t(fromCamera ? "common.back" : "common.close")} onPress={leave} />}
          right={<IconButton size={44} color={onCamera} icon="more" label={t("rv.more")} onPress={() => setSheet("more")} />}
        />
      )}

      {panel === "sort" ? (
        <SortPages
          session={session}
          current={page?.id ?? null}
          onOpen={(id) => {
            setKey(id);
            setPanel("looks");
          }}
          onRemove={removeAt}
        />
      ) : (
        <View key={beside ? "beside" : "below"} style={{ flex: 1, flexDirection: beside ? "row" : "column" }}>
          <LookPager items={items} index={at} onIndex={(i) => setKey(items[i]?.key ?? null)} live={picture} original={original} note={note} onCount={several ? () => setPanel("sort") : undefined} lift={lift} foot={beside ? insets.bottom : 0} />
          <View onLayout={(e) => setBarsH(Math.round(e.nativeEvent.layout.height))} style={beside ? { width: BESIDE_COLUMN, justifyContent: "flex-end" } : page ? { marginTop: -lift } : null}>
            {panel === "adjust" && page ? (
              <AdjustBar
                key={page.id}
                mode={mode}
                options={options}
                page={page}
                variant={variant}
                several={several}
                all={allPages}
                onAll={setAllPages}
                onLive={setPicture}
                onClose={() => setPanel("looks")}
                onApply={(adjust) => {
                  setPanel("looks");
                  void editPages(targets(allPages), () => ({ adjust }));
                }}
              />
            ) : (
              <View style={{ flex: beside ? 1 : undefined, paddingBottom: Math.max(insets.bottom, 12) + 4 }}>
                <View style={{ flex: beside ? 1 : undefined, minHeight: beside ? 0 : page ? optionsH : optionsH - lift, justifyContent: "flex-end" }}>
                  {page ? (
                    <>
                      {hasModeChips(session) ? (
                        <ModeChips
                          session={session}
                          page={page}
                          onHandwriting={(handwriting) => {
                            sessionStore.setOptions({ handwriting, examView: "blank" });
                            void editPages(allPageIds(), () => ({ strokes: [] }));
                          }}
                          onMore={(examMore) => {
                            sessionStore.setOptions({ examMore });
                            void editPages(allPageIds(), () => ({ strokes: [] }));
                          }}
                          onExamView={(examView) => sessionStore.setOptions({ examView })}
                          onBrush={() => setSheet("brush")}
                          onBookSplit={(split) => void splitBook(split, page.captureId).then((id) => id && setKey(id))}
                          onCustomsKind={(customsKind) => void editPages([page.id], () => ({ customsKind, found: null }))}
                          onCopies={(patch) => sessionStore.setOptions({ copies: { ...options.copies, ...patch } })}
                        />
                      ) : null}
                      <LookHead several={several} all={allPages} onAll={setAllPages} page={page} onFix={() => setSheet("fix")} />
                      <FilterStrip mode={mode} options={options} page={page} variant={variant} value={page.filter} label={(f) => t(lookLabel(f))} grid={beside ? BESIDE_COLUMN : undefined} onChange={(filter) => void editPages(targets(allPages), () => ({ filter }))} />
                      <DarkTools
                        tools={[
                          { icon: "crop", label: t("cr.title"), onPress: openCrop },
                          { icon: "rotate", label: t("m.crop.rotate"), onPress: turn },
                          { icon: "filter", label: t("m.review.adjust"), on: page.adjust.brightness !== 0 || page.adjust.contrast !== 0 || page.adjust.sharpness !== 0, disabled: page.status !== "ready", onPress: () => setPanel("adjust") },
                          { icon: "retake", label: t("common.retake"), onPress: retake },
                          ...(several ? [{ icon: "grid" as const, label: t("rv.sort"), onPress: () => setPanel("sort") }] : []),
                          { icon: "trash", label: t("common.delete"), onPress: () => removeAt(page) },
                        ]}
                      />
                    </>
                  ) : (
                    <CopyChips options={options.copies} onCopies={(patch) => sessionStore.setOptions({ copies: { ...options.copies, ...patch } })} />
                  )}
                </View>
                <View style={{ width: "100%", maxWidth: SHEET_COLUMN, alignSelf: "center", flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 6 }}>
                  <Button kind="secondary" icon="plus" title={t("rv.add")} onPress={addPages} style={{ flex: 1 }} />
                  <Button kind="hero" icon="check" title={then ? t("rv.next", { tool: t(`tool2.${then}`) }) : t("rv.save")} onPress={() => void save()} style={{ flex: 1.7 }} />
                </View>
              </View>
            )}
          </View>
        </View>
      )}

      <TextSheet visible={sheet === "title"} title={t("rv.rename")} initial={session.addTo ? "" : title} saveLabel={t("common.done")} onSave={(v) => sessionStore.setTitle(v)} onClose={() => setSheet(null)} />
      {page ? (
        <FixSheet visible={sheet === "fix"} onClose={() => setSheet(null)} mode={mode} page={page} onChange={(patch) => void editPages(targets(allPages), () => patch)} />
      ) : null}
      <SaveOptions
        visible={sheet === "more"}
        onClose={() => setSheet(null)}
        session={session}
        captures={captures}
        album={album}
        onAlbum={setAlbum}
        onFolder={() => {
          setSheet(null);
          setTimeout(() => setSheet("folder"), 320);
        }}
      />
      <FolderSheet visible={sheet === "folder"} onClose={() => setSheet(null)} value={session.folder} />
      {page && mode === "exam_paper" ? (
        <BrushEditor
          visible={sheet === "brush"}
          image={page.blankUri ? { uri: page.blankUri, width: page.outputWidth, height: page.outputHeight } : null}
          strokes={page.strokes}
          rotation={page.rotation}
          render={(strokes) => blankPreview(mode, options, { ...page, strokes })}
          t={t}
          onClose={() => setSheet(null)}
          onDone={(strokes) => {
            setSheet(null);
            void editPages([page.id], () => ({ strokes }));
          }}
        />
      ) : null}
      <BusyOverlay visible={saving !== null} art={then ?? "scan"} title={t("rv.saving")} detail={detail} value={saving?.phase === "render" ? saving.done / Math.max(1, saving.total) : phase === "pdf" ? 1 : null} />
    </DarkScreen>
  );
}

/** All pages at once: hold and drag to sort, tap to open, the cross deletes. */
function SortPages({ session, current, onOpen, onRemove }: { session: CaptureSession; current: string | null; onOpen: (id: string) => void; onRemove: (p: SessionPage) => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const c = DARK_THEME.c;
  const gap = 12;
  const inner = Math.min(width, PAGE_COLUMN) - 32;
  const columns = columnsIn(inner, 150, gap, 3);
  const cellW = (inner - gap * (columns - 1)) / columns;
  const paperH = Math.round(cellW * 1.28);
  const blank = session.mode === "exam_paper" && session.options.handwriting !== "keep" && session.options.examView === "blank";
  return (
    <SortGrid
      data={session.pages}
      keyOf={(p) => p.id}
      columns={columns}
      width={width}
      inset={(width - inner) / 2}
      cellHeight={paperH + 30}
      gap={gap}
      bottom={insets.bottom + 24}
      header={<View style={{ height: 10 }} />}
      onOrder={(ids) => sessionStore.orderPages(ids)}
      render={(p, i) => {
        const box = fitBox(p.outputWidth > 0 ? p.outputWidth / p.outputHeight : p.aspect, cellW - 12, paperH - 12);
        const on = p.id === current;
        return (
          <Press accessibilityRole="button" accessibilityLabel={t("m.camera.thumbnail", { n: i + 1 })} accessibilityState={{ selected: on }} onPress={() => onOpen(p.id)} ripple={false} style={{ alignItems: "center", gap: 6 }}>
            <View style={{ width: cellW, height: paperH, borderRadius: radius.md, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 2, borderColor: on ? c.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
              <PaperThumb uri={blank && p.blankThumbUri ? p.blankThumbUri : p.thumbUri} width={box.w} aspect={box.w / box.h} seed={p.id} dim={false} />
            </View>
            <Press
              accessibilityRole="button"
              accessibilityLabel={`${t("common.delete")}, ${t("m.camera.thumbnail", { n: i + 1 })}`}
              onPress={() => onRemove(p)}
              hitSlop={8}
              ripple={false}
              style={{ position: "absolute", right: 5, top: 5, width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: camera.chip, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.9)" }}
            >
              <Icon name="crossMark" size={18} color={onCamera} />
            </Press>
            <Txt v="label" color={on ? c.primaryText : onCamera} tabular>
              {String(i + 1)}
            </Txt>
          </Press>
        );
      }}
    />
  );
}

function SaveOptions({ visible, onClose, session, captures, album, onAlbum, onFolder }: { visible: boolean; onClose: () => void; session: CaptureSession; captures: number; album: boolean; onAlbum: (v: boolean) => void; onFolder: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { separate } = session.options;
  return (
    <Sheet visible={visible} onClose={onClose} title={t("rv.more")} closeLabel={t("common.close")} background={c.bg}>
      <View style={{ gap: 14, paddingBottom: 8 }}>
        <SettingsPanel>
          {captures > 1 && !session.addTo && !offersCopies(session.mode) ? (
            <SettingToggle icon="pages" hue="violet" label={t("rv.separate")} desc={separate ? t("rv.separate.on", { count: captures }) : t("rv.separate.off")} value={separate} onChange={(v) => sessionStore.setOptions({ separate: v })} />
          ) : null}
          <SettingToggle icon="photos" hue="emerald" label={t("rv.album")} value={album} onChange={onAlbum} />
          {session.addTo ? null : <SettingRow icon="folder" hue="amber" label={t("rv.folder")} value={session.folder ? session.folder.split("/").join(" › ") : t("rv.folder.auto")} onPress={onFolder} />}
        </SettingsPanel>
      </View>
    </Sheet>
  );
}

function FolderSheet({ visible, onClose, value }: { visible: boolean; onClose: () => void; value: string | null }) {
  const { t } = useApp();
  const { c } = useTheme();
  const pick = (folder: string | null) => {
    sessionStore.setFolder(folder);
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("rv.folder")} closeLabel={t("common.close")} background={c.bg}>
      <View style={{ gap: 12, paddingBottom: 8 }}>
        {value ? (
          <View style={{ alignItems: "center" }}>
            <TextLink label={t("rv.folder.reset")} onPress={() => pick(null)} />
          </View>
        ) : null}
        <FolderPicker value={value} onChange={(f) => pick(f.path)} />
      </View>
    </Sheet>
  );
}
