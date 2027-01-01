/** A piece of a page, large enough to read, with places marked on it. */
import type { Box } from "@freedomscan/schema";
import { Image } from "expo-image";
import type { ReactNode } from "react";
import { View } from "react-native";
import type { PageState } from "../native/docs.ts";
import { usePageUri } from "../state/docs.ts";
import { cropAround } from "../lib/ai/crop.ts";
import { Surface } from "./ground.tsx";
import { PaperLines } from "./paper.tsx";
import { alpha, LIGHT_THEME, radius, useTheme } from "./theme.ts";

export type MarkTone = "accent" | "good" | "bad" | "warn";

export function useMarkColor(): (tone: MarkTone) => string {
  // The marks stand on paper, which is white in either mode.
  const { c } = LIGHT_THEME;
  return (tone) => (tone === "good" ? c.success : tone === "bad" ? c.danger : tone === "warn" ? c.warning : c.primary);
}

/** How far the paper grows over the picture. */
const EDGE = 13;

/** A piece of a page ends in the middle of the line above and of the line below: paper grows over those two, or it looks torn off. Under the marks. */
export function SoftEdges({ top, bottom }: { /** Whether the page goes on there. */ top: boolean; bottom: boolean }) {
  const { c } = useTheme();
  const fade = (to: string) => ({ height: EDGE, backgroundImage: `linear-gradient(${to}, ${c.paper} 15%, ${alpha(c.paper, 0)} 100%)` });
  return (
    <>
      {top ? <View pointerEvents="none" style={[{ position: "absolute", left: 0, right: 0, top: 0 }, fade("to bottom")]} /> : null}
      {bottom ? <View pointerEvents="none" style={[{ position: "absolute", left: 0, right: 0, bottom: 0 }, fade("to top")]} /> : null}
    </>
  );
}

/** `boxes` are what is shown and marked; the surroundings come along so that people know where they are. */
export function PageCrop({
  docId,
  page,
  uri: given,
  boxes,
  marks = boxes,
  tone = "accent",
  width,
  maxHeight = 190,
  minWide = 0.5,
  from,
  overlay,
  label,
}: {
  docId: string;
  page: Pick<PageState, "key" | "width" | "height"> & Partial<PageState>;
  /** Instead of the page's own picture. */
  uri?: string | null;
  boxes: readonly Box[];
  /** Highlighted places, if not all of `boxes`. */
  marks?: readonly Box[];
  tone?: MarkTone;
  width: number;
  maxHeight?: number;
  /** At least this share of the page's width is shown. */
  minWide?: number;
  /** The edge of the page the piece stays at, as long as `boxes` fit: where lines begin. */
  from?: "left" | "right";
  overlay?: (toView: (b: Box) => { left: number; top: number; width: number; height: number }) => ReactNode;
  label?: string;
}) {
  const { c } = useTheme();
  const own = usePageUri(docId, given === undefined ? (page as PageState) : undefined, "image");
  const uri = given === undefined ? own : given;
  const color = useMarkColor()(tone);
  const v = cropAround(boxes, { aspect: page.width / Math.max(1, page.height), width, maxHeight, minWide, from });
  const toView = (b: Box) => ({ left: b[0] * v.w - v.x, top: b[1] * v.h - v.y, width: (b[2] - b[0]) * v.w, height: (b[3] - b[1]) * v.h });
  return (
    <Surface accessible={!!label} accessibilityRole={label ? "image" : undefined} accessibilityLabel={label} style={{ width, height: v.height, borderRadius: radius.md, overflow: "hidden", backgroundColor: c.paper }}>
      {uri ? <Image cachePolicy="memory" source={{ uri }} style={{ position: "absolute", left: -v.x, top: -v.y, width: v.w, height: v.h }} contentFit="fill" transition={120} /> : <PaperLines width={width} height={v.height} seed={page.key} />}
      <SoftEdges top={v.y > 1} bottom={v.y + v.height < v.h - 1} />
      {marks.map((b, i) => {
        const r = toView(b);
        return <View key={i} style={{ position: "absolute", left: r.left - 3, top: r.top - 2, width: r.width + 6, height: r.height + 4, borderRadius: 4, backgroundColor: alpha(color, 0.2), borderBottomWidth: 2, borderBottomColor: color }} />;
      })}
      {overlay?.(toView)}
    </Surface>
  );
}
