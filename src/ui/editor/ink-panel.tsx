/** Signatures and stamps: the ones kept on this phone, and three ways to make a new one. */
import { defaultLayer, defaultTool, newId } from "@freedomscan/studio/create";
import type { ImageLayer, InkLayer, StageState } from "@freedomscan/studio/types";
import type { Quad } from "@freedomscan/imaging";
import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dropLayer, putLayer } from "../../lib/editor.ts";
import { fullFrameQuad } from "../../lib/image-ops.ts";
import { engine } from "../../native/engine/index.ts";
import { dropInk, inkUri, keepInk, useInk, type InkItem, type InkKind } from "../../native/ink-store.ts";
import { PageStage } from "../../native/stage.tsx";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { CropScreen } from "../capture/crop-screen.tsx";
import { ask } from "../ask.tsx";
import { DARK_BAR_H, DarkBarAction, DarkChip, DarkScreen, darkSurface, dimText } from "../dark.tsx";
import { toastError } from "../errors.ts";
import { Surface } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, IconButton, Segmented, Sheet, TextField, Toggle, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { camera, DARK_THEME, onCamera, radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { EditSlider, INK_COLORS, PanelHint, PanelRow, Swatches } from "./controls.tsx";
import { useFinger } from "./panels.tsx";
import type { Editor } from "./use-editor.ts";

const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** A saved signature or stamp as something to put on a page. */
export const inkLayer = (i: InkItem, color: string): ImageLayer => defaultLayer(i.kind, { asset: i.id, picture: i, ...(i.kind === "signature" ? { tint: color } : {}) });

const CARD_W = 92;
const CARD_H = 54;

export function InkPanel({ ed, kind, onDraw, onPhoto, onMake }: { ed: Editor; kind: InkKind; onDraw: () => void; onPhoto: () => void; onMake: () => void }) {
  const { t } = useApp();
  const items = useInk(kind);
  const [color, setColor] = usePref<string>("edit.signColor", INK_COLORS[1], isColor);
  const mine = (l: unknown): l is ImageLayer => (l as ImageLayer | null)?.kind === "image" && (l as ImageLayer).role === kind;
  const sel = mine(ed.selected) ? ed.selected : null;
  /** What "every page" and "date" are about: the chosen one, or the last one put on this page. */
  const last = sel ?? ed.page.layers.filter(mine).at(-1) ?? null;

  const add = (i: InkItem) => ed.place(inkLayer(i, color), { asset: { key: i.id, uri: inkUri(i) } });
  useFinger(ed, defaultTool("select"));
  const remove = (i: InkItem) =>
    ask(t("ed.ink.delete"), t("ed.ink.delete.d"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => dropInk(i.id) },
    ]);
  const date = () => {
    const at = last ? { cx: Math.min(880, last.cx), cy: last.cy + last.h / 2 + 30 } : {};
    ed.place(defaultLayer("date", { text: ed.info.date, color: kind === "signature" ? (last?.tint ?? color) : INK_COLORS[0], ...at }), last ? { here: true } : {});
  };
  const everyPage = () => {
    if (!last) return;
    ed.everywhere(last.id, () => newId(kind));
    toast(t("ed.onAll.done", { count: ed.total }), { tone: "success" });
  };
  /** One stamp across the right edges, up to six pages share it: a page then shows a part no other has. */
  const seam = async () => {
    if (!last) return;
    const uri = ed.page.assets[last.asset];
    if (!uri) return;
    try {
      const groups = Math.ceil(ed.total / 6);
      const per = Math.ceil(ed.total / groups);
      const cut = new Map<number, { uri: string; width: number; height: number }[]>();
      const keys = ed.keys;
      const parts = keys.map((_, i) => Math.min(per, ed.total - Math.floor(i / per) * per));
      for (const n of new Set(parts)) if (n > 1) cut.set(n, await engine.call("ink.slices", { uri, parts: n }));
      const stamp = newId("seam");
      // It was only put on the page to be used here.
      const spare = ed.isFresh(last.id) ? last.id : null;
      ed.change(
        (q) => {
          const p = spare ? dropLayer(q, spare) : q;
          const i = keys.indexOf(p.key);
          const n = parts[i] ?? 1;
          const slice = cut.get(n)?.[i % per];
          if (!slice) return p;
          const high = (1000 * p.image.height) / Math.max(1, p.image.width);
          const w = last.w / n;
          const layer: ImageLayer = { ...last, id: newId("stamp"), asset: `${stamp}-${n}-${i % per}`, w, h: last.h, rotation: 0, cx: 1000 - w / 2, cy: Math.min(high * 0.5, high - last.h / 2) };
          return putLayer(p, layer, { key: layer.asset, uri: slice.uri });
        },
        { all: true },
      );
      toast(t("ed.stamp.seam.done"), { tone: "success" });
    } catch (e) {
      toastError(t, e);
    }
  };

  return (
    <View>
      <PanelRow scroll style={{ gap: 10, paddingTop: 10, paddingBottom: 6 }}>
        <NewCard icon={kind === "signature" ? "sign" : "stamp"} label={t(kind === "signature" ? "ed.sign.draw" : "ed.stamp.make")} onPress={kind === "signature" ? onDraw : onMake} />
        <NewCard icon="camera" label={t("ed.sign.photo")} onPress={onPhoto} />
        {items.map((i, n) => (
          <Press ground="surface"
            key={i.id}
            accessibilityRole="button"
            accessibilityLabel={t(kind === "signature" ? "ed.sign.saved" : "ed.stamp.saved", { n: n + 1 })}
            accessibilityActions={[{ name: "longpress", label: t("common.delete") }]}
            onAccessibilityAction={() => remove(i)}
            onPress={() => add(i)}
            onLongPress={() => remove(i)}
            scaleOnAndroid
            ripple={false}
            style={{ width: kind === "signature" ? CARD_W : CARD_H + 8, height: CARD_H, borderRadius: 12, backgroundColor: "#FFFFFF", padding: 6 }}
          >
            <Image cachePolicy="memory" source={{ uri: inkUri(i) }} style={{ flex: 1 }} contentFit="contain" tintColor={kind === "signature" ? color : undefined} />
          </Press>
        ))}
      </PanelRow>
      {items.length === 0 && !last ? <PanelHint>{t("ed.ink.private")}</PanelHint> : null}
      {items.length > 0 || last ? (
        <PanelRow scroll>
          {kind === "signature" ? (
            <Swatches
              colors={INK_COLORS}
              value={last?.tint ?? color}
              onChange={(c) => {
                setColor(c);
                if (last) ed.patch(last.id, (l) => ({ ...l, tint: c }) as ImageLayer);
              }}
            />
          ) : last ? (
            <View style={{ width: 190 }}>
              <EditSlider icon="opacity" label={t("ed.opacity")} min={30} max={100} value={Math.round((last.opacity ?? 1) * 100)} onChange={(v) => ed.patch(last.id, (l) => ({ ...l, opacity: v / 100 }), `opacity:${last.id}`)} onDone={ed.settle} />
            </View>
          ) : null}
          <DarkChip icon="calendar" label={t("ed.date")} onPress={date} />
          {ed.total > 1 ? <DarkChip icon="pages" label={t("ed.onAll")} disabled={!last} onPress={everyPage} /> : null}
          {ed.total > 1 && kind === "stamp" ? <DarkChip icon="split" label={t("ed.stamp.seam")} disabled={!last} onPress={() => void seam()} /> : null}
        </PanelRow>
      ) : null}
    </View>
  );
}

