/**
 * The options of the page editor's tools. Each panel says what a finger does while it is open
 * (`useFinger`) and changes the selected layer when it is one of its own.
 */
import { defaultLayer, defaultTool } from "@freedomscan/studio/create";
import type { FontKey, MarginLayer, PageCorner, ShapeLayer, ShapeName, StageTool, TextLayer, WatermarkLayer } from "@freedomscan/studio/types";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Keyboard, ScrollView, View, type TextInputInstance } from "react-native";
import { WATERMARK_PRESETS } from "../../lib/copies.ts";
import { freeCorner, marginOf, watermarkOf, withMargin, withWatermark, type MarginKind } from "../../lib/editor.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { DarkChip, DarkSwitch, darkSurface, dimText, type DarkAction } from "../dark.tsx";
import { TextSheet } from "../edit-sheets.tsx";
import { Surface, Text, TextInput } from "../ground.tsx";
import { useGrowing } from "../growing.ts";
import { Icon, type IconName } from "../icons.tsx";
import { BAR_LABEL, Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { alpha, camera, DARK_THEME, isIOS, onCamera, textStyle } from "../theme.ts";
import { EditSlider, GlyphButton, GlyphChoice, INK_COLORS, MARK_COLORS, MARKER_COLORS, PanelHint, PanelRow, PEN_COLORS, Swatches } from "./controls.tsx";
import { FindPrivate } from "./find-private.tsx";
import type { Editor } from "./use-editor.ts";

/** Tools of the editor, in the order of the rail. */
export type EditTool = "sign" | "text" | "erase" | "lines" | "redact" | "pen" | "stamp" | "watermark" | "fill" | "shape" | "margin";

export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
export const within = (min: number, max: number) => (v: unknown): v is number => typeof v === "number" && v >= min && v <= max;
export const oneOf =
  <T extends string>(...all: readonly T[]) =>
  (v: unknown): v is T =>
    (all as readonly unknown[]).includes(v);

/** What a finger does while this panel is open. */
export function useFinger(ed: Editor, tool: StageTool): void {
  const key = JSON.stringify(tool);
  useEffect(() => ed.setTool(tool), [key]);
}

const SELECT = defaultTool("select");
/** Every tap on an empty place counts: field after field. */
const PLACE: StageTool = { tool: "select", place: true };

/** All tools in one row that scrolls. */
export function ToolRail({ tools, value, onPick }: { tools: readonly (DarkAction & { id: EditTool })[]; value: EditTool; onPick: (t: EditTool) => void }) {
  const c = DARK_THEME.c;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const width = 68;
  const at = tools.findIndex((x) => x.id === value);
  const wide = useRef(0);
  useEffect(() => {
    if (at < 0 || wide.current === 0) return;
    scroll.current?.scrollTo({ x: Math.max(0, 8 + at * width - (wide.current - width) / 2), animated: true });
  }, [at]);
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      onLayout={(e) => {
        const first = wide.current === 0;
        wide.current = e.nativeEvent.layout.width;
        if (first && at > 3) scroll.current?.scrollTo({ x: Math.max(0, 8 + at * width - (wide.current - width) / 2), animated: false });
      }}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: "center", paddingHorizontal: 8, height: 62, alignItems: "center" }}
    >
      {tools.map((a) => {
        const on = a.id === value;
        return (
          <Press
            key={a.id}
            accessibilityRole="tab"
            accessibilityLabel={a.label}
            accessibilityState={{ selected: on }}
            onPress={() => onPick(a.id)}
            ripple={false}
            scaleOnAndroid
            style={{ width, height: 56, alignItems: "center", justifyContent: "center", gap: 3 }}
          >
            <Surface on={on ? "surface" : undefined} collapsable={false} style={{ width: 52, height: 28, borderRadius: 14, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: on ? c.primarySubtleStrong : "transparent" }}>
              <Icon name={a.icon} size={22} color={on ? c.primaryText : onCamera} />
            </Surface>
            <Text numberOfLines={1} maxFontSizeMultiplier={BAR_LABEL} adjustsFontSizeToFit minimumFontScale={0.75} style={[textStyle("label"), { fontSize: 11.5, lineHeight: 16, letterSpacing: 0, color: on ? c.primaryText : alpha(onCamera, 0.78), fontWeight: on ? "600" : "500" }]}>
              {a.label}
            </Text>
          </Press>
        );
      })}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

