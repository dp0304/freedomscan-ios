/** What was found, one card for each place, and everything about one of them. */
import type { ExplainTamperingResult } from "@freedomscan/ai";
import { useEffect, useRef } from "react";
import { FlatList, StyleSheet, useWindowDimensions, View, type FlatList as FlatListType } from "react-native";
import type { FileNote, PageReport, Sign, Spot } from "../../lib/tamper/report.ts";
import type { PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile } from "../art.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Sheet, Txt } from "../kit.tsx";
import { isReducedMotion } from "../motion.ts";
import { PageCrop } from "../page-crop.tsx";
import { Press } from "../press.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { Badge, spotColor } from "./spots.tsx";

type T = ReturnType<typeof useApp>["t"];

export const reasonOf = (s: Pick<Sign, "why">, t: T): string => t(`tm.r.${s.why[0] ?? "compression"}`);
/** "12,000 → 92,000"; one side alone when there was nothing, or nothing is left. */
export const wordsOf = (s: Sign): string => (s.before && s.after ? `${s.before} → ${s.after}` : s.before || s.after || "");

export function useNoteText(): (n: FileNote) => { icon: IconName; title: string; text?: string } {
  const { t, i18n } = useApp();
  const day = (iso: string) => i18n.date(iso.slice(0, 10), "medium");
  return (n) => {
    switch (n.code) {
      case "editor":
        return { icon: "edit", title: t("tm.n.editor", { name: n.name }), text: t("tm.n.editor.d") };
      case "changed_later":
        return { icon: "clock", title: t("tm.n.changed_later", { date: day(n.to) }), text: n.from ? t("tm.n.changed_later.d", { date: day(n.from) }) : t("tm.n.changed_later.photo") };
      case "additions":
        return { icon: "layers", title: t("tm.n.additions", { count: n.count }), text: t("tm.n.additions.d") };
      case "pages_before":
        return { icon: "pages", title: t("tm.n.pages_before", { count: n.count }) };
      case "resaved":
        return { icon: "photo", title: t("tm.n.resaved"), text: t("tm.n.resaved.d") };
      case "traces_lost":
        return { icon: "compress", title: t("tm.n.traces_lost"), text: t("tm.n.traces_lost.d") };
      case "signed":
        return { icon: "certificate", title: t("tm.n.signed"), text: t("tm.n.signed.d") };
    }
  };
}

/** Shows a place as it is on the picture that was checked. */
export interface Shown {
  docId: string;
  page: (key: string) => PageState | undefined;
  report: (key: string) => PageReport | undefined;
}
function SpotCrop({ spot, shown, box = spot.box, width, height, wide, label }: { spot: Spot; shown: Shown; box?: Spot["box"]; width: number; height: number; wide: number; label?: string }) {
  const page = shown.page(spot.key);
  const from = shown.report(spot.key)?.shown;
  if (!page) return null;
  const size = from ? { key: page.key, width: from.width, height: from.height } : page;
  return <PageCrop docId={shown.docId} page={size} {...(from ? { uri: from.uri } : {})} boxes={[box]} tone={spot.strong ? "bad" : "warn"} width={width} maxHeight={height} minWide={wide} label={label} />;
}

// Cards -------------------------------------------------------------------------------------------

type Card = { kind: "spot"; spot: Spot } | { kind: "file" };