function NewCard({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ width: CARD_W, height: CARD_H, borderRadius: 12, backgroundColor: darkSurface, alignItems: "center", justifyContent: "center", gap: 3, paddingHorizontal: 5, overflow: "hidden" }}>
      <Icon name={icon} size={21} color={DARK_THEME.c.primaryText} />
      <Txt v="label" color={onCamera} lines={1} fit style={{ fontSize: 12, letterSpacing: 0 }}>
        {label}
      </Txt>
    </Press>
  );
}

// ---------------------------------------------------------------------------------------------
// Writing a signature
// ---------------------------------------------------------------------------------------------

/** A sheet to sign on. Its ink is kept as a see-through picture. */
export function SignaturePad({ onClose, onDone }: { onClose: () => void; onDone: (i: InkItem) => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const [paper, setPaper] = useState<{ uri: string; width: number; height: number } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [ink, setInk] = useState<InkLayer | null>(null);
  const [steps, setSteps] = useState<(InkLayer | null)[]>([]);
  const [aside, setAside] = useState(false);
  const [busy, setBusy] = useState(false);
  const c = DARK_THEME.c;

  // Sideways the whole screen is the sheet; else it is as wide as the screen and not much higher than a signature.
  const width = box ? Math.round(box.w - 32) : 0;
  const height = box ? Math.round(aside ? box.h - 32 : Math.min(box.h - 32, width * 0.86)) : 0;
  useEffect(() => {
    if (!width) return;
    let open = true;
    engine.call("ink.paper", { width, height }).then(
      (r) => open && setPaper(r),
      (e: unknown) => open && toastError(t, e),
    );
    return () => {
      open = false;
    };
  }, [width, height]);

  const state: StageState | null = useMemo(
    () =>
      paper
        ? {
            image: paper,
            layers: ink ? [ink] : [],
            selected: null,
            tool: { tool: "pen", color: "#111827", width: aside ? 13 : 9 },
            assets: {},
            insets: { top: 0, right: 0, bottom: 0, left: 0 },
            theme: { background: camera.background, accent: c.primary, handle: "#FFFFFF" },
            page: { title: "", page: 1, pages: 1, date: "" },
          }
        : null,
    [paper, ink, aside],
  );
  const use = async () => {
    if (!ink || busy) return;
    setBusy(true);
    try {
      onDone(await keepInk("signature", await engine.call("ink.picture", { strokes: ink.strokes, turn: aside ? 270 : 0 })));
    } catch (e) {
      setBusy(false);
      toastError(t, e);
    }
  };
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 30, backgroundColor: camera.background, paddingTop: insets.top }]} accessibilityViewIsModal>
      <View style={{ height: DARK_BAR_H, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}>
        <IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={onClose} />
        <Txt v="headline" center color={onCamera} style={{ flex: 1, fontSize: 16 }}>
          {t("ed.pad.title")}
        </Txt>
        <DarkBarAction label={t("ed.pad.use")} disabled={!ink || busy} onPress={() => void use()} />
      </View>
      <View style={{ flex: 1 }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {state ? (
          <PageStage
            state={state}
            accessibilityLabel={t("ed.pad.title")}
            onEvent={(e) => {
              if (e.type !== "layers") return;
              const next = e.layers.find((l): l is InkLayer => l.kind === "ink") ?? null;
              setSteps((s) => [...s, ink]);
              setInk(next);
            }}
            style={{ flex: 1 }}
          />
        ) : null}
        {paper ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
            <View style={{ width, height, alignItems: "center", justifyContent: "center" }}>
              {aside ? (
                <View style={{ position: "absolute", left: "30%", top: 40, bottom: 40, width: 1.5, backgroundColor: "#CDD5C8" }} />
              ) : (
                <View style={{ position: "absolute", left: 32, right: 32, top: "70%", height: 1.5, backgroundColor: "#CDD5C8" }} />
              )}
              {ink ? null : (
                <Txt v="callout" color="#6A7565" style={aside ? { transform: [{ rotate: "90deg" }] } : undefined}>
                  {t("ed.pad.hint")}
                </Txt>
              )}
            </View>
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 10, paddingVertical: 10, paddingBottom: Math.max(insets.bottom, 12) + 6 }}>
        <DarkChip
          icon="undo"
          label={t("ed.undo")}
          disabled={steps.length === 0}
          onPress={() => {
            setInk(steps.at(-1) ?? null);
            setSteps((s) => s.slice(0, -1));
          }}
        />
        <DarkChip
          icon="trash"
          label={t("ed.pad.clear")}
          disabled={!ink}
          onPress={() => {
            setSteps((s) => [...s, ink]);
            setInk(null);
          }}
        />
        <DarkChip
          icon="rotate"
          label={t("ed.pad.turn")}
          selected={aside}
          onPress={() => {
            setAside(!aside);
            setInk(null);
            setSteps([]);
          }}
        />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// From a photo of paper
// ---------------------------------------------------------------------------------------------

export function InkFromPhoto({ kind, photo, onClose, onDone }: { kind: InkKind; photo: { uri: string; width: number; height: number }; onClose: () => void; onDone: (i: InkItem) => void }) {
  const { t } = useApp();
  const working = useRef(false);
  const whole = useMemo(() => {
    // The middle of the photo: a signature seldom fills it.
    const { width: w, height: h } = photo;
    return [
      { x: w * 0.12, y: h * 0.3 },
      { x: w * 0.88, y: h * 0.3 },
      { x: w * 0.88, y: h * 0.7 },
      { x: w * 0.12, y: h * 0.7 },
    ] as unknown as Quad;
  }, [photo]);
  const take = async (quad: Quad) => {
    if (working.current) return;
    working.current = true;
    try {
      const part = quad.map((p) => ({ x: p.x / photo.width, y: p.y / photo.height })) as unknown as Quad;
      const r = await engine.call("ink.extract", { uri: photo.uri, kind, quad: part });
      if (r) onDone(await keepInk(kind, r));
      else toast(t(kind === "signature" ? "ed.photo.none.sign" : "ed.photo.none.stamp"));
    } catch (e) {
      toastError(t, e);
    } finally {
      working.current = false;
    }
  };
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 30, backgroundColor: camera.background }]} accessibilityViewIsModal>
      <DarkScreen>
        <CropScreen
          photo={photo}
          initial={{ quad: whole, rotation: 0 }}
          detect={async () => ({ quad: fullFrameQuad(photo.width, photo.height), detected: true })}
          plain
          hint={t(kind === "signature" ? "ed.photo.sign" : "ed.photo.stamp")}
          onClose={onClose}
          onDone={(v) => void take(v.quad)}
        />
      </DarkScreen>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Stamps made of words