const TEXT_COLORS = ["#101828", "#12329B", "#E5484D", "#FFFFFF"] as const;
/** Fonts every phone of the platform has with Chinese characters. */
const FONTS: readonly FontKey[] = isIOS ? ["sans", "serif", "kai", "hand", "mono"] : ["sans", "serif", "mono"];

/** New text looks like the last one. */
function useTextLook() {
  const [color, setColor] = usePref<string>("edit.textColor", TEXT_COLORS[0], isColor);
  const [font, setFont] = usePref<string>("edit.textFont", "sans", (v): v is string => (FONTS as readonly unknown[]).includes(v));
  const [size, setSize] = usePref<number>("edit.textSize", 28, within(10, 120));
  const [bold, setBold] = usePref<boolean>("edit.textBold", false);
  return { color, setColor, font: font as FontKey, setFont, size, setSize, bold, setBold };
}

/** `form`: the words stand on a form, the next tap goes on with the next field. */
export function TextPanel({ ed, form }: { ed: Editor; form?: boolean }) {
  const { t } = useApp();
  const look = useTextLook();
  useFinger(ed, form ? PLACE : SELECT);
  const l = ed.selected?.kind === "text" ? ed.selected : null;
  if (!l)
    return (
      <PanelRow style={{ minHeight: 60 }}>
        <DarkChip icon="plus" label={t("ed.text.add")} selected onPress={() => ed.place(defaultLayer("text", { text: "", color: look.color, font: look.font, size: look.size, weight: look.bold ? 700 : 400 }))} />
        <Txt v="footnote" color={dimText} style={{ flex: 1 }}>
          {t("ed.text.hint")}
        </Txt>
      </PanelRow>
    );
  const patch = (set: Partial<TextLayer>, tag?: string) => ed.patch(l.id, (x) => ({ ...x, ...set }) as TextLayer, tag);
  return (
    <View>
      <PanelRow scroll>
        <DarkChip icon="edit" label={t("ed.text.edit")} onPress={() => ed.type(l.id)} />
        {FONTS.map((f) => (
          <DarkChip
            key={f}
            label={t(`ed.font.${f}`)}
            selected={l.font === f}
            onPress={() => {
              look.setFont(f);
              patch({ font: f });
            }}
          />
        ))}
        <GlyphButton
          icon="bold"
          label={t("ed.bold")}
          on={l.weight === 700}
          onPress={() => {
            look.setBold(l.weight !== 700);
            patch({ weight: l.weight === 700 ? 400 : 700 });
          }}
        />
        <GlyphButton icon="italic" label={t("ed.italic")} on={Boolean(l.italic)} onPress={() => patch({ italic: !l.italic })} />
        <GlyphButton icon="underline" label={t("ed.underline")} on={Boolean(l.underline)} onPress={() => patch({ underline: !l.underline })} />
        <GlyphChoice<TextLayer["align"]>
          value={l.align}
          onChange={(align) => patch({ align })}
          options={[
            { value: "left", icon: "alignLeft", label: t("ed.align.left") },
            { value: "center", icon: "alignCenter", label: t("ed.align.center") },
            { value: "right", icon: "alignRight", label: t("ed.align.right") },
          ]}
        />
        <GlyphButton icon="vertical" label={t("ed.vertical")} on={Boolean(l.vertical)} onPress={() => patch({ vertical: !l.vertical, wrap: false })} />
        <DarkChip label={t("ed.cover")} selected={Boolean(l.background)} onPress={() => patch({ background: l.background ? null : "#FFFFFF" })} />
      </PanelRow>
      <PanelRow>
        <Swatches
          colors={TEXT_COLORS}
          value={l.color}
          style={{ marginLeft: -6 }}
          onChange={(color) => {
            look.setColor(color);
            patch({ color });
          }}
        />
        {l.role === "cell" ? (
          <EditSlider icon="gridLines" label={t("ed.gap")} min={0} max={250} value={Math.round((l.letterSpacing ?? 0) * 100)} onChange={(v) => patch({ letterSpacing: v / 100 }, `gap:${l.id}`)} onDone={ed.settle} />
        ) : (
          <EditSlider
            icon="textSize"
            label={t("ed.size")}
            min={10}
            max={90}
            value={Math.round(Math.min(90, l.size))}
            onChange={(size) => patch({ size }, `size:${l.id}`)}
            onDone={() => {
              look.setSize(l.size);
              ed.settle();
            }}
          />
        )}
      </PanelRow>
    </View>
  );
}