export function Findings({ spots, notes, shown, chosen, onChoose, onOpen, onFile }: { spots: readonly Spot[]; notes: readonly FileNote[]; shown: Shown; chosen: number | null; onChoose: (n: number) => void; onOpen: (n: number) => void; onFile: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { width: W, fontScale } = useWindowDimensions();
  const cards: Card[] = [...spots.map((spot) => ({ kind: "spot" as const, spot })), ...(notes.length > 0 ? [{ kind: "file" as const }] : [])];
  const room = Math.min(W, 640) - pageInset * 2;
  const width = cards.length > 1 ? Math.min(340, room - 24) : room;
  const height = Math.round(100 + 44 * Math.max(0, Math.min(2, fontScale) - 1));
  const step = width + 10;
  const list = useRef<FlatListType<Card>>(null);
  const at = useRef(0);
  const index = spots.findIndex((s) => s.n === chosen);
  useEffect(() => {
    if (index < 0 || index === at.current) return;
    at.current = index;
    list.current?.scrollToOffset({ offset: index * step, animated: !isReducedMotion() });
  }, [index, step]);
  const note = useNoteText();
  if (cards.length === 0) return null;
  const face = { width, height, borderRadius: radius.card, backgroundColor: c.bgSecondary, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 8, paddingRight: 10 } as const;
  return (
    <FlatList
      keyboardShouldPersistTaps="handled"
      ref={list as never}
      horizontal
      data={cards}
      keyExtractor={(x) => (x.kind === "spot" ? String(x.spot.n) : "file")}
      showsHorizontalScrollIndicator={false}
      snapToInterval={step}
      decelerationRate="fast"
      getItemLayout={(_d, i) => ({ length: step, offset: step * i, index: i })}
      style={{ height, flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: pageInset, gap: 10 }}
      initialNumToRender={3}
      windowSize={5}
      onMomentumScrollEnd={(e) => {
        const i = Math.max(0, Math.min(cards.length - 1, Math.round(e.nativeEvent.contentOffset.x / step)));
        if (i === at.current) return;
        at.current = i;
        const card = cards[i]!;
        if (card.kind === "spot") onChoose(card.spot.n);
      }}
      renderItem={({ item }) => {
        if (item.kind === "file") {
          const said = notes.map((n) => note(n).title);
          return (
            <Press accessibilityRole="button" accessibilityLabel={`${t("tm.file")}, ${said.join(", ")}`} onPress={onFile} feedback="highlight" style={{ ...face, paddingLeft: 14 }}>
              <HueTile icon="doc" hue="ink" size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt v="subhead" weight="600" lines={1}>
                  {t("tm.file")}
                </Txt>
                <Txt v="footnote" color={c.textSecondary} lines={3}>
                  {said.join("\n")}
                </Txt>
              </View>
              <Icon name="chevron" size={18} color={c.textTertiary} />
            </Press>
          );
        }
        const s = item.spot;
        const words = wordsOf(s);
        return (
          <Press accessibilityRole="button" accessibilityLabel={[t("tm.spot", { n: s.n, why: reasonOf(s, t) }), words].filter(Boolean).join(", ")} accessibilityState={{ selected: s.n === chosen }} onPress={() => onOpen(s.n)} feedback="highlight" style={face}>
            <View style={{ width: 118, alignItems: "center", justifyContent: "center" }}>
              <SpotCrop spot={s} shown={shown} width={118} height={84} wide={0.3} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Badge n={s.n} color={spotColor(s)} size={20} />
                <Txt v="subhead" weight="600" lines={2} style={{ flex: 1 }}>
                  {reasonOf(s, t)}
                </Txt>
              </View>
              {words ? (
                <Txt v="footnote" color={c.textSecondary} lines={2} tabular>
                  {words}
                </Txt>
              ) : s.why[1] ? (
                <Txt v="footnote" color={c.textSecondary} lines={2}>
                  {t(`tm.r.${s.why[1]}`)}
                </Txt>
              ) : null}
            </View>
            <Icon name="chevron" size={18} color={c.textTertiary} />
          </Press>
        );
      }}
    />
  );
}

// One place ---------------------------------------------------------------------------------------

export function SpotSheet({ spot, shown, said, onClose }: { spot: Spot | null; shown: Shown; /** What the AI wrote about it. */ said?: ExplainTamperingResult["points"][number]; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { width: W } = useWindowDimensions();
  // The sheet keeps what it shows while it slides away.
  const last = useRef(spot);
  if (spot) last.current = spot;
  const s = spot ?? last.current;
  if (!s) return null;
  const width = Math.min(W, 640) - pageInset * 2;
  // Only these two know what was there before; type that doesn't match says what is there.
  const turned = s.why.includes("changed") || s.why.includes("covered");
  // Other words on top of the old ones are not how anybody hides a name.
  const but = s.why[0] === "covered" && s.after ? s.why[1] : (s.why[0] ?? "compression");
  return (
    <Sheet visible={spot !== null} onClose={onClose} title={t("tm.spot", { n: s.n, why: reasonOf(s, t) })} closeLabel={t("common.close")}>
      <View style={{ gap: 18, paddingBottom: 8 }}>
        <View style={{ gap: 8 }}>
          <SpotCrop spot={s} shown={shown} width={width} height={170} wide={0.42} label={t("tm.spot", { n: s.n, why: reasonOf(s, t) })} />
          {s.twin ? <SpotCrop spot={s} shown={shown} box={s.twin} width={width} height={170} wide={0.42} label={t("tm.twin")} /> : null}
        </View>
        {!turned && wordsOf(s) ? (
          <Txt v="title" weight="500" selectable tabular>
            {wordsOf(s)}
          </Txt>
        ) : null}
        {turned && (s.before || s.after) ? (
          <View style={{ borderRadius: radius.card, backgroundColor: c.bgSecondary, paddingHorizontal: 16 }}>
            {(
              [
                ["tm.was", s.before],
                ["tm.is", s.after],
              ] as const
            ).map(([label, words], i) => (
              <View key={label} style={{ flexDirection: "row", gap: 14, paddingVertical: 12, borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: c.border }}>
                <Txt v="footnote" color={c.textSecondary} style={{ minWidth: 44, paddingTop: 2 }}>
                  {t(label)}
                </Txt>
                <Txt v="body" weight="500" selectable tabular color={words ? c.text : c.textTertiary} style={{ flex: 1 }}>
                  {words || t("tm.nothing")}
                </Txt>
              </View>
            ))}
          </View>
        ) : null}
        {s.why.map((w, i) => (
          <View key={w} style={{ gap: 3 }}>
            {i > 0 ? (
              <Txt v="subhead" weight="600">
                {t(`tm.r.${w}`)}
              </Txt>
            ) : null}
            <Txt v="callout">{t(`tm.r.${w}.d`)}</Txt>
          </View>
        ))}
        {but ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Icon name="idea" size={20} color={c.textTertiary} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="footnote" weight="600" color={c.textSecondary}>
                {t("tm.but")}
              </Txt>
              <Txt v="footnote" color={c.textSecondary}>
                {t(`tm.r.${but}.but`)}
              </Txt>
            </View>
          </View>
        ) : null}
        {said ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Icon name="sparkle" size={20} color={c.primary} />
            <Txt v="callout" style={{ flex: 1 }} selectable>
              {said.text}
            </Txt>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

// The file ----------------------------------------------------------------------------------------

export function FileSheet({ visible, notes, source, onClose }: { visible: boolean; notes: readonly FileNote[]; source: PageReport["source"]; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const note = useNoteText();
  return (
    <Sheet visible={visible} onClose={onClose} title={t("tm.file")} closeLabel={t("common.close")}>
      <View style={{ gap: 18, paddingBottom: 8 }}>
        {notes.map((n) => {
          const { icon, title, text } = note(n);
          return (
            <View key={title} style={{ flexDirection: "row", gap: 14 }}>
              <Icon name={icon} size={22} color={c.textSecondary} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt v="body" weight="500" selectable>
                  {title}
                </Txt>
                {text ? (
                  <Txt v="footnote" color={c.textSecondary}>
                    {text}
                  </Txt>
                ) : null}
              </View>
            </View>
          );
        })}
        <Txt v="footnote" color={c.textTertiary}>
          {t(`tm.src.${source}`)}
        </Txt>
      </View>
    </Sheet>
  );
}
