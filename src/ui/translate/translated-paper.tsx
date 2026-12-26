/** A page with the other language where its text was. A finger resting on it shows the original. */
import { hue } from "@freedomscan/ui/tokens";
import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import Animated, { FadeInDown, FadeOutDown, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { linesAt, pieceAt, type Corner } from "../../lib/translate/page.ts";
import type { PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { usePageUri } from "../../state/docs.ts";
import { IconButton, Txt } from "../kit.tsx";
import { isReducedMotion } from "../motion.ts";
import { alpha, radius, useTheme } from "../theme.ts";
import { ZoomPaper } from "../zoom.tsx";
import type { Sheet, Translated } from "./use-translation.ts";

const outline = (quads: readonly (readonly Corner[])[], w: number, h: number): string => quads.map((q) => `M${q.map(([x, y]) => `${(x * w).toFixed(1)} ${(y * h).toFixed(1)}`).join("L")}Z`).join("");

export function TranslatedPaper({
  docId,
  page,
  sheet,
  done,
  active,
  width,
  height,
  original,
  onOriginal,
  chosen,
  onChoose,
  onZoomed,
  label,
}: {
  docId: string;
  page: PageState;
  sheet: Sheet | null | undefined;
  done: Translated | undefined;
  active: boolean;
  width: number;
  height: number;
  /** Shows what was printed. */
  original: boolean;
  onOriginal: (on: boolean) => void;
  /** Id of a piece. */
  chosen: string | null;
  onChoose: (id: string | null) => void;
  onZoomed: (z: boolean) => void;
  label: string;
}) {
  const uri = usePageUri(docId, page, "image");
  const thumb = usePageUri(docId, page, "thumb");
  const aspect = page.width / Math.max(1, page.height);
  const picture = done?.picture?.uri ?? null;
  const [loaded, setLoaded] = useState<string | null>(null);
  const on = useSharedValue(0);
  const visible = picture !== null && loaded === picture && !original;
  useEffect(() => {
    on.value = withTiming(visible ? 1 : 0, { duration: isReducedMotion() ? 0 : original || loaded === null ? 90 : 260 });
  }, [visible]);
  const fade = useAnimatedStyle(() => ({ opacity: on.value }));

  // What already has its words, until the page is set.
  const known = useMemo(() => (sheet && done && !picture ? sheet.pieces.filter((p) => done.texts[p.id] !== undefined && done.texts[p.id] !== p.text).flatMap((p) => linesAt(sheet.ocr.layout, p)) : []), [sheet, done?.texts, picture]);
  const mark = chosen ? done?.places.find((p) => p.id === chosen) : undefined;
  return (
    <ZoomPaper
      uri={uri}
      placeholder={thumb}
      aspect={aspect}
      width={width}
      height={height}
      pad={{ top: 6, right: 16, bottom: 14, left: 16 }}
      seed={page.key}
      resetKey={active}
      onZoomed={onZoomed}
      onTapAt={(x, y) => onChoose(picture && done ? pieceAt(done.places, x, y, aspect, 0.03) : null)}
      onTap={() => onChoose(null)}
      onHold={picture ? onOriginal : undefined}
      accessibilityLabel={label}
      overlay={(box) => (
        <>
          {picture ? (
            <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: box.w, height: box.h }, fade]}>
              <Image cachePolicy="memory" source={{ uri: picture }} contentFit="fill" transition={0} allowDownscaling={false} onLoad={() => setLoaded(picture)} style={{ width: box.w, height: box.h }} accessibilityIgnoresInvertColors />
            </Animated.View>
          ) : null}
          {known.length > 0 || (mark && visible) ? (
            <Svg pointerEvents="none" width={box.w} height={box.h} style={{ position: "absolute", left: 0, top: 0 }}>
              {known.length > 0 ? <Path d={outline(known, box.w, box.h)} fill={alpha(hue.cobalt.main, 0.13)} /> : null}
              {mark && visible ? <Path d={outline([mark.quad], box.w, box.h)} fill={alpha(hue.cobalt.main, 0.12)} stroke={alpha(hue.cobalt.main, 0.7)} strokeWidth={1} strokeLinejoin="round" /> : null}
            </Svg>
          ) : null}
        </>
      )}
    />
  );
}

/** One sentence of the page, large enough to show it to somebody: hear it, copy it. */
export function PieceCard({ text, source, onSpeak, onCopy, onClose }: { text: string; source: string; onSpeak?: () => void; onCopy: () => void; onClose: () => void }) {
  const { t } = useApp();
  const { c, shadow, scheme } = useTheme();
  const still = isReducedMotion();
  return (
    <Animated.View
      entering={still ? undefined : FadeInDown.duration(200)}
      exiting={still ? undefined : FadeOutDown.duration(130)}
      accessibilityLiveRegion="polite"
      style={{ position: "absolute", left: 12, right: 12, bottom: 10, borderRadius: radius.card, backgroundColor: c.elevated, boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.08)" : shadow.md, paddingTop: 14, paddingBottom: 4, paddingLeft: 16, paddingRight: 4 }}
    >
      <View style={{ paddingRight: 12, gap: 4 }}>
        <Txt v="headline" lines={6} selectable style={{ fontWeight: "500" }}>
          {text}
        </Txt>
        <Txt v="footnote" color={c.textSecondary} lines={3}>
          {source}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", marginLeft: -10, marginTop: 2 }}>
        {onSpeak ? <IconButton icon="speak" label={t("rd.listen")} size={48} color={c.primary} onPress={onSpeak} /> : null}
        <IconButton icon="copy" label={t("rd.copy.some")} size={48} color={c.primary} onPress={onCopy} />
        <View style={{ flex: 1 }} />
        <IconButton icon="close" label={t("common.close")} size={48} color={c.textTertiary} onPress={onClose} />
      </View>
    </Animated.View>
  );
}
