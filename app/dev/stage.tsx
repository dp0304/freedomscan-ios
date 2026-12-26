/**
 * Page editor on its own, for trying gestures and measuring frames on a device:
 *
 *   freedomscan://dev/stage?dir=file:///data/local/tmp/fsbench/stage     page.jpg, before.jpg, signature.png, stamp.png
 *   …&layers=none|few|many&tool=pen&dark=1
 *
 * "+ text", "+ stamp"… add a layer in the middle of what is visible; "swap page" puts another picture under the
 * layers and takes the mask away, as after an AI erase.
 *
 * Every event is logged as a `FSSTAGE {json}` line (logcat, ReactNativeJS), frame times as
 * `FSSTAGE {"perf":…}`. Not part of the shipped app, see `bench.tsx`.
 */
import { defaultLayer, defaultTool, placeLayer, withText } from "@freedomscan/studio/create";
import type { Layer, StageEvent, StageState, StageTool, TextLayer } from "@freedomscan/studio/types";
import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PageStage, type PageStageRef } from "../../src/native/stage.tsx";
import { Press } from "../../src/ui/press.tsx";
import { Txt } from "../../src/ui/kit.tsx";

const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";

export default function StagePage() {
  if (!DEV_TOOLS) return <Redirect href="/" />;
  return <StageScreen />;
}

const TOOLS: Record<string, StageTool> = {
  select: defaultTool("select"),
  pan: defaultTool("pan"),
  pen: defaultTool("pen"),
  marker: defaultTool("marker"),
  eraser: defaultTool("eraser"),
  mask: defaultTool("mask-brush"),
  box: defaultTool("mask-box"),
  arrow: defaultTool("arrow"),
  rect: defaultTool("rect"),
  redact: defaultTool("redact"),
  mosaic: defaultTool("mosaic"),
  check: defaultTool("check"),
  lines: defaultTool("hotspot"),
};
/** What a tool bar would add. */
const NEW: Record<string, () => Layer> = {
  text: () => defaultLayer("text", { text: "已核對" }),
  stamp: () => defaultLayer("stamp", { asset: "stamp", picture: { width: 700, height: 700 } }),
  sign: () => defaultLayer("signature", { asset: "signature", picture: { width: 900, height: 378 }, tint: "#12329B" }),
  arrow: () => defaultLayer("arrow"),
  mark: () => defaultLayer("watermark", { text: "僅供示範使用" }),
};

const LIGHT = { background: "#EEF0F3", accent: "#2E5BFF", handle: "#FFFFFF" };
const DARK = { background: "#0D0E11", accent: "#7D9BFF", handle: "#FFFFFF" };

function sample(kind: string): Layer[] {
  const few: Layer[] = [
    { id: "stamp", kind: "image", role: "stamp", asset: "stamp", cx: 372, cy: 948, w: 176, h: 176, rotation: -8, blend: "multiply", opacity: 0.9 },
    { id: "sig", kind: "image", role: "signature", asset: "signature", tint: "#12329B", cx: 790, cy: 938, w: 214, h: 90, rotation: -3 },
    { id: "t1", kind: "text", text: "已核對 Checked\n2026-12-22", font: "hand", size: 30, weight: 400, color: "#D1281C", align: "left", cx: 190, cy: 1180, w: 10, h: 10, rotation: -4 },
    { id: "t2", kind: "text", text: "請於簽名前確認租期與金額，如有疑問請先聯絡承辦人。", font: "sans", size: 20, weight: 500, color: "#101828", align: "left", wrap: true, background: "#FFF3BF", cx: 780, cy: 1210, w: 230, h: 80, rotation: 0 },
  ];
  if (kind === "none") return [];
  if (kind !== "many") return few;
  const notes = Array.from({ length: 24 }, (_, i): Layer => ({ id: `n${i}`, kind: "text", text: `備註 ${i + 1} note`, font: i % 3 === 0 ? "serif" : "sans", size: 17, weight: 400, color: "#475467", align: "left", cx: 180 + (i % 4) * 210, cy: 240 + Math.floor(i / 4) * 74, w: 10, h: 10, rotation: 0 }));
  const strokes = Array.from({ length: 60 }, (_, i) => {
    const points: number[] = [];
    for (let k = 0; k <= 40; k++) points.push(120 + (i % 10) * 78 + k * 1.6, 700 + Math.floor(i / 10) * 36 + 12 * Math.sin(k / 3 + i), 0.35 + 0.3 * Math.abs(Math.sin(k / 5)));
    return { tool: "pen" as const, color: "#12329B", width: 3.5, points };
  });
  return [
    { id: "wm", kind: "watermark", text: "僅供示範使用", font: "sans", weight: 700, color: "#2E5BFF", size: 34, rotation: -30, mode: "tile", gapX: 110, gapY: 90, opacity: 0.13 },
    { id: "ink", kind: "ink", strokes },
    ...notes,
    ...few,
  ];
}