/** Stands on the keyboard while words are typed; the page shows them as they come. */
export function TypeBar({ ed, bottom, onHeight }: { ed: Editor; bottom: number; onHeight: (h: number) => void }) {
  const { t } = useApp();
  const look = useTextLook();
  const c = DARK_THEME.c;
  const lines = useGrowing(44, 118);
  const input = useRef<TextInputInstance>(null);
  const l = ed.typing;
  const id = l?.id;
  const done = () => {
    Keyboard.dismiss();
    ed.type(null);
  };
  // Android's back button takes the keyboard away: that ends typing too.
  const latest = useRef(ed);
  latest.current = ed;
  useEffect(() => {
    const focus = setTimeout(() => input.current?.focus(), 60);
    const sub = Keyboard.addListener("keyboardDidHide", () => latest.current.type(null));
    return () => {
      clearTimeout(focus);
      sub.remove();
    };
  }, [id]);
  if (!l) return null;
  const patch = (set: Partial<TextLayer>, tag?: string) => ed.patch(l.id, (x) => ({ ...x, ...set }) as TextLayer, tag);
  const grow = (by: number) => {
    const size = Math.max(10, Math.min(120, Math.round(l.size * by)));
    look.setSize(size);
    patch({ size }, `size:${l.id}`);
  };
  return (
    <View onLayout={(e) => onHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", left: 0, right: 0, bottom, backgroundColor: camera.panel, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 6, paddingBottom: 8 }}>
      <PanelRow scroll style={{ gap: 6 }}>
        <Swatches
          colors={TEXT_COLORS}
          more={false}
          value={l.color}
          style={{ marginLeft: -6 }}
          onChange={(color) => {
            look.setColor(color);
            patch({ color });
          }}
        />
        <GlyphButton icon="minus" label={`${t("ed.size")} −`} onPress={() => grow(1 / 1.15)} />
        <GlyphButton icon="plus" label={`${t("ed.size")} +`} onPress={() => grow(1.15)} />
        <GlyphButton
          icon="bold"
          label={t("ed.bold")}
          on={l.weight === 700}
          onPress={() => {
            look.setBold(l.weight !== 700);
            patch({ weight: l.weight === 700 ? 400 : 700 });
          }}
        />
        {FONTS.length > 1
          ? FONTS.map((f) => (
              <DarkChip
                key={f}
                label={t(`ed.font.${f}`)}
                selected={l.font === f}
                onPress={() => {
                  look.setFont(f);
                  patch({ font: f });
                }}
              />
            ))
          : null}
      </PanelRow>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 4 }}>
        <TextInput
          ref={input}
          value={l.text}
          onChangeText={ed.words}
          multiline
          onContentSizeChange={lines.onContentSizeChange}
          placeholder={t("ed.text.type")}
          placeholderTextColor={alpha(onCamera, 0.45)}
          accessibilityLabel={t("ed.text")}
          selectionColor={c.primary}
          cursorColor={c.primary}
          keyboardAppearance="dark"
          style={[textStyle("body"), { flex: 1, ...lines.height, borderRadius: 14, backgroundColor: darkSurface, color: onCamera, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, lineHeight: undefined, textAlignVertical: "center" }]}
        />
        <Press accessibilityRole="button" accessibilityLabel={t("common.done")} onPress={done} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          <Icon name="check" size={24} color={c.onAccent} />
        </Press>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Pen, marker, eraser
// ---------------------------------------------------------------------------------------------

export function PenPanel({ ed }: { ed: Editor }) {
  const { t } = useApp();
  const [kind, setKind] = useState<"pen" | "marker" | "eraser">("pen");
  const [pen, setPen] = usePref<string>("edit.penColor", PEN_COLORS[0], isColor);
  const [penWidth, setPenWidth] = usePref<number>("edit.penWidth", 4.5, within(1, 20));
  const [marker, setMarker] = usePref<string>("edit.markerColor", MARKER_COLORS[0], isColor);
  const [markerWidth, setMarkerWidth] = usePref<number>("edit.markerWidth", 26, within(8, 80));
  const [eraser, setEraser] = usePref<number>("edit.eraserWidth", 34, within(8, 120));
  useFinger(ed, kind === "pen" ? { tool: "pen", color: pen, width: penWidth } : kind === "marker" ? { tool: "marker", color: marker, width: markerWidth } : { tool: "eraser", width: eraser });
  const range = kind === "pen" ? { min: 1.5, max: 14, step: 0.5, value: penWidth, set: setPenWidth } : kind === "marker" ? { min: 12, max: 60, step: 1, value: markerWidth, set: setMarkerWidth } : { min: 12, max: 100, step: 2, value: eraser, set: setEraser };
  return (
    <View>
      <PanelRow>
        <GlyphChoice
          value={kind}
          onChange={setKind}
          options={[
            { value: "pen", icon: "pen", label: t("ed.pen.pen") },
            { value: "marker", icon: "marker", label: t("ed.pen.marker") },
            { value: "eraser", icon: "eraser", label: t("ed.pen.eraser") },
          ]}
        />
        <EditSlider key={kind} icon="shapeLine" label={t("ed.width")} min={range.min} max={range.max} step={range.step} value={range.value} onChange={range.set} />
      </PanelRow>
      <PanelRow scroll>
        {kind === "eraser" ? (
          <Txt v="footnote" color={dimText}>
            {t("ed.pen.eraser.d")}
          </Txt>
        ) : kind === "pen" ? (
          <Swatches colors={PEN_COLORS} value={pen} onChange={setPen} style={{ marginLeft: -6 }} />
        ) : (
          <Swatches colors={MARKER_COLORS} value={marker} onChange={setMarker} style={{ marginLeft: -6 }} />
        )}
      </PanelRow>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------

type DrawShape = "rect" | "oval" | "line" | "arrow" | "highlight" | "underline" | "strikeout";
const SHAPES: readonly { value: DrawShape; icon: IconName }[] = [
  { value: "rect", icon: "shapeRect" },
  { value: "oval", icon: "shapeOval" },
  { value: "arrow", icon: "arrow" },
  { value: "line", icon: "shapeLine" },
  { value: "highlight", icon: "marker" },
  { value: "underline", icon: "underline" },
  { value: "strikeout", icon: "strike" },
];

export function ShapePanel({ ed }: { ed: Editor }) {
  const { t } = useApp();
  const [shape, setShape] = usePref<string>("edit.shape", "rect", oneOf(...SHAPES.map((s) => s.value)));
  const [color, setColor] = usePref<string>("edit.shapeColor", "#E5484D", isColor);
  const [width, setWidth] = usePref<number>("edit.shapeWidth", 5, within(1, 24));
  const [glow, setGlow] = usePref<string>("edit.markerColor", MARKER_COLORS[0], isColor);
  const lit = shape === "highlight";
  useFinger(ed, { tool: "shape", shape: shape as ShapeName, stroke: lit ? null : color, strokeWidth: lit ? 0 : width, fill: lit ? glow : null });
  const l = ed.selected?.kind === "shape" && SHAPES.some((s) => s.value === (ed.selected as ShapeLayer).shape) ? (ed.selected as ShapeLayer) : null;
  const litNow = l ? l.shape === "highlight" : lit;
  const patch = (set: Partial<ShapeLayer>, tag?: string) => l && ed.patch(l.id, (x) => ({ ...x, ...set }) as ShapeLayer, tag);
  return (
    <View>
      <PanelRow scroll>
        <GlyphChoice<string>
          value={l?.shape ?? shape}
          onChange={(v) => {
            setShape(v);
            ed.select(null);
          }}
          options={SHAPES.map((s) => ({ ...s, label: t(`ed.s.${s.value}`) }))}
        />
      </PanelRow>
      <PanelRow>
        <Swatches
          colors={litNow ? MARKER_COLORS.slice(0, 4) : PEN_COLORS.slice(0, 4)}
          value={l ? (litNow ? l.fill : l.stroke) : litNow ? glow : color}
          style={{ marginLeft: -6 }}
          onChange={(v) => {
            if (litNow) setGlow(v);
            else setColor(v);
            patch(litNow ? { fill: v } : { stroke: v });
          }}
        />
        {litNow ? null : (
          <EditSlider
            icon="shapeLine"
            label={t("ed.width")}
            min={2}
            max={18}
            value={l?.strokeWidth ?? width}
            onChange={(v) => {
              setWidth(v);
              patch({ strokeWidth: v }, `width:${l?.id}`);
            }}
            onDone={ed.settle}
          />
        )}
      </PanelRow>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------------------------

export type FillKind = "check" | "cross" | "dot" | "text" | "date" | "cell";
const FILLS: readonly { value: FillKind; icon: IconName }[] = [
  { value: "check", icon: "check" },
  { value: "cross", icon: "crossMark" },
  { value: "dot", icon: "dot" },
  { value: "text", icon: "textSize" },
  { value: "date", icon: "calendar" },
  { value: "cell", icon: "gridLines" },
];

export function FillPanel({ ed, kind, onKind }: { ed: Editor; kind: FillKind; onKind: (k: FillKind) => void }) {
  const { t } = useApp();
  const [color, setColor] = usePref<string>("edit.fillColor", INK_COLORS[1], isColor);
  const mark = kind === "check" || kind === "cross" || kind === "dot";
  // Marks are the canvas' own shapes; words go where the page is tapped (`fillAt`).
  useFinger(ed, mark ? { ...(defaultTool(kind) as Extract<StageTool, { tool: "shape" }>), stroke: color } : PLACE);
  const l = ed.selected?.kind === "shape" ? (ed.selected as ShapeLayer) : null;
  return (
    <View>
      <PanelRow scroll>
        <GlyphChoice<FillKind>
          value={kind}
          onChange={(k) => {
            ed.select(null);
            onKind(k);
          }}
          options={FILLS.map((f) => ({ ...f, label: t(f.value === "check" || f.value === "cross" || f.value === "dot" ? `ed.s.${f.value}` : `ed.fill.${f.value}`) }))}
        />
        <Swatches
          colors={INK_COLORS}
          more={false}
          value={l?.stroke ?? color}
          onChange={(v) => {
            setColor(v);
            if (l) ed.patch(l.id, (x) => ({ ...x, stroke: v }) as ShapeLayer);
          }}
        />
      </PanelRow>
      <PanelHint>{t(`ed.fill.hint.${kind}`)}</PanelHint>
    </View>
  );
}

/** What a tap on the form puts there. The baseline sits a little below the finger's middle. */
export function fillAt(ed: Editor, kind: FillKind, x: number, y: number, color: string): void {
  if (kind === "check" || kind === "cross" || kind === "dot") return;
  const text = kind === "date" ? ed.info.date : "";
  const l = defaultLayer(kind, { text, color });
  // Text starts at the finger, not around it.
  ed.place({ ...l, cx: x + l.w / 2, cy: y }, { here: true });
}

// ---------------------------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------------------------

type Fields = ComponentProps<typeof FindPrivate>["fields"];
type Cover = "redact" | "white" | "mosaic";
const COVER: Record<Cover, Pick<ShapeLayer, "shape" | "fill" | "strokeWidth">> = {
  redact: { shape: "redact", fill: "#111111", strokeWidth: 0 },
  white: { shape: "redact", fill: "#FFFFFF", strokeWidth: 0 },
  mosaic: { shape: "mosaic", fill: null, strokeWidth: 0 },
};

export function RedactPanel({ ed, fields }: { ed: Editor; fields: Fields }) {
  const { t } = useApp();
  const [kind, setKind] = usePref<string>("edit.cover", "redact", oneOf("redact", "white", "mosaic"));
  useFinger(ed, { tool: "shape", stroke: null, ...COVER[kind as Cover] });
  const l = ed.selected?.kind === "shape" && (ed.selected.shape === "redact" || ed.selected.shape === "mosaic") ? ed.selected : null;
  const now: Cover = l ? (l.shape === "mosaic" ? "mosaic" : l.fill?.toUpperCase() === "#FFFFFF" ? "white" : "redact") : (kind as Cover);
  return (
    <View>
      <PanelRow scroll>
        <DarkSwitch<Cover>
          value={now}
          onChange={(k) => {
            setKind(k);
            if (l) ed.patch(l.id, (x) => ({ ...x, ...COVER[k] }) as ShapeLayer);
          }}
          options={(["redact", "white", "mosaic"] as const).map((k) => ({ value: k, label: t(`ed.r.${k}`) }))}
        />
        <FindPrivate ed={ed} fields={fields} style={COVER[now]} />
      </PanelRow>
      <PanelHint>{t("ed.r.hint")}</PanelHint>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Watermark
// ---------------------------------------------------------------------------------------------

type Dial = "opacity" | "size" | "rotation" | "gap";
const DIALS: Record<Dial, { min: number; max: number; get: (w: WatermarkLayer) => number; set: (v: number) => Partial<WatermarkLayer>; format: (v: number) => string; label: string }> = {
  opacity: { min: 5, max: 70, get: (w) => Math.round((w.opacity ?? 0.14) * 100), set: (v) => ({ opacity: v / 100 }), format: (v) => `${v}%`, label: "ed.opacity" },
  size: { min: 16, max: 140, get: (w) => Math.round(w.size), set: (v) => ({ size: v }), format: (v) => `${v}`, label: "ed.size" },
  rotation: { min: -90, max: 90, get: (w) => Math.round(w.rotation), set: (v) => ({ rotation: v }), format: (v) => `${v}°`, label: "ed.angle" },
  gap: { min: 20, max: 300, get: (w) => Math.round(w.gapX), set: (v) => ({ gapX: v, gapY: Math.round(v * 0.82) }), format: (v) => `${v}`, label: "ed.gap" },
};

export function WatermarkPanel({ ed }: { ed: Editor }) {
  const { t } = useApp();
  const [all, setAll] = usePref<boolean>("edit.markAll", true);
  const [own, setOwn] = usePref<string>("edit.markText", "");
  const [writing, setWriting] = useState(false);
  const [dial, setDial] = useState<Dial>("opacity");
  useFinger(ed, SELECT);
  const w = watermarkOf(ed.page);
  /** All pages get the same one, whatever they had. */
  const put = (set: Partial<WatermarkLayer>, tag?: string) => {
    const base = w ?? defaultLayer("watermark", { text: "" });
    ed.change((p) => withWatermark(p, { ...base, ...set }), { all, ...(tag ? { tag } : {}) });
  };
  const presets = [...new Set([...(own ? [own] : []), ...WATERMARK_PRESETS.map((k) => t(k)), t("ed.w.copy"), t("ed.w.secret"), t("ed.w.sample")])];
  const d = DIALS[dial];
  const scope = (next: boolean) => {
    setAll(next);
    if (!w) return;
    ed.change((p) => (p.key === ed.page.key ? p : withWatermark(p, next ? w : null)), { all: true });
  };
  return (
    <View>
      <PanelRow scroll>
        <DarkChip icon="edit" label={t("ed.w.own")} onPress={() => setWriting(true)} />
        {presets.map((s) => (
          <DarkChip key={s} label={s} selected={w?.text === s} onPress={() => (w?.text === s ? ed.change((p) => withWatermark(p, null), { all }) : put({ text: s }))} />
        ))}
      </PanelRow>
      {w ? (
        <>
          <PanelRow>
            <GlyphChoice<Dial>
              value={dial}
              onChange={setDial}
              options={[
                { value: "opacity", icon: "opacity", label: t("ed.opacity") },
                { value: "size", icon: "textSize", label: t("ed.size") },
                { value: "rotation", icon: "rotate", label: t("ed.angle") },
                ...(w.mode === "tile" ? [{ value: "gap" as const, icon: "gridLines" as const, label: t("ed.gap") }] : []),
              ]}
            />
            <EditSlider key={dial} label={t(d.label)} min={d.min} max={d.max} value={d.get(w)} format={d.format} onChange={(v) => put(d.set(v), `wm:${dial}`)} onDone={ed.settle} />
          </PanelRow>
          <PanelRow scroll>
            <Swatches colors={MARK_COLORS} value={w.color} onChange={(color) => put({ color })} style={{ marginLeft: -6 }} />
            <DarkChip label={t("ed.w.once")} selected={w.mode === "single"} onPress={() => put(w.mode === "single" ? { mode: "tile", size: Math.min(w.size, 40) } : { mode: "single", size: Math.max(w.size, 90) })} />
            {ed.total > 1 ? <Scope all={all} onChange={scope} /> : null}
            <DarkChip icon="trash" label={t("ed.w.remove")} onPress={() => ed.change((p) => withWatermark(p, null), { all })} />
          </PanelRow>
        </>
      ) : (
        <PanelHint>{t("ed.w.hint")}</PanelHint>
      )}
      <TextSheet
        visible={writing}
        title={t("ed.w.title")}
        initial={w?.text ?? own}
        placeholder={t("ed.w.place")}
        onClose={() => setWriting(false)}
        onSave={(s) => {
          setWriting(false);
          setOwn(s);
          put({ text: s });
        }}
      />
    </View>
  );
}

function Scope({ all, onChange }: { all: boolean; onChange: (all: boolean) => void }) {
  const { t } = useApp();
  return (
    <DarkSwitch
      value={all ? "all" : "this"}
      onChange={(v) => onChange(v === "all")}
      options={[
        { value: "all", label: t("ed.all") },
        { value: "this", label: t("ed.this") },
      ]}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Titles, page numbers, dates
// ---------------------------------------------------------------------------------------------

const MARGINS: Record<MarginKind, { text: string; at: PageCorner; size: number; weight: 400 | 700; color: string }> = {
  title: { text: "{title}", at: "top-center", size: 24, weight: 700, color: "#101828" },
  number: { text: "{page} / {pages}", at: "bottom-center", size: 17, weight: 400, color: "#667085" },
  date: { text: "{date}", at: "top-right", size: 17, weight: 400, color: "#667085" },
};
const KINDS = ["title", "number", "date"] as const;

export function MarginPanel({ ed }: { ed: Editor }) {
  const { t } = useApp();
  const [all, setAll] = usePref<boolean>("edit.marginAll", true);
  const [placing, setPlacing] = useState<MarginKind | null>(null);
  const [writing, setWriting] = useState(false);
  useFinger(ed, SELECT);
  const on = KINDS.map((k) => ({ kind: k, l: marginOf(ed.page, k) })).filter((x): x is { kind: MarginKind; l: MarginLayer } => x.l !== null);
  const toggle = (k: MarginKind) => {
    const had = marginOf(ed.page, k);
    const m = MARGINS[k];
    const at = freeCorner(ed.page, m.at);
    ed.change((p) => withMargin(p, k, had ? null : defaultLayer("margin", { ...m, at })), { all });
  };
  const patch = (k: MarginKind, set: Partial<MarginLayer>) =>
    ed.change(
      (p) => {
        const l = marginOf(p, k);
        return l ? withMargin(p, k, { ...l, ...set }) : p;
      },
      { all },
    );
  const scope = (next: boolean) => {
    setAll(next);
    if (on.length === 0) return;
    ed.change((p) => (p.key === ed.page.key ? p : KINDS.reduce((q, k) => withMargin(q, k, next ? marginOf(ed.page, k) : null), p)), { all: true });
  };
  const title = on.find((x) => x.kind === "title")?.l;
  return (
    <View>
      <PanelRow scroll>
        {KINDS.map((k) => (
          <DarkChip key={k} icon={k === "title" ? "pageTitle" : k === "number" ? "numbers" : "calendar"} label={t(`ed.m.${k}`)} selected={on.some((x) => x.kind === k)} onPress={() => toggle(k)} />
        ))}
        {ed.total > 1 ? <Scope all={all} onChange={scope} /> : null}
      </PanelRow>
      {on.length === 0 ? (
        <PanelHint>{t("ed.m.hint")}</PanelHint>
      ) : (
        <PanelRow scroll>
          {title ? <DarkChip icon="edit" label={t("ed.m.words")} onPress={() => setWriting(true)} /> : null}
          {on.map(({ kind, l }) => (
            <DarkChip key={kind} label={`${t(`ed.m.${kind}`)}: ${t(`ed.at.${l.at}`)}`} menu onPress={() => setPlacing(kind)} />
          ))}
        </PanelRow>
      )}
      <PlaceSheet
        visible={placing !== null}
        title={placing ? t(`ed.m.${placing}`) : ""}
        value={placing ? (marginOf(ed.page, placing)?.at ?? null) : null}
        taken={on.filter((x) => x.kind !== placing).map((x) => x.l.at)}
        onClose={() => setPlacing(null)}
        onPick={(at) => {
          if (placing) patch(placing, { at });
          setPlacing(null);
        }}
      />
      <TextSheet
        visible={writing}
        title={t("ed.m.title")}
        initial={title ? title.text.replace("{title}", ed.info.title) : ed.info.title}
        onClose={() => setWriting(false)}
        onSave={(s) => {
          setWriting(false);
          patch("title", { text: s === ed.info.title ? "{title}" : s });
        }}
      />
    </View>
  );
}

const PLACES: readonly PageCorner[] = ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"];

/** Six small pages, each with its line where the text would stand. */
function PlaceSheet({ visible, title, value, taken, onPick, onClose }: { visible: boolean; title: string; value: PageCorner | null; taken: readonly PageCorner[]; onPick: (at: PageCorner) => void; onClose: () => void }) {
  const { t } = useApp();
  const c = DARK_THEME.c;
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 14, paddingBottom: 10 }}>
        {PLACES.map((at) => {
          const on = at === value;
          const off = taken.includes(at);
          return (
            <Press key={at} accessibilityRole="radio" accessibilityLabel={t(`ed.at.${at}`)} accessibilityState={{ checked: on, disabled: off }} disabled={off} onPress={() => onPick(at)} ripple={false} scaleOnAndroid style={{ width: "33.33%", alignItems: "center", gap: 7, opacity: off ? 0.35 : 1 }}>
              <Surface style={{ width: 66, height: 88, borderRadius: 8, backgroundColor: "#FFFFFF", borderWidth: 3, borderColor: on ? c.primary : "transparent", padding: 6, justifyContent: at.startsWith("top") ? "flex-start" : "flex-end", alignItems: at.endsWith("left") ? "flex-start" : at.endsWith("right") ? "flex-end" : "center" }}>
                <View style={{ width: 20, height: 5, borderRadius: 2.5, backgroundColor: "#4E8A1E" }} />
                <View pointerEvents="none" style={{ position: "absolute", left: 9, right: 9, top: 22, gap: 6 }}>
                  {[1, 1, 0.7, 1, 0.5].map((w, i) => (
                    <View key={i} style={{ width: `${w * 100}%`, height: 3, borderRadius: 1.5, backgroundColor: "#D9DFD5" }} />
                  ))}
                </View>
              </Surface>
              <Txt v="footnote" color={on ? c.primaryText : onCamera} weight={on ? "600" : undefined}>
                {t(`ed.at.${at}`)}
              </Txt>
            </Press>
          );
        })}
      </View>
    </Sheet>
  );
}
