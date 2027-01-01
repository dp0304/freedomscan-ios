/**
 * Work that takes a moment: a bar that never jumps back, a full screen stage where finished pages
 * land on a pile (import), and a card over the current screen (tools).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Modal, StyleSheet, View } from "react-native";
import type { ToolId } from "../lib/tools.ts";
import { ArtIcon } from "./art.tsx";
import { Surface } from "./ground.tsx";
import { Hatch } from "./hatch.tsx";
import { Button, Txt } from "./kit.tsx";
import { duration, ease, useReducedMotion } from "./motion.ts";
import { PaperThumb } from "./paper.tsx";
import { alpha, radius, useTheme } from "./theme.ts";

/** `value` 0..1, or null when there is nothing to count: a light runs along the bar. */
export function ProgressBar({ value, width, height = 6 }: { value: number | null; width: number; height?: number }) {
  const { c, fx } = useTheme();
  const reduced = useReducedMotion();
  const fill = useRef(new Animated.Value(value ?? 0)).current;
  const run = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (value === null) return;
    Animated.timing(fill, { toValue: Math.max(0, Math.min(1, value)), duration: reduced ? 0 : duration.panel, easing: ease, useNativeDriver: true }).start();
  }, [value, reduced]);
  useEffect(() => {
    if (value !== null || reduced) return;
    const loop = Animated.loop(Animated.timing(run, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    run.setValue(0);
    loop.start();
    return () => loop.stop();
  }, [value === null, reduced]);
  const seg = width * 0.4;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={value === null ? undefined : { min: 0, max: 100, now: Math.round(value * 100) }}
      style={{ width, height, borderRadius: height / 2, backgroundColor: c.bgSecondary, overflow: "hidden" }}
    >
      <Hatch />
      {value === null ? (
        <Animated.View
          style={{ width: seg, height, borderRadius: height / 2, backgroundImage: fx.done, transform: [{ translateX: reduced ? (width - seg) / 2 : run.interpolate({ inputRange: [0, 1], outputRange: [-seg, width] }) }] }}
        />
      ) : (
        <Animated.View
          style={{ width, height, borderRadius: height / 2, backgroundImage: fx.done, transform: [{ translateX: fill.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] }) }] }}
        />
      )}
    </View>
  );
}

const PILE = [-7, 4, -3, 8, -5];

/** One sheet landing on the pile. */
function Landing({ uri, index }: { uri: string | null; index: number }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (!reduced) Animated.spring(v, { toValue: 1, useNativeDriver: true, damping: 16, stiffness: 140, mass: 0.9 }).start();
  }, []);
  const turn = PILE[index % PILE.length]!;
  return (
    <Animated.View
      style={{
        position: "absolute",
        opacity: v.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
        transform: [
          { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-110, 0] }) },
          { rotate: v.interpolate({ inputRange: [0, 1], outputRange: [`${turn * 3}deg`, `${turn}deg`] }) },
          { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1.12, 1] }) },
        ],
      }}
    >
      <PaperThumb uri={uri} width={150} maxHeight={200} seed={`pile${index}`} />
    </Animated.View>
  );
}

/** Whole screen while files come in: the finished pages pile up above the bar. */
export function WorkStage({
  art,
  papers,
  title,
  detail,
  value,
  children,
}: {
  art: ToolId;
  /** Thumbnails of the pages that are done, oldest first. */
  papers: (string | null)[];
  title: string;
  detail?: string;
  value: number | null;
  children?: ReactNode;
}) {
  const { c, scheme } = useTheme();
  const from = Math.max(0, papers.length - 5);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, gap: 28 }}>
      <View style={{ width: 280, height: 280, alignItems: "center", justifyContent: "center" }}>
        <View style={{ position: "absolute", width: 280, height: 280, borderRadius: 140, backgroundImage: `radial-gradient(circle at center, ${alpha(c.accent, scheme === "dark" ? 0.16 : 0.22)} 0%, transparent 68%)` }} />
        {papers.length === 0 ? <ArtIcon name={art} size={96} /> : papers.slice(from).map((uri, i) => <Landing key={from + i} uri={uri} index={from + i} />)}
      </View>
      <View style={{ alignItems: "center", gap: 14, alignSelf: "stretch" }}>
        <View style={{ alignItems: "center", gap: 4 }} accessibilityLiveRegion="polite">
          <Txt v="title" center style={{ fontSize: 20 }}>
            {title}
          </Txt>
          {detail ? (
            <Txt v="secondary" color={c.textSecondary} center tabular>
              {detail}
            </Txt>
          ) : null}
        </View>
        <ProgressBar value={value} width={220} />
      </View>
      {children}
    </View>
  );
}

/** A card over the screen while a tool works. Shown only when the work takes longer than a blink. */
export function BusyOverlay({ visible, art, title, detail, value = null, cancelLabel, onCancel }: { visible: boolean; art?: ToolId; title: string; detail?: string; value?: number | null; cancelLabel?: string; onCancel?: () => void }) {
  const { c, shadow } = useTheme();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!visible) {
      setShown(false);
      return;
    }
    const id = setTimeout(() => setShown(true), 250);
    return () => clearTimeout(id);
  }, [visible]);
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => onCancel?.()}>
      <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", backgroundColor: shown ? c.overlay : "transparent" }]}>
        {shown ? (
          <Surface accessibilityViewIsModal accessibilityLiveRegion="polite" style={{ width: 288, borderRadius: radius.xl, backgroundColor: c.elevated, boxShadow: shadow.lg, padding: 24, paddingBottom: onCancel ? 12 : 24, alignItems: "center", gap: 16 }}>
            {art ? <ArtIcon name={art} size={60} /> : null}
            <View style={{ gap: 4, alignItems: "center" }}>
              <Txt v="headline" center>
                {title}
              </Txt>
              {detail ? (
                <Txt v="footnote" color={c.textSecondary} center tabular>
                  {detail}
                </Txt>
              ) : null}
            </View>
            <ProgressBar value={value} width={240} />
            {onCancel && cancelLabel ? <Button kind="text" size="sm" title={cancelLabel} onPress={onCancel} /> : null}
          </Surface>
        ) : null}
      </View>
    </Modal>
  );
}