const LINES = [218, 255, 300, 337, 383, 420, 466, 503, 549, 585, 631, 668].map((y, i) => {
  const w = [800, 230, 800, 130, 800, 290, 800, 330, 800, 240, 800, 150][i] as number;
  return { id: `l${i}`, look: "line" as const, quad: [96, y, 104 + w, y, 104 + w, y + 34, 96, y + 34] as [number, number, number, number, number, number, number, number] };
});

function StageScreen() {
  const q = useLocalSearchParams<{ dir?: string; layers?: string; tool?: string; dark?: string; w?: string; h?: string }>();
  const dir = q.dir ?? "file:///data/local/tmp/fsbench/stage";
  const safe = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const stage = useRef<PageStageRef>(null);
  const opened = useRef(Date.now());
  const [dark, setDark] = useState(q.dark === "1");
  const [tool, setTool] = useState(q.tool && TOOLS[q.tool] ? q.tool : "select");
  const [compare, setCompare] = useState<"off" | "split" | "hold">("off");
  const [text, setText] = useState<string | null>(null);
  const [swapped, setSwapped] = useState(false);
  /** Layer from the tool bar that no finger has moved yet: its text grows from the middle. */
  const fresh = useRef<string | null>(null);
  const [note, setNote] = useState("");
  const [page, setPage] = useState<Pick<StageState, "layers" | "selected" | "mask">>(() => ({ layers: sample(q.layers ?? "few"), selected: null }));
  const insets = useMemo(() => ({ top: safe.top + 52, right: 0, bottom: text === null ? safe.bottom + 64 : Math.round(height * 0.45), left: 0 }), [safe, text, height]);

  const state: StageState = {
    image: { uri: `${dir}/${swapped ? "before" : "page"}.jpg`, width: Number(q.w ?? 2480), height: Number(q.h ?? 3507) },
    layers: page.layers,
    selected: page.selected,
    tool: TOOLS[tool] as StageTool,
    hotspots: tool === "lines" ? LINES : undefined,
    mask: page.mask,
    compare: compare === "off" ? null : { uri: `${dir}/before.jpg`, mode: compare, labels: { before: "原圖", after: "處理後" } },
    assets: { signature: `${dir}/signature.png`, stamp: `${dir}/stamp.png` },
    insets,
    theme: dark ? DARK : LIGHT,
    page: { title: "房屋租賃契約書", page: 1, pages: 2, date: "2026-12-22" },
  };

  const log = (row: Record<string, unknown>) => {
    const s = JSON.stringify(row);
    console.log(`FSSTAGE ${s}`);
    setNote(s.slice(0, 160));
  };

  const onEvent = (e: StageEvent) => {
    if (e.type === "layers") {
      fresh.current = null;
      setPage((p) => ({ ...p, layers: e.layers }));
    } else if (e.type === "select") setPage((p) => ({ ...p, selected: e.id }));
    else if (e.type === "mask") setPage((p) => ({ ...p, mask: e.mask }));
    else if (e.type === "edit-text") setText((page.layers.find((l) => l.id === e.id) as TextLayer | undefined)?.text ?? "");
    if (e.type === "view") return;
    log(e.type === "layers" ? { type: e.type, reason: e.reason, n: e.layers.length } : e.type === "mask" ? { type: e.type, strokes: e.mask.strokes.length, boxes: e.mask.boxes.length } : e.type === "ready" ? { type: e.type, ms: Date.now() - opened.current } : { ...e });
  };

  const type = (value: string) => {
    setText(value);
    const visible = stage.current?.visible();
    setPage((p) => ({ ...p, layers: p.layers.map((l) => (l.id === p.selected && l.kind === "text" ? withText(l, value, l.id === fresh.current ? visible : undefined) : l)) }));
  };

  const add = (make: () => Layer) => {
    const l = placeLayer(make(), stage.current?.visible() ?? [0, 0, 1000, 1414], page.layers);
    fresh.current = l.id;
    setPage((p) => ({ ...p, layers: [...p.layers, l], selected: l.kind === "watermark" ? null : l.id }));
    setTool("select");
    log({ added: l.kind, visible: stage.current?.visible() });
  };
  /** As after an AI erase: another picture, and the mask goes with the old one. */
  const swap = () => {
    setSwapped((s) => !s);
    setPage((p) => ({ ...p, mask: undefined }));
  };

  const ink = dark ? "#F2F4F7" : "#101828";
  const chip = (label: string, on: boolean, press: () => void) => (
    <Press key={label} onPress={press} accessibilityRole="button" accessibilityLabel={label} style={[styles.chip, { backgroundColor: on ? state.theme.accent : dark ? "#1E2126" : "#FFFFFF" }]}>
      <Txt v="footnote" weight="600" color={on ? (dark ? "#0B1020" : "#FFFFFF") : ink}>
        {label}
      </Txt>
    </Press>
  );

  return (
    <View style={[styles.fill, { backgroundColor: state.theme.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <PageStage ref={stage} state={state} onEvent={onEvent} onPerf={(perf) => log({ perf })} style={styles.fill} accessibilityLabel="Page" debug />
      <View style={[styles.top, { top: safe.top }]} pointerEvents="box-none">
        <Txt v="caption" lines={2} color={ink} style={styles.note}>
          {note}
        </Txt>
      </View>
      {text === null ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.bar, { bottom: safe.bottom }]} contentContainerStyle={styles.row}>
          {Object.keys(TOOLS).map((t) => chip(t, t === tool, () => setTool(t)))}
          {chip(`compare ${compare}`, compare !== "off", () => setCompare((c) => (c === "off" ? "split" : c === "split" ? "hold" : "off")))}
          {chip(dark ? "light" : "dark", false, () => setDark((d) => !d))}
          {Object.entries(NEW).map(([name, make]) => chip(`+ ${name}`, false, () => add(make)))}
          {chip("swap page", swapped, swap)}
          {chip("fit", false, () => stage.current?.fit())}
          {chip("shot", false, () => {
            const t0 = Date.now();
            void stage.current?.snapshot().then(
              (s) => log({ shot: s, ms: Date.now() - t0 }),
              (e: unknown) => log({ shot: String(e) }),
            );
          })}
        </ScrollView>
      ) : (
        <View style={[styles.sheet, { height: insets.bottom, backgroundColor: dark ? "#1E2126" : "#FFFFFF" }]}>
          <TextInput value={text} onChangeText={type} autoFocus multiline style={[styles.input, { color: ink }]} />
          {chip("done", true, () => setText(null))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { position: "absolute", left: 0, right: 0, height: 48, paddingHorizontal: 16, justifyContent: "center" },
  note: { opacity: 0.7 },
  bar: { position: "absolute", left: 0, right: 0, height: 60 },
  row: { paddingHorizontal: 12, gap: 8, alignItems: "center" },
  chip: { height: 40, paddingHorizontal: 14, borderRadius: 20, justifyContent: "center", boxShadow: "0 1px 3px rgba(16,24,40,0.12)" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, padding: 12, gap: 8 },
  input: { fontSize: 17, minHeight: 64, textAlignVertical: "top" },
});
