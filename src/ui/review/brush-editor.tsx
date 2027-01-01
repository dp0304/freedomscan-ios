/**
 * Exam › Touch up (補擦 / 還原): paint over leftover marks to erase them, or over printed text the
 * cleaner took away to bring it back (@freedomscan/imaging `applyBrush`). Each stroke re-renders
 * the blank page preview; strokes are kept with the page and replayed at full resolution.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Modal, PanResponder, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { unrotateNorm, type NormStroke, type Rotation } from "../../lib/pipeline/plan.ts";
import { DarkBarAction, DarkScreen, DarkTool, DarkTopBar } from "../dark.tsx";
import { ActivityIndicator, Surface } from "../ground.tsx";
import { IconButton, Segmented, Txt } from "../kit.tsx";
import { alpha, camera, DARK_THEME, onCamera, radius } from "../theme.ts";

/** Brush radius on screen (dp). */
const BRUSH = 11;

type Pt = { x: number; y: number };
export type Picture = { uri: string; width: number; height: number };

/**
 * `image` is the blank page as shown (turned by `rotation`); `render` draws it again with the
 * strokes (review: the session page; tools: the cleaned library page).
 */
export function BrushEditor({
  visible,
  image: start,
  strokes: initial,
  rotation,
  render: draw,
  t,
  title,
  hint,
  clearLabel,
  restore = true,
  onClose,
  onDone,
}: {
  visible: boolean;
  image: Picture | null;
  strokes: NormStroke[];
  rotation: Rotation;
  render: (strokes: NormStroke[]) => Promise<Picture>;
  t: (key: string, params?: Record<string, string | number>) => string;
  /** Other words than those for exams, and whether there is something to bring back. */
  title?: string;
  hint?: string;
  clearLabel?: string;
  restore?: boolean;
  onClose: () => void;
  onDone: (strokes: NormStroke[]) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: sw, height: sh } = useWindowDimensions();
  const [strokes, setStrokes] = useState<NormStroke[]>(initial);
  const [action, setAction] = useState<NormStroke["action"]>("erase");
  const [image, setImage] = useState<Picture | null>(start);
  const [live, setLive] = useState<Pt[]>([]);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!visible) return;
    setStrokes(initial);
    setLive([]);
    setImage(start);
  }, [visible]);

  const boxW = sw - 32;
  const boxH = Math.max(240, sh - insets.top - insets.bottom - 56 - 190);
  const iw = image?.width || 1;
  const ih = image?.height || 1;
  const scale = Math.min(boxW / iw, boxH / ih);
  const dw = Math.round(iw * scale);
  const dh = Math.round(ih * scale);

  const render = async (next: NormStroke[]) => {
    const n = ++seq.current;
    setBusy(true);
    try {
      const r = await draw(next);
      if (n === seq.current) setImage(r);
    } finally {
      if (n === seq.current) {
        setBusy(false);
        setLive([]);
      }
    }
  };

  const geometry = useRef({ dw, dh, action, strokes, rotation });
  geometry.current = { dw, dh, action, strokes, rotation };
  const points = useRef<Pt[]>([]);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          points.current = [{ x: e.nativeEvent.locationX, y: e.nativeEvent.locationY }];
          setLive(points.current);
        },
        onPanResponderMove: (e) => {
          const p = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
          const last = points.current[points.current.length - 1];
          if (last && Math.hypot(p.x - last.x, p.y - last.y) < 4) return;
          points.current = [...points.current, p];
          setLive(points.current);
        },
        onPanResponderRelease: () => {
          const g = geometry.current;
          if (points.current.length === 0 || g.dw <= 0 || g.dh <= 0) return;
          const turned = g.rotation === 90 || g.rotation === 270;
          const stroke: NormStroke = {
            points: points.current.map((p) =>
              unrotateNorm({ x: Math.min(1, Math.max(0, p.x / g.dw)), y: Math.min(1, Math.max(0, p.y / g.dh)) }, g.rotation),
            ),
            radius: BRUSH / (turned ? g.dh : g.dw),
            action: g.action,
          };
          const next = [...g.strokes, stroke];
          setStrokes(next);
          void render(next);
        },
      }),
    [],
  );

  const dc = DARK_THEME.c;
  const ink = action === "erase" ? camera.frameLocked : dc.warning;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <DarkScreen>
        <DarkTopBar
          title={title ?? t("m.exam.brush")}
          left={<IconButton tone="onDark" icon="close" label={t("common.cancel")} onPress={onClose} />}
          right={<DarkBarAction label={t("common.done")} disabled={busy} onPress={() => onDone(strokes)} />}
        />
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
          <Surface style={{ width: dw, height: dh, borderRadius: radius.paper, backgroundColor: dc.paper, overflow: "hidden" }} {...responder.panHandlers}>
            {image ? <Image source={{ uri: image.uri }} style={{ width: dw, height: dh }} resizeMode="stretch" accessibilityIgnoresInvertColors /> : null}
            {live.map((p, i) => (
              <View
                key={i}
                pointerEvents="none"
                style={{ position: "absolute", left: p.x - BRUSH, top: p.y - BRUSH, width: BRUSH * 2, height: BRUSH * 2, borderRadius: BRUSH, backgroundColor: alpha(ink, 0.35) }}
              />
            ))}
            {busy ? (
              <View pointerEvents="none" style={{ position: "absolute", right: 10, top: 10, backgroundColor: camera.hintPillBg, borderRadius: radius.full, padding: 8 }}>
                <ActivityIndicator color={onCamera} />
              </View>
            ) : null}
          </Surface>
          <Txt v="footnote" color={alpha(onCamera, 0.72)} center style={{ paddingHorizontal: 32 }}>
            {hint ?? t("m.exam.brushHint")}
          </Txt>
        </View>
        <View style={{ paddingHorizontal: 20, gap: 12, paddingBottom: Math.max(insets.bottom, 12) + 8 }}>
          {restore ? (
            <Segmented<NormStroke["action"]>
              value={action}
              onChange={setAction}
              options={[
                { value: "erase", label: t("m.exam.erase") },
                { value: "restore", label: t("m.exam.restore") },
              ]}
            />
          ) : null}
          <View style={{ flexDirection: "row", justifyContent: "center", gap: 12 }}>
            <DarkTool
              icon="restore"
              label={t("common.undo")}
              disabled={strokes.length === 0 || busy}
              onPress={() => {
                const next = strokes.slice(0, -1);
                setStrokes(next);
                void render(next);
              }}
            />
            <DarkTool
              icon="trash"
              label={clearLabel ?? t("m.exam.clearStrokes")}
              disabled={strokes.length === 0 || busy}
              onPress={() => {
                setStrokes([]);
                void render([]);
              }}
            />
          </View>
        </View>
      </DarkScreen>
    </Modal>
  );
}
