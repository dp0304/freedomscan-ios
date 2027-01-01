/** A worksheet as spreadsheets show it: letters, numbers, cells. For looking, not for typing. */
import { memo } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { columnName } from "../lib/office/read-xlsx.ts";
import type { SheetCell, SheetPreview } from "../lib/office/types.ts";
import { Surface, Text } from "./ground.tsx";
import { radius, useTheme } from "./theme.ts";

const ROW = 30;
const HEAD = 24;
const NUMBER_W = 34;
/** Rows drawn at most; the rest is counted under them. */
const MOST = 60;
// A sheet is white in dark mode too, like every page.
const INK = "#1F2937";
const LINE = "#DDE1E8";
const RIM = "#F1F3F7";
const RIM_INK = "#6B7489";

const widthOf = (characters: number | undefined): number => Math.round(Math.min(220, Math.max(44, (characters ?? 10) * 7.2 + 10)));

export const SheetGrid = memo(function SheetGrid({ sheet, width, height, more }: { sheet: SheetPreview; width: number; height: number; /** "120 more rows" */ more: (rows: number) => string }) {
  const { shadow } = useTheme();
  const rows = sheet.rows.slice(0, MOST);
  const columns = Math.max(sheet.widths.length, ...rows.map((r) => r.length), 1);
  const widths = Array.from({ length: columns }, (_, i) => widthOf(sheet.widths[i]));
  const x = widths.reduce<number[]>((all, w) => [...all, all.at(-1)! + w], [0]);
  const tall = rows.length * ROW;
  const wide = Math.max(x.at(-1)!, width - NUMBER_W);
  const way = sheet.fromRight ? "row-reverse" : "row";
  /** Left side of something that is `w` wide and begins `at` so far from the side with column A. */
  const place = (at: number, w: number): number => (sheet.fromRight ? wide - at - w : at);
  const left = sheet.total - rows.length;
  return (
    <Surface style={{ width, maxHeight: height, borderRadius: radius.md, backgroundColor: "#FFFFFF", boxShadow: shadow.paper, overflow: "hidden" }}>
      <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false}>
        <View style={{ flexDirection: way }}>
          <View style={{ width: NUMBER_W, backgroundColor: RIM, borderRightWidth: sheet.fromRight ? 0 : 1, borderLeftWidth: sheet.fromRight ? 1 : 0, borderColor: LINE }}>
            <View style={{ height: HEAD, borderBottomWidth: 1, borderBottomColor: LINE }} />
            {rows.map((_, i) => (
              <View key={i} style={{ height: ROW, alignItems: "center", justifyContent: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: LINE }}>
                <Text allowFontScaling={false} style={{ fontSize: 10.5, color: RIM_INK, fontVariant: ["tabular-nums"] }}>{i + 1}</Text>
              </View>
            ))}
          </View>
          <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentOffset={{ x: place(0, width - NUMBER_W), y: 0 }}>
            <View style={{ width: wide, height: HEAD + tall }}>
              <View style={{ flexDirection: way, height: HEAD, backgroundColor: RIM, borderBottomWidth: 1, borderBottomColor: LINE }}>
                {widths.map((w, i) => (
                  <View key={i} style={{ width: w, alignItems: "center", justifyContent: "center", borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: LINE }}>
                    <Text allowFontScaling={false} style={{ fontSize: 10.5, color: RIM_INK }}>{columnName(i)}</Text>
                  </View>
                ))}
              </View>
              {rows.map((_, i) => (
                <View key={i} style={{ position: "absolute", left: 0, right: 0, top: HEAD + (i + 1) * ROW - StyleSheet.hairlineWidth, height: StyleSheet.hairlineWidth, backgroundColor: LINE }} />
              ))}
              {x.slice(1).map((at) => (
                <View key={at} style={{ position: "absolute", top: HEAD, bottom: 0, left: place(at - StyleSheet.hairlineWidth, StyleSheet.hairlineWidth), width: StyleSheet.hairlineWidth, backgroundColor: LINE }} />
              ))}
              {rows.flatMap((r, i) =>
                r.map((cell, j) => {
                  if (!cell) return null;
                  const w = (x[Math.min(columns, j + (cell.across ?? 1))] ?? x[j + 1]!) - x[j]!;
                  return <Cell key={`${i}.${j}`} cell={cell} left={place(x[j]!, w)} top={HEAD + i * ROW} width={w} height={Math.min(cell.down ?? 1, rows.length - i) * ROW} />;
                }),
              )}
            </View>
          </ScrollView>
        </View>
        {left > 0 ? (
          <View style={{ height: 36, alignItems: "center", justifyContent: "center", backgroundColor: RIM }}>
            <Text style={{ fontSize: 12, color: RIM_INK }}>{more(left)}</Text>
          </View>
        ) : null}
      </ScrollView>
    </Surface>
  );
});

function Cell({ cell, left, top, width, height }: { cell: SheetCell; left: number; top: number; width: number; height: number }) {
  if (!cell.text && !cell.fill && !cell.across && !cell.down) return null;
  return (
    <Surface on={cell.fill ? undefined : (cell.across || cell.down ? "surface" : undefined)}
      style={{
        position: "absolute",
        left,
        top,
        width,
        height,
        paddingHorizontal: 6,
        justifyContent: "center",
        backgroundColor: cell.fill ? `#${cell.fill}` : cell.across || cell.down ? "#FFFFFF" : undefined,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: LINE,
      }}
    >
      <Text allowFontScaling={false} numberOfLines={Math.max(1, Math.floor(height / 17))} style={{ fontSize: 12, lineHeight: 16, color: cell.color ? `#${cell.color}` : INK, fontWeight: cell.bold ? "700" : "400", textAlign: cell.align ?? "left", fontVariant: ["tabular-nums"] }}>
        {cell.text}
      </Text>
    </Surface>
  );
}
