/**
 * The page editor: things put on the pages of a document. The canvas is `PageStage`, what is on the pages
 * `useEditor`; here are the bars around it. Nothing is stored before "Done", which makes one new version.
 */
import type { Field } from "@freedomscan/schema";
import type { Layer, PageArea, StageEvent, StageState } from "@freedomscan/studio/types";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { docs } from "../../../src/native/docs.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { inkUri, type InkItem, type InkKind } from "../../../src/native/ink-store.ts";
import { pickImages, takePhoto } from "../../../src/native/platform.ts";
import { PageStage, type PageStageRef } from "../../../src/native/stage.tsx";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { TEXT_COLUMN } from "../../../src/ui/column.tsx";
import { DARK_BAR_H, DarkBarAction, DarkScreen, DarkTopBar } from "../../../src/ui/dark.tsx";
import { INK_COLORS } from "../../../src/ui/editor/controls.tsx";
import { ErasePanel, useEraser, type Eraser } from "../../../src/ui/editor/erase.tsx";
import { ActivityIndicator } from "../../../src/ui/ground.tsx";
import { InkFromPhoto, InkPanel, inkLayer, SignaturePad, StampMaker } from "../../../src/ui/editor/ink-panel.tsx";
import { askToLeaveEdit, useGoOn } from "../../../src/ui/editor/left.tsx";
import { LineBar, LinesPanel, useLines, type Lines } from "../../../src/ui/editor/lines.tsx";
import { fillAt, FillPanel, MarginPanel, PenPanel, RedactPanel, ShapePanel, TextPanel, ToolRail, TypeBar, WatermarkPanel, type EditTool, type FillKind } from "../../../src/ui/editor/panels.tsx";
import { useEditor, type Editor } from "../../../src/ui/editor/use-editor.ts";
import { toastError } from "../../../src/ui/errors.ts";
import type { IconName } from "../../../src/ui/icons.tsx";
import { EmptyState, IconButton, MenuList, Sheet, Txt, useKeyboardHeight } from "../../../src/ui/kit.tsx";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { camera, DARK_THEME, isIOS, onCamera } from "../../../src/ui/theme.ts";
import { toast, useToastLift } from "../../../src/ui/toast.tsx";
import { useBack } from "../../../src/ui/use-back.ts";

const TOOLS: readonly { id: EditTool; icon: IconName }[] = [
  { id: "sign", icon: "sign" },
  { id: "text", icon: "font" },
  { id: "lines", icon: "editText" },
  { id: "erase", icon: "eraser" },
  { id: "redact", icon: "redact" },
  { id: "pen", icon: "pen" },
  { id: "stamp", icon: "stamp" },
  { id: "watermark", icon: "watermark" },
  { id: "fill", icon: "form" },
  { id: "shape", icon: "shapes" },
  { id: "margin", icon: "pageTitle" },
];
/** Names other screens use in their links. */
const NAMED: Record<string, EditTool> = { title: "margin" };
const toolOf = (name: string | undefined): EditTool => {
  const id = (name && NAMED[name]) || name;
  return TOOLS.some((x) => x.id === id) ? (id as EditTool) : "sign";
};

/** The tool a layer belongs to: its panel opens when the layer is picked. */
function ownerOf(l: Layer): EditTool | null {
  if (l.kind === "text") return "text";
  if (l.kind === "image") return l.role === "signature" ? "sign" : "stamp";
  if (l.kind !== "shape") return null;
  if (l.shape === "redact" || l.shape === "mosaic") return "redact";
  return l.shape === "check" || l.shape === "cross" || l.shape === "dot" ? "fill" : "shape";
}

export default function EditScreen() {
  const { t, i18n } = useApp();
  const { id, page, tool } = useLocalSearchParams<{ id: string; page?: string; tool?: string }>();
  const open = useDocument(id);
  if (open === null)
    return (
      <DarkScreen>
        <DarkTopBar title="" left={<IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={goBack} />} />
        <EmptyState icon="doc" title={t("er.gone")} />
      </DarkScreen>
    );
  if (!open) return <DarkScreen>{null}</DarkScreen>;
  return (
    <DarkScreen>
      <EditPages docId={id} first={page} start={toolOf(tool)} title={open.doc.meta.title} fields={open.doc.meta.fields} date={i18n.date(new Date())} />
    </DarkScreen>
  );
}