// ---------------------------------------------------------------------------------------------

const STAMP_COLORS = ["#D1281C", "#1F4FD8", "#0E7A4F", "#111827"] as const;
type Look = "box" | "date" | "name";

export function StampMaker({ visible, date, onClose, onDone }: { visible: boolean; date: string; onClose: () => void; onDone: (i: InkItem) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [look, setLook] = useState<Look>("box");
  const [text, setText] = useState("");
  const [name, setName] = usePref<string>("edit.sealName", "");
  const [color, setColor] = useState<string>(STAMP_COLORS[0]);
  const [solid, setSolid] = useState(false);
  const [made, setMade] = useState<{ uri: string; width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const words = look === "name" ? name : text || t(look === "date" ? "ed.mk.s5" : "ed.mk.s1");

  // The newest words win.
  useEffect(() => {
    if (!visible) return;
    if (!words.trim()) {
      setMade(null);
      return;
    }
    let open = true;
    const id = setTimeout(() => {
      engine.call("ink.words", { look, text: words, date, color, solid }).then(
        (r) => open && setMade(r),
        () => open && setMade(null),
      );
    }, 160);
    return () => {
      open = false;
      clearTimeout(id);
    };
  }, [visible, look, words, date, color, solid]);

  const add = async () => {
    if (!made || busy) return;
    setBusy(true);
    try {
      onDone(await keepInk("stamp", made));
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ed.mk.title")} closeLabel={t("common.close")} footer={<Button title={t("ed.mk.add")} icon="stamp" disabled={!made} loading={busy} onPress={() => void add()} />}>
      <View style={{ gap: 14, paddingBottom: 6 }}>
        <Surface style={{ height: 150, borderRadius: radius.lg, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", padding: 14 }}>
          {made ? <Image cachePolicy="memory" source={{ uri: made.uri }} style={{ width: "100%", height: "100%" }} contentFit="contain" /> : <Icon name="stamp" size={40} color="#CDD5C8" />}
        </Surface>
        <Segmented<Look>
          value={look}
          onChange={setLook}
          options={[
            { value: "box", label: t("ed.mk.box") },
            { value: "date", label: t("ed.mk.date") },
            { value: "name", label: t("ed.mk.name") },
          ]}
        />
        <TextField label={t("ed.mk.text")} value={look === "name" ? name : text} onChangeText={look === "name" ? setName : setText} placeholder={look === "name" ? t("ed.mk.name.place") : t(look === "date" ? "ed.mk.s5" : "ed.mk.s1")} maxLength={look === "name" ? 12 : 16} />
        {look === "box" ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {(["s1", "s2", "s3", "s4", "s5"] as const).map((k) => (
              <DarkChip key={k} label={t(`ed.mk.${k}`)} selected={words === t(`ed.mk.${k}`)} onPress={() => setText(t(`ed.mk.${k}`))} />
            ))}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Swatches colors={STAMP_COLORS} value={color} onChange={setColor} style={{ marginLeft: -6 }} />
          {look === "name" ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Txt v="subhead" color={c.textSecondary}>
                {t("ed.mk.solid")}
              </Txt>
              <Toggle value={solid} onChange={setSolid} label={t("ed.mk.solid")} />
            </View>
          ) : null}
        </View>
        <Txt v="footnote" color={dimText}>
          {t("ed.mk.note")}
        </Txt>
      </View>
    </Sheet>
  );
}
