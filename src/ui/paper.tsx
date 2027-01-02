/**
 * Paper, the signature element (spec › Document thumbnail): always-white sheets with the `paper` shadow,
 * true page aspect, a peeking second sheet for multi-page documents and skeleton text instead of a blank
 * page. Also the composed illustrations (empty states, onboarding hero, brand tile).
 */
import { semantic } from "@freedomscan/ui/tokens";
import { useState, type ReactNode } from "react";
import { Image, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { Text, View } from "./ground.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { camera, gradient, LIGHT_THEME, onBrand, onCamera, radius, textStyle, useTheme } from "./theme.ts";

/** A4 portrait (width / height). */
export const A4 = 1 / Math.SQRT2;
/** Paper ink is drawn with the light palette: paper never inverts. */
const INK = semantic.light;

const aspects = new Map<string, number>();
/** Remember a page's aspect (width / height) so thumbnails lay out right on the first frame. */
export function rememberAspect(uri: string, width: number, height: number): void {
  if (width > 0 && height > 0) aspects.set(uri, width / height);
}
export const knownAspect = (uri: string | null | undefined): number | undefined => (uri ? aspects.get(uri) : undefined);

/** Deterministic 0..1 values from a string (stable skeleton lines per document). */
export function seeded(seed: string, n: number): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    out.push(((h >>> 0) % 1000) / 1000);
  }
  return out;
}

/** Skeleton text: a heading bar and 3–6 lines of varying width. Never a blank sheet. */
export function PaperLines({ width, height, seed }: { width: number; height: number; seed: string }) {
  const r = seeded(seed || "paper", 8);
  const pad = Math.max(4, Math.round(width * 0.12));
  const bar = Math.max(2, Math.round(height * 0.035));
  const gap = Math.max(3, Math.round(height * 0.055));
  const count = 3 + Math.floor((r[0] ?? 0) * 4);
  const lines = Array.from({ length: count }, (_, i) => 0.55 + (r[i + 1] ?? 0.5) * 0.4);
  return (
    <View style={{ position: "absolute", left: pad, right: pad, top: pad, gap }}>
      <View style={{ height: bar * 1.6, width: `${48 + Math.round((r[7] ?? 0.5) * 22)}%`, borderRadius: bar, backgroundColor: INK.borderStrong }} />
      <View style={{ height: gap * 0.3 }} />
      {lines.map((w, i) => (
        <View key={i} style={{ height: bar, width: `${Math.round(w * 100)}%`, borderRadius: bar / 2, backgroundColor: INK.border }} />
      ))}
    </View>
  );
}

/**
 * One document thumbnail. Pass `width` (and optionally `maxHeight`): the sheet keeps the page's true
 * aspect once known (A4 until then).
 */
export function PaperThumb({
  uri,
  width,
  maxHeight,
  crop,
  sharp,
  aspect,
  pages = 1,
  seed = "",
  showCount,
  countLabel,
  dim = true,
  style,
  children,
}: {
  uri?: string | null;
  width: number;
  maxHeight?: number;
  /** A page longer than this keeps its width and shows its top: a receipt among papers would be a thread otherwise. */
  crop?: number;
  /** The same page with more pixels, laid over the thumbnail as soon as it is there. */
  sharp?: string | null;
  aspect?: number;
  pages?: number;
  seed?: string;
  showCount?: boolean;
  countLabel?: string;
  /** Dark mode dims thumbnails slightly (never the viewer). */
  dim?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const { c, shadow, fx, scheme } = useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  const [, force] = useState(0);
  const a = aspect ?? knownAspect(uri) ?? A4;
  let w = width;
  let h = w / a;
  if (maxHeight && h > maxHeight) {
    h = maxHeight;
    w = h * a;
  }
  w = Math.round(w);
  h = Math.round(h);
  const shown = crop ? Math.min(h, crop) : h;
  const showImage = Boolean(uri) && failed !== uri;
  const sheet = (extra?: StyleProp<ViewStyle>) => [{ width: w, height: shown, borderRadius: radius.paper, backgroundColor: c.paper, boxShadow: shadow.paper }, extra];
  return (
    <View style={[{ width: w + (pages > 1 ? 4 : 0), height: shown + (pages > 1 ? 4 : 0) }, style]}>
      {pages > 1 ? <View style={sheet({ position: "absolute", left: 4, top: 4, opacity: 0.75 })} /> : null}
      <View style={[sheet(), { overflow: "hidden" }]}>
        {showImage ? (
          <Image
            source={{ uri: uri as string }}
            style={{ width: w, height: h }}
            resizeMode="cover"
            onError={() => setFailed(uri ?? null)}
            onLoad={(e) => {
              const s = e.nativeEvent.source;
              if (!uri || aspect || !s?.width || !s?.height) return;
              if (!aspects.has(uri)) rememberAspect(uri, s.width, s.height);
              // Another thumbnail of the same page may have learnt the aspect first: re-render if ours is stale.
              if (Math.abs(a - s.width / s.height) > 0.01) force((n) => n + 1);
            }}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <PaperLines width={w} height={h} seed={seed} />
        )}
        {sharp && showImage ? <Image source={{ uri: sharp }} resizeMethod="resize" resizeMode="cover" fadeDuration={120} style={{ position: "absolute", left: 0, top: 0, width: w, height: h }} accessibilityIgnoresInvertColors /> : null}
        {dim && scheme === "dark" ? <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: fx.paperDim }} /> : null}
        {children}
      </View>
      {showCount && pages > 1 ? (
        <View style={{ position: "absolute", right: 8, bottom: 8, borderRadius: radius.full, backgroundColor: camera.hintPillBg, paddingHorizontal: 7, minHeight: 20, justifyContent: "center" }}>
          <Text style={[textStyle("label"), { color: onCamera, fontVariant: ["tabular-nums"], lineHeight: 16 }]}>{countLabel ?? String(pages)}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** The well a paper sits in on grid cards: `tray`, `md` radius, paper centred. */
export function Well({ children, height, style, selected }: { children: ReactNode; height: number; style?: StyleProp<ViewStyle>; selected?: boolean }) {
  const { c } = useTheme();
  return (
    <View
      style={[
        { height, borderRadius: radius.md, backgroundColor: c.tray, alignItems: "center", justifyContent: "center", overflow: "hidden" },
        style,
      ]}
    >
      {children}
      {/* Inside, because the card around it cuts off what stands out. */}
      {selected ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius.md, borderWidth: 2.5, borderColor: c.primary }]} /> : null}
    </View>
  );
}