function EditPages({ docId, first, start, title, fields, date }: { docId: string; first: string | undefined; start: EditTool; title: string; fields: readonly Field[]; date: string }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const stage = useRef<PageStageRef>(null);
  const [tool, setTool] = useState<EditTool>(start);
  const [fill, setFill] = useState<FillKind>("check");
  const [fillColor] = usePref<string>("edit.fillColor", INK_COLORS[1]);
  const [signColor] = usePref<string>("edit.signColor", INK_COLORS[1]);
  const [panelH, setPanelH] = useState(180);
  const [barH, setBarH] = useState(110);
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [pad, setPad] = useState(false);
  const [asking, setAsking] = useState<InkKind | null>(null);
  const [photo, setPhoto] = useState<{ kind: InkKind; uri: string; width: number; height: number } | null>(null);
  const [making, setMaking] = useState(false);
  const failed = (e: unknown) => toastError(t, e);
  const ed = useEditor({ docId, kind: "edit" }, first, title, date, () => stage.current?.visible() ?? null, failed, () => toast(t("el.old"), { tone: "warning" }));
  useGoOn(ed, true);

  // A picked layer brings its own options. Words on a form belong to the form.
  const owner = ed?.selected ? ownerOf(ed.selected) : null;
  const shown: EditTool = owner ?? tool;
  const eraser = useEraser(ed, failed);
  const lines = useLines(ed, shown === "lines", failed);
  useEffect(() => {
    if (owner && owner !== tool && !(tool === "fill" && owner === "text")) setTool(owner);
  }, [owner]);

  const leave = () => ed && askToLeaveEdit(t, ed);
  const overlay = pad || photo !== null;
  useBack(
    overlay
      ? () => {
          setPad(false);
          setPhoto(null);
        }
      : saving
        ? () => undefined
        : ed?.dirty
          ? leave
          : null,
  );

  const typing = Boolean(ed?.typing) || lines.now !== null;
  const bottom = typing ? Math.max(keyboard, insets.bottom) + barH : panelH;
  useToastLift(bottom);
  const state: StageState | null = useMemo(
    () =>
      ed && ed.page.image.uri
        ? {
            image: ed.page.image,
            layers: ed.page.layers,
            selected: ed.selected?.id ?? null,
            tool: ed.tool,
            assets: ed.page.assets,
            mask: eraser.mask,
            hotspots: lines.spots,
            insets: { top: insets.top + DARK_BAR_H, right: 0, bottom, left: 0 },
            theme: { background: camera.background, accent: DARK_THEME.c.primary, handle: "#FFFFFF" },
            page: ed.info,
          }
        : null,
    [ed?.page, ed?.selected?.id, ed?.tool, ed?.index, eraser.mask, lines.spots, insets.top, bottom],
  );

  // The line that is typed anew stays in sight above the keyboard; afterwards the page is as it was.
  const line = lines.now;
  const before = useRef<PageArea | null>(null);
  useEffect(() => {
    if (line) {
      before.current ??= stage.current?.visible() ?? null;
      stage.current?.zoomTo({ area: line.area });
      return;
    }
    const area = before.current;
    before.current = null;
    if (!area) return;
    if (area[2] > 930) stage.current?.fit();
    else stage.current?.zoomTo({ area });
  }, [line?.id, bottom]);

  if (ed === null) return <DarkTopBar title={t("ed.title")} left={<IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={goBack} />} />;

  const onEvent = (e: StageEvent) => {
    if (!ed) return;
    if (e.type === "layers") ed.layers(e.layers);
    else if (e.type === "mask") eraser.onMask(e.mask);
    else if (e.type === "hotspot") lines.open(e.id);
    else if (e.type === "select") {
      // On a form the next field follows at once (`tap`): the keyboard stays.
      if (e.id !== null || !typing || tool !== "fill") ed.select(e.id);
    } else if (e.type === "edit-text") ed.type(e.id);
    else if (e.type === "tap" && tool === "fill") fillAt(ed, fill, e.x, e.y, fillColor);
    else if (e.type === "undo") ed.undo?.();
    else if (e.type === "redo") ed.redo?.();
    else if (e.type === "error") console.warn(`Editor: ${e.message}`);
  };
  const save = async () => {
    if (!ed || saving) return;
    const typed = lines.now !== null && lines.now.value !== lines.now.text;
    lines.done();
    if (!ed.dirty && !typed) {
      goBack();
      return;
    }
    setSaving({ done: 0, total: 1 });
    try {
      const changed = await ed.save((done, total) => setSaving({ done, total }));
      goBack();
      if (changed === 0) return;
      toast(t("ed.saved"), { tone: "success", action: { label: t("ed.undo"), onPress: () => void docs.undoLast(docId).catch((e: unknown) => toastError(t, e)) } });
    } catch (e) {
      setSaving(null);
      toastError(t, e);
    }
  };
  const put = (kind: InkKind, i: InkItem) => {
    setPad(false);
    setPhoto(null);
    setMaking(false);
    ed?.place(inkLayer(i, signColor), { asset: { key: i.id, uri: inkUri(i) } });
    setTool(kind === "signature" ? "sign" : "stamp");
  };
  const fromPhoto = async (kind: InkKind, take: boolean) => {
    setAsking(null);
    // iOS shows its picker only when the sheet is gone.
    if (isIOS) await new Promise((r) => setTimeout(r, 350));
    try {
      const got = take ? await takePhoto() : (await pickImages(false))[0];
      if (!got) return;
      const [one] = await engine.call("image.convert", { uris: [got.uri], format: "jpg", maxSide: 2400 });
      if (one) setPhoto({ kind, uri: one.uri, width: one.width, height: one.height });
    } catch (e) {
      toastError(t, e);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      {ed && state ? <PageStage ref={stage} state={state} onEvent={onEvent} accessibilityLabel={t("ed.page", { n: ed.index + 1, total: ed.total })} style={StyleSheet.absoluteFill} /> : null}
      {!state ? (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
          <ActivityIndicator color={onCamera} />
        </View>
      ) : null}

      <View style={{ position: "absolute", left: 0, right: 0, top: 0, paddingTop: insets.top, backgroundColor: camera.background }}>
        <View style={{ height: DARK_BAR_H, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}>
          <IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={() => (ed?.dirty ? leave() : goBack())} />
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center" }}>{ed && ed.total > 1 ? <PageSteps ed={ed} /> : null}</View>
          <IconButton size={44} icon="undo" color={onCamera} label={t("ed.undo")} disabled={!ed?.undo} onPress={() => ed?.undo?.()} />
          <IconButton size={44} icon="redo" color={onCamera} label={t("ed.redo")} disabled={!ed?.redo} onPress={() => ed?.redo?.()} />
          <View style={{ width: 6 }} />
          <DarkBarAction label={t("common.done")} disabled={!ed} onPress={() => void save()} />
        </View>
      </View>

      <View
        onLayout={(e) => setPanelH(Math.round(e.nativeEvent.layout.height))}
        // Typing has its own bar in this place.
        pointerEvents={typing ? "none" : "auto"}
        accessibilityElementsHidden={typing}
        importantForAccessibility={typing ? "no-hide-descendants" : "auto"}
        style={{ position: "absolute", left: 0, right: 0, bottom: 0, opacity: typing ? 0 : 1, backgroundColor: camera.panel, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 6, paddingBottom: Math.max(insets.bottom, 8) }}
      >
        <View style={{ width: "100%", maxWidth: TEXT_COLUMN, alignSelf: "center" }}>
          {ed ? <Options ed={ed} tool={shown} form={tool === "fill"} eraser={eraser} lines={lines} fields={fields} fill={fill} onFill={setFill} onDraw={() => setPad(true)} onPhoto={setAsking} onMake={() => setMaking(true)} /> : <View style={{ height: 60 }} />}
        </View>
        <ToolRail
          tools={TOOLS.map((x) => ({ ...x, label: t(`ed.${x.id}`), onPress: () => undefined }))}
          value={tool === "fill" && shown === "text" ? tool : shown}
          onPick={(x) => {
            if (x !== shown) ed?.select(null);
            setTool(x);
          }}
        />
      </View>
      {ed?.typing ? <TypeBar ed={ed} bottom={Math.max(keyboard, insets.bottom)} onHeight={setBarH} /> : null}
      {line ? <LineBar lines={lines} bottom={Math.max(keyboard, insets.bottom)} onHeight={setBarH} /> : null}

      <Sheet visible={asking !== null} onClose={() => setAsking(null)} title={t("ed.photo.where")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "camera", label: t("ed.photo.camera"), onPress: () => asking && void fromPhoto(asking, true) },
            { icon: "photos", label: t("ed.photo.gallery"), onPress: () => asking && void fromPhoto(asking, false) },
          ]}
        />
      </Sheet>
      <StampMaker visible={making} date={date} onClose={() => setMaking(false)} onDone={(i) => put("stamp", i)} />
      {pad ? <SignaturePad onClose={() => setPad(false)} onDone={(i) => put("signature", i)} /> : null}
      {photo ? <InkFromPhoto kind={photo.kind} photo={photo} onClose={() => setPhoto(null)} onDone={(i) => put(photo.kind, i)} /> : null}
      <BusyOverlay visible={saving !== null} art="sign" title={t("ed.saving")} value={saving && saving.total > 1 ? saving.done / saving.total : null} />
    </View>
  );
}

