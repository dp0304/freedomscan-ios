/** Pieces the comparison's screens share: a paper's name and day, a page of it, a place cut out of it, and the sentence of a change. */
import type { HueName } from "@freedomscan/ui/tokens";
import { StyleSheet, View } from "react-native";
import { sentenceOf, startOf, type Kind, type Side } from "../../lib/differ.ts";
import { keepArrow, keepWhole } from "../../lib/even-lines.ts";
import type { Change } from "@freedomscan/core/compare";
import type { Paper } from "../../native/differ.ts";
import { useApp } from "../../state/app.tsx";
import { cameIn } from "../doc-row.tsx";
import { Surface, Text } from "../ground.tsx";
import type { IconName } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { PageCrop } from "../page-crop.tsx";
import { PaperThumb } from "../paper.tsx";
import { LIGHT_THEME, radius, useTheme } from "../theme.ts";
import { ScanLight } from "../tamper/spots.tsx";
import { useMarks } from "../words/marks.ts";
import { usePicture } from "./use-differ.ts";

export type Papers = Record<Side, Paper>;

export const KIND_LOOK: Record<Kind, { icon: IconName; hue: HueName }> = {
  amount: { icon: "money", hue: "amber" },
  date: { icon: "calendar", hue: "cobalt" },
  number: { icon: "numbers", hue: "violet" },
  tick: { icon: "checkCircle", hue: "teal" },
  stamp: { icon: "stamp", hue: "coral" },
  text: { icon: "text", hue: "sky" },
};
export const NUMBERING_LOOK = { icon: "numbers", hue: "ink" } as const satisfies { icon: IconName; hue: HueName };

/** Paper is white in both themes: what is drawn on it keeps the colours made for light ground. */
export const SIDE_COLOR: Record<Side, string> = { a: LIGHT_THEME.c.danger, b: LIGHT_THEME.c.success };

/**
 * "第 3 版 · 昨天 14:05", "目前的版本", or the day a document came in. `two`: both are the same document. `kept`: for a
 * report that is read next week, when "today" and "the current version" say something else.
 */
export function useWhen(kept = false): (p: Paper, two: boolean) => string {
  const { t, i18n } = useApp();
  return (p, two) => {
    const version = (number: number) => t("di.version", { number });
    if (p.ref.version !== undefined) return `${version(p.ref.version)} · ${kept ? i18n.stamp(p.at) : i18n.moment(p.at)}`;
    if (two) return kept ? version(p.doc.versionNumber) : t("df.now");
    return kept ? i18n.stamp(p.at) : cameIn(i18n, p.at);
  };
}

/** "金額 2 · 日期 1 · 數字 13": broken between two of them only. */
export function useKinds(): (list: { of: Kind; count: number }[]) => string {
  const { t, i18n } = useApp();
  return (list) => list.map((k) => keepWhole(`${t(`df.of.${k.of}`)} ${i18n.number(k.count)}`)).join(" · ");
}

/** The first page. `light`: it is being looked at. `bare`: without the number of its pages. */
export function Cover({ paper, width, maxHeight, light, bare }: { paper: Paper; width: number; maxHeight: number; light?: boolean; bare?: boolean }) {
  const { c } = useTheme();
  const page = paper.state.pages[0];
  const uri = usePicture(paper, page, "thumb");
  const aspect = page ? page.width / Math.max(1, page.height) : undefined;
  const w = Math.round(Math.min(width, maxHeight * (aspect ?? Math.SQRT1_2)));
  return (
    <PaperThumb uri={uri} width={width} maxHeight={maxHeight} aspect={aspect} pages={paper.state.pages.length} seed={paper.doc.id} showCount={!bare} countLabel={String(paper.state.pages.length)}>
      {light ? <ScanLight w={w} h={Math.round(w / (aspect ?? Math.SQRT1_2))} color={c.primary} /> : null}
    </PaperThumb>
  );
}

/** What was there and what is there now, in the words around them. */
export function Sentence({ change, lines }: { change: Change; lines?: number }) {
  const { c } = useTheme();
  const { gone, fresh } = useMarks();
  const rows = sentenceOf(change);
  return (
    <View style={{ gap: 6 }}>
      {rows.map((row, i) => (
        <Txt key={i} v="callout" color={c.textSecondary} lines={lines}>
          {row.map((p, n) =>
            p.role === "around" ? (
              keepArrow(p.text)
            ) : (
              <Text key={n} style={p.role === "old" ? gone : fresh}>
                {p.text}
              </Text>
            ),
          )}
        </Txt>
      ))}
    </View>
  );
}

/** Where the words stand on one of the papers, or where they are missing. */
export function Cut({ paper, side, change, width, maxHeight = 124 }: { paper: Paper; side: Side; change: Change; width: number; maxHeight?: number }) {
  const { c } = useTheme();
  const { t } = useApp();
  const first = change[side].places[0];
  const page = first ? paper.state.pages[first.page - 1] : undefined;
  const uri = usePicture(paper, page);
  if (!first || !page) return null;
  const boxes = change[side].places.filter((p) => p.page === first.page).map((p) => p.box);
  const empty = change[side].text === "";
  const other = SIDE_COLOR[side === "a" ? "b" : "a"];
  return (
    <Surface style={{ width, flexDirection: "row", borderRadius: radius.sm, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong, backgroundColor: c.paper }}>
      <View style={{ width: BAR, backgroundColor: SIDE_COLOR[side] }} />
      <PageCrop
        docId={paper.doc.id}
        page={page}
        uri={uri}
        boxes={boxes}
        marks={empty ? [] : boxes}
        tone={side === "a" ? "bad" : "good"}
        width={width - BAR}
        maxHeight={maxHeight}
        minWide={0.62}
        from={startOf(change, side)}
        label={`${t(`df.${side}`)}, ${t("df.at", { page: first.page })}`}
        overlay={empty ? (toView) => boxes.map((b, i) => <Caret key={i} {...toView(b)} color={other} />) : undefined}
      />
    </Surface>
  );
}
const BAR = 4;

/** Here the other paper has words. */
export function Caret({ left, top, width, height, color, scale = 1 }: { left: number; top: number; width: number; height: number; color: string; scale?: number }) {
  const thick = 2.5 * scale;
  const foot = 5 * scale;
  const x = left + width / 2;
  return (
    <>
      <View style={{ position: "absolute", left: x - thick / 2, top: top - 2 * scale, width: thick, height: height + 4 * scale, backgroundColor: color, borderRadius: thick }} />
      <View style={{ position: "absolute", left: x - foot, top: top + height + 1.5 * scale, width: 0, height: 0, borderLeftWidth: foot, borderRightWidth: foot, borderBottomWidth: foot, borderLeftColor: "transparent", borderRightColor: "transparent", borderBottomColor: color }} />
    </>
  );
}

/** "金額改了", "多出來的文字": what happened, for the ear. */
export function useSaid(): (c: Change) => string {
  const { t } = useApp();
  return (c) => t(`df.say.${c.kind}`, { of: t(`df.of.${c.of}`), old: c.a.text.trim(), new: (c.b.text || c.a.text).trim() });
}

/** "第 3 頁", "第 3 → 4 頁". */
export function useWhere(): (c: Change) => string {
  const { t } = useApp();
  return (c) => {
    const [a, b] = [c.a.places[0]?.page, c.b.places[0]?.page];
    if (a !== undefined && b !== undefined && a !== b) return t("df.at.both", { a, b });
    return t("df.at", { page: b ?? a ?? 1 });
  };
}