/** Up to three small sheets fanned out (folder cards), each at its true aspect. */
export function PaperFan({ uris, seeds, width = 46, height = 64 }: { uris: (string | null)[]; seeds: string[]; width?: number; height?: number }) {
  const n = Math.min(3, Math.max(uris.length, seeds.length));
  const rot = n === 1 ? [0] : n === 2 ? [-6, 5] : [-9, 0, 8];
  const dx = n === 1 ? [0] : n === 2 ? [-14, 14] : [-26, 0, 26];
  return (
    <View style={{ width: width * 2.6, height: height + 12, alignItems: "center", justifyContent: "center" }}>
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={{ position: "absolute", transform: [{ translateX: dx[i] ?? 0 }, { translateY: i === 1 && n === 3 ? -4 : 0 }, { rotate: `${rot[i] ?? 0}deg` }] }}>
          {/* True aspect, fitted in a height × height box: portrait pages stay ≈ width wide, landscape cards lie flat. */}
          <PaperThumb uri={uris[i] ?? null} width={height} maxHeight={height} seed={seeds[i] ?? String(i)} />
        </View>
      ))}
    </View>
  );
}

/** Four scan-frame corners in `primary` around a box. */
export function ScanCorners({ width, height, color, arm = 14, thickness = 3, inset = -6 }: { width: number; height: number; color?: string; arm?: number; thickness?: number; inset?: number }) {
  const { c } = LIGHT_THEME;
  const col = color ?? c.primaryStrong;
  const s = { position: "absolute" as const, width: arm, height: arm, borderColor: col };
  const r = arm / 2.5;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: inset, top: inset, width: width - inset * 2, height: height - inset * 2 }}>
      <View style={[s, { top: 0, left: 0, borderTopWidth: thickness, borderLeftWidth: thickness, borderTopLeftRadius: r }]} />
      <View style={[s, { top: 0, right: 0, borderTopWidth: thickness, borderRightWidth: thickness, borderTopRightRadius: r }]} />
      <View style={[s, { bottom: 0, right: 0, borderBottomWidth: thickness, borderRightWidth: thickness, borderBottomRightRadius: r }]} />
      <View style={[s, { bottom: 0, left: 0, borderBottomWidth: thickness, borderLeftWidth: thickness, borderBottomLeftRadius: r }]} />
    </View>
  );
}

/** Empty-state illustration (spec › Empty states): two sheets at −6° / 4°, primary scan corners, a gradient accent. */
export function EmptyArt({ icon = "scan", size = 120 }: { icon?: IconName; size?: number }) {
  const { shadow } = useTheme();
  const k = size / 120;
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ position: "absolute", left: 14 * k, top: 26 * k, transform: [{ rotate: "-6deg" }] }}>
        <PaperThumb width={56 * k} aspect={56 / 74} seed="empty-back" dim={false} />
      </View>
      <View style={{ position: "absolute", left: 46 * k, top: 14 * k, transform: [{ rotate: "4deg" }] }}>
        <PaperThumb width={58 * k} aspect={58 / 78} seed="empty-front" dim={false} />
        <ScanCorners width={58 * k} height={78 * k} arm={13 * k} thickness={Math.max(2, 3 * k)} inset={-7 * k} />
      </View>
      <View
        style={{
          position: "absolute",
          left: 84 * k,
          top: 82 * k,
          width: 30 * k,
          height: 30 * k,
          borderRadius: 15 * k,
          backgroundImage: gradient.brandCss,
          alignItems: "center",
          justifyContent: "center",
          boxShadow: shadow.brand,
        }}
      >
        <Icon name={icon} size={16 * k} color={onBrand} />
      </View>
    </View>
  );
}

const TILE = require("../../assets/splash-icon.png") as number;

/** The brand tile (gradient rounded square + white mark), optionally with the brand glow. */
export function BrandTile({ size = 28, glow }: { size?: number; glow?: boolean }) {
  const { shadow } = useTheme();
  return (
    <View style={[{ width: size, height: size, borderRadius: size * 0.225 }, glow ? { boxShadow: shadow.brand } : null]}>
      <Image source={TILE} style={{ width: size, height: size }} accessibilityIgnoresInvertColors />
    </View>
  );
}