function Options({ ed, tool, form, eraser, lines, fields, fill, onFill, onDraw, onPhoto, onMake }: { ed: Editor; tool: EditTool; form: boolean; eraser: Eraser; lines: Lines; fields: readonly Field[]; fill: FillKind; onFill: (k: FillKind) => void; onDraw: () => void; onPhoto: (kind: InkKind) => void; onMake: () => void }) {
  switch (tool) {
    case "sign":
      return <InkPanel key="sign" ed={ed} kind="signature" onDraw={onDraw} onPhoto={() => onPhoto("signature")} onMake={onMake} />;
    case "stamp":
      return <InkPanel key="stamp" ed={ed} kind="stamp" onDraw={onDraw} onPhoto={() => onPhoto("stamp")} onMake={onMake} />;
    case "text":
      return <TextPanel ed={ed} form={form} />;
    case "pen":
      return <PenPanel ed={ed} />;
    case "shape":
      return <ShapePanel ed={ed} />;
    case "fill":
      return <FillPanel ed={ed} kind={fill} onKind={onFill} />;
    case "lines":
      return <LinesPanel ed={ed} lines={lines} />;
    case "erase":
      return <ErasePanel ed={ed} eraser={eraser} />;
    case "redact":
      return <RedactPanel ed={ed} fields={fields} />;
    case "watermark":
      return <WatermarkPanel ed={ed} />;
    case "margin":
      return <MarginPanel ed={ed} />;
    default:
      return null;
  }
}

function PageSteps({ ed }: { ed: Editor }) {
  const { t } = useApp();
  return (
    <>
      <IconButton size={40} icon="chevronBack" color={onCamera} label={t("ed.prev")} disabled={ed.index === 0} onPress={() => ed.go(ed.index - 1)} />
      <View accessibilityLiveRegion="polite" accessible accessibilityLabel={t("ed.page", { n: ed.index + 1, total: ed.total })}>
        <Txt v="subhead" color={onCamera} tabular style={{ minWidth: 44, textAlign: "center" }}>
          {`${ed.index + 1} / ${ed.total}`}
        </Txt>
      </View>
      <IconButton size={40} icon="chevron" color={onCamera} label={t("ed.next")} disabled={ed.index === ed.total - 1} onPress={() => ed.go(ed.index + 1)} />
    </>
  );
}
