/** What was found: one sentence, then a card for each place, what is probably only misread, and what moved. */
import type { Change } from "@freedomscan/core/compare";
import { memo, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { FlatList, StyleSheet, type FlatListProps, type ListViewToken } from "react-native";
import { countKinds, numberingOf, OTHER, type Differ, type Kind, type Side, type Told, type Verdict } from "../../lib/differ.ts";
import { keepArrow } from "../../lib/even-lines.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile, Panel } from "../art.tsx";
import { useColumn } from "../column.tsx";
import { Surface, View } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, Chip, ChipRow, TextLink, Txt } from "../kit.tsx";
import { isReducedMotion } from "../motion.ts";
import { Press } from "../press.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { Cover, Cut, KIND_LOOK, NUMBERING_LOOK, Sentence, useKinds, useSaid, useWhen, useWhere, type Papers } from "./parts.tsx";

/** What stands below the differences, closed: most people never need it. */
const MORE = ["doubt", "moved", "numbering"] as const;
type More = (typeof MORE)[number];
const MORE_LOOK = { doubt: { icon: "search", hue: "amber" }, moved: { icon: "swapSides", hue: "cobalt" }, numbering: NUMBERING_LOOK } as const;

type Row = { key: string; what: "sure" | "doubt" | "moved"; change: Change } | { key: string; what: "group"; of: More; count: number; open: boolean; numbers?: readonly Change[] };

export interface ResultProps {
  papers: Papers;
  result: Differ;
  told: Told;
  verdict: Verdict;
  /** Of the column it stands in, and what stays free beside it. */
  width: number;
  side: number;
  /** The change whose place is looked at on the page: the list goes there too. */
  chosen: string | null;
  /** The page stands beside the list: the card is framed. Otherwise it lies over the list. */
  beside: boolean;
  onOpen: (id: string | null, side?: Side) => void;
  onAnswer: (id: string, said: "same" | "other") => void;
  /** Two different papers: the list only comes when somebody wants it. */
  anyway: boolean;
  onAnyway: () => void;
  onAnother: () => void;
  onScroll?: FlatListProps<Row>["onScroll"];
  bottom: number;
}

/** What counts as being in view. */
const SEEN = { itemVisiblePercentThreshold: 60 };
/** Where a card comes to stand, from the top of the list. */
const AT = 0.25;

export function ResultList({ papers, result, told, verdict, width, side, chosen, beside, onOpen, onAnswer, anyway, onAnyway, onAnother, onScroll, bottom }: ResultProps) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const [only, setOnly] = useState<Kind | null>(null);
  // With nothing else to look at they are open at once.
  const [open, setOpen] = useState<{ [of in More]?: boolean }>({});
  const kinds = countKinds(told.sure);
  const filter = only && kinds.some((k) => k.of === only) ? only : null;
  const hidden = verdict === "noText" || (verdict === "strangers" && !anyway);
  const inner = width - 2 * pageInset;
  const rows = useMemo((): Row[] => {
    if (hidden) return [];
    const list: Row[] = told.sure.filter((x) => !filter || x.of === filter).map((change) => ({ key: change.id, what: "sure", change }));
    if (filter) return list;
    for (const of of MORE) {
      const group = told[of];
      if (group.length === 0) continue;
      const shown = open[of] ?? (told.sure.length === 0 && (of === "doubt" || told.doubt.length === 0));
      list.push({ key: of, what: "group", of, count: group.length, open: shown, ...(of === "numbering" ? { numbers: group } : {}) });
      if (shown && of !== "numbering") list.push(...group.map((change): Row => ({ key: change.id, what: of, change })));
    }
    return list;
  }, [told, filter, open, hidden]);

  // Somebody goes from place to place on the page: the list opens and turns to the same one.
  const flat = useRef<FlatList<Row>>(null);
  const inView = useRef<ReadonlySet<string>>(new Set());
  const onSeen = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => void (inView.current = new Set(viewableItems.map((v) => v.key)))).current;
  const going = useRef<string | null>(null);
  const tries = useRef(0);
  useEffect(() => void (going.current = chosen), [chosen]);
  useEffect(() => {
    const to = going.current;
    if (!to) return;
    const index = rows.findIndex((r) => r.key === to || (r.what === "group" && r.open && r.numbers?.some((x) => x.id === to)));
    if (index < 0) {
      // Behind a filter or in a closed group: this runs again when that is out of the way.
      if (filter) return setOnly(null);
      const of = MORE.find((g) => told[g].some((x) => x.id === to));
      if (of && !open[of]) return setOpen((o) => ({ ...o, [of]: true }));
    }
    going.current = null;
    if (index < 0 || inView.current.has(rows[index]!.key)) return;
    tries.current = 0;
    flat.current?.scrollToIndex({ index, viewPosition: AT, animated: beside && !isReducedMotion() });
  }, [chosen, rows]);
  /** Cards that were never drawn have no height yet: about there first, then exactly. */
  const onFar = ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
    if (++tries.current > 6) return;
    flat.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
    setTimeout(() => flat.current?.scrollToIndex({ index, viewPosition: AT, animated: false }), 60);
  };

  const blank = (["a", "b"] as const).flatMap((s) => (verdict !== "noText" && result.blank[s].length > 0 ? [t(`df.blank.${s}`, { pages: result.blank[s].map((n) => i18n.number(n)).join(t("df.and")) })] : []));
  return (
    <FlatList
      ref={flat}
      data={rows}
      keyExtractor={(r) => r.key}
      extraData={beside ? chosen : null}
      viewabilityConfig={SEEN}
      onViewableItemsChanged={onSeen}
      onScrollToIndexFailed={onFar}
      style={{ flex: 1 }}
      onScroll={onScroll}
      scrollEventThrottle={32}
      initialNumToRender={4}
      maxToRenderPerBatch={4}
      windowSize={7}
      contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: bottom, gap: 12 }}
      ListHeaderComponent={
        <View style={{ gap: 14, paddingBottom: 2 }}>
          <VerdictCard papers={papers} result={result} told={told} verdict={verdict} kinds={kinds} onOpen={onOpen} onAnyway={anyway ? undefined : onAnyway} onAnother={onAnother} />
          {!hidden && kinds.length > 1 && told.sure.length > 3 ? (
            <ChipRow scroll>
              <Chip label={`${t("df.all")} ${i18n.number(told.sure.length)}`} selected={filter === null} onPress={() => setOnly(null)} />
              {kinds.map((k) => (
                <Chip key={k.of} icon={KIND_LOOK[k.of].icon} label={`${t(`df.of.${k.of}`)} ${i18n.number(k.count)}`} selected={filter === k.of} onPress={() => setOnly(filter === k.of ? null : k.of)} />
              ))}
            </ChipRow>
          ) : null}
        </View>
      }
      ListFooterComponent={
        hidden ? undefined : (
          <View style={{ gap: 8, paddingHorizontal: 4, paddingTop: 6 }}>
            {[...blank, t("df.note")].map((s) => (
              <Txt key={s} v="footnote" color={c.textTertiary}>
                {s}
              </Txt>
            ))}
            {/* Where nothing differs it is the button below. */}
            {verdict === "same" ? null : (
              <View style={{ alignItems: "flex-start", paddingTop: 2 }}>
                <TextLink small label={t("df.again")} onPress={onAnother} />
              </View>
            )}
          </View>
        )
      }
      renderItem={({ item: r }) =>
        r.what === "group" ? (
          <GroupRow of={r.of} count={r.count} open={r.open} onPress={() => setOpen((o) => ({ ...o, [r.of]: !r.open }))}>
            {r.open && r.numbers ? r.numbers.map((x) => <NumberRow key={x.id} change={x} on={beside && chosen === x.id} onOpen={onOpen} />) : null}
          </GroupRow>
        ) : (
          <ChangeCard papers={papers} change={r.change} what={r.what} read={result.read.a || result.read.b} width={inner} on={beside && chosen === r.change.id} onOpen={onOpen} onAnswer={onAnswer} />
        )
      }
    />
  );
}

// The verdict --------------------------------------------------------------------------------------------

const MARK: Record<Verdict, { icon: IconName | null; tone: "success" | "warning" | "danger" }> = {
  same: { icon: "check", tone: "success" },
  maybe: { icon: "search", tone: "warning" },
  differs: { icon: null, tone: "danger" },
  strangers: { icon: "close", tone: "warning" },
  noText: { icon: "warning", tone: "warning" },
};

function VerdictCard({ papers, result, told, verdict, kinds, onOpen, onAnyway, onAnother }: { papers: Papers; result: Differ; told: Told; verdict: Verdict; kinds: { of: Kind; count: number }[]; onOpen: ResultProps["onOpen"]; onAnyway?: () => void; onAnother: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { fontScale } = useColumn();
  const when = useWhen();
  const said = useKinds();
  const two = papers.a.doc.id === papers.b.doc.id;
  const mark = MARK[verdict];
  const color = c[mark.tone];
  const [title, text] = {
    same: [t("df.same"), t("df.same.d", { count: Math.min(result.words.a, result.words.b) })],
    maybe: [t("df.maybe"), t("df.maybe.d", { count: told.doubt.length })],
    differs: [
      told.sure.length > 0 ? t("df.differs", { count: told.sure.length }) : t("df.moved", { count: told.moved.length }),
      told.sure.length > 0 ? said(kinds) : t("df.moved.d"),
    ],
    strangers: [t("df.strangers"), t("df.strangers.d")],
    noText: [t("df.noText"), t("df.noText.d", { title: papers[result.words.a === 0 ? "a" : "b"].doc.title })],
  }[verdict] as [string, string];
  return (
    <Panel style={{ paddingTop: 18, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 18, paddingHorizontal: 18, paddingBottom: 18 }}>
        <View style={{ width: 104, height: 84 }}>
          <View style={{ position: "absolute", left: 0, top: 6, width: 56, height: 72, alignItems: "center", justifyContent: "center", transform: [{ rotate: "-5deg" }] }}>
            <Cover paper={papers.a} width={54} maxHeight={72} bare />
          </View>
          <View style={{ position: "absolute", right: 0, top: 6, width: 56, height: 72, alignItems: "center", justifyContent: "center", transform: [{ rotate: "4deg" }] }}>
            <Cover paper={papers.b} width={54} maxHeight={72} bare />
          </View>
          <View style={{ position: "absolute", left: 36, top: 26, width: 32, height: 32, borderRadius: 16, backgroundColor: color, borderWidth: 2, borderColor: c.surface, alignItems: "center", justifyContent: "center" }}>
            {mark.icon ? (
              <Icon name={mark.icon} size={18} color={c.surface} />
            ) : (
              <Txt v="headline" color={c.surface} style={{ fontSize: 19, lineHeight: 24, fontWeight: "800", letterSpacing: 0 }}>
                ≠
              </Txt>
            )}
          </View>
        </View>
        <View accessibilityLiveRegion="polite" style={{ flex: 1, gap: 4 }}>
          <Txt v="title" header>
            {title}
          </Txt>
          <Txt v="secondary" color={c.textSecondary} tabular>
            {text}
          </Txt>
        </View>
      </View>
      {(["a", "b"] as const).map((s) => (
        <Press
          key={s}
          accessibilityRole="button"
          accessibilityLabel={`${t(`df.${s}`)}: ${papers[s].doc.title}, ${when(papers[s], two)}`}
          accessibilityHint={t("df.pages")}
          onPress={() => onOpen(null, s)}
          feedback="highlight"
        >
          <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginHorizontal: 18 }} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingLeft: 18, paddingRight: 12, paddingVertical: 8 }}>
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: s === "a" ? c.danger : c.success }} />
            {/* As wide as the longer of the two, so that the names stand below each other. */}
            <Txt v="footnote" weight="600" color={c.textSecondary} style={{ minWidth: 42 * fontScale }}>
              {t(`df.${s}`)}
            </Txt>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt v="subhead" weight="600" lines={1}>
                {papers[s].doc.title}
              </Txt>
              <Txt v="label" color={c.textTertiary} lines={1} tabular style={{ fontWeight: "400" }}>
                {when(papers[s], two)}
              </Txt>
            </View>
            <Icon name="chevron" size={18} color={c.textTertiary} />
          </View>
        </Press>
      ))}
      {verdict === "strangers" && onAnyway ? (
        <View style={{ padding: 14, paddingTop: 10, gap: 10 }}>
          <Button icon="compare" title={t("df.again")} onPress={onAnother} />
          <Button kind="text" size="sm" title={t("df.strangers.go")} onPress={onAnyway} style={{ alignSelf: "center" }} />
        </View>
      ) : verdict === "noText" ? (
        <View style={{ padding: 14, paddingTop: 10 }}>
          <Button icon="compare" title={t("df.again")} onPress={onAnother} />
        </View>
      ) : null}
    </Panel>
  );
}

// Places -------------------------------------------------------------------------------------------------

function GroupRow({ of, count, open, onPress, children }: { of: More; count: number; open: boolean; onPress: () => void; children?: ReactNode }): ReactElement {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <Panel style={{ overflow: "hidden", marginTop: 8 }}>
      <Press accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${t(`df.${of}`, { count })}. ${t(`df.${of}.d`)}`} onPress={onPress} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 68, paddingLeft: 14, paddingRight: 12, paddingVertical: 10 }}>
        <HueTile {...MORE_LOOK[of]} size={40} />
        <View style={{ flex: 1, gap: 1 }}>
          <Txt v="callout" weight="600">
            {t(`df.${of}`, { count })}
          </Txt>
          <Txt v="footnote" color={c.textSecondary}>
            {t(`df.${of}.d`)}
          </Txt>
        </View>
        <Icon name="chevronDown" size={22} color={c.textTertiary} style={open ? { transform: [{ rotate: "180deg" }] } : undefined} />
      </Press>
      {children}
    </Panel>
  );
}

/** 第七條 → 第六條 and how the clause begins. */
function NumberRow({ change, on, onOpen }: { change: Change; on: boolean; onOpen: ResultProps["onOpen"] }) {
  const { t } = useApp();
  const { c } = useTheme();
  const where = useWhere();
  const { old, now, text } = numberingOf(change);
  return (
    <Press accessibilityRole="button" accessibilityLabel={`${t("df.numbering.say", { old, new: now, text })}. ${where(change)}`} accessibilityHint={t("df.pages")} onPress={() => onOpen(change.id)} feedback="highlight" style={on ? { backgroundColor: c.primarySubtle } : undefined}>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginHorizontal: 14 }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingLeft: 14, paddingRight: 12, paddingVertical: 8 }}>
        <View style={{ flex: 1, gap: 1 }}>
          <Txt v="subhead" weight="600" tabular>
            {keepArrow(`${old} → ${now}`)}
          </Txt>
          {text ? (
            <Txt v="footnote" color={c.textSecondary} lines={1}>
              {text}
            </Txt>
          ) : null}
        </View>
        <Txt v="footnote" color={c.textTertiary} tabular>
          {where(change)}
        </Txt>
        <Icon name="chevron" size={18} color={c.textTertiary} />
      </View>
    </Press>
  );
}

/** A paragraph only one of them has is shown on that one alone. */
const LONG = 60;

const ChangeCard = memo(function ChangeCard({ papers, change: x, what, read, width, on, onOpen, onAnswer }: { papers: Papers; change: Change; what: "sure" | "doubt" | "moved"; /** Words were read from a picture: whoever sees that these two are the same says so. */ read: boolean; width: number; on: boolean; onOpen: ResultProps["onOpen"]; onAnswer: ResultProps["onAnswer"] }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const said = useSaid();
  const where = useWhere();
  const look = KIND_LOOK[x.of];
  const one: Side | null = x.a.text.length > LONG && x.b.text === "" ? "a" : x.b.text.length > LONG && x.a.text === "" ? "b" : null;
  const sides = (["a", "b"] as const).filter((s) => (one === null || s === one) && x[s].places.length > 0);
  const pad = 14;
  const room = width - 2 * pad;
  // On a wide column the two stand beside each other.
  const beside = room >= 520 && sides.length === 2;
  const cut = beside ? (room - 10) / 2 : room;
  return (
    <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: on ? `0 0 0 2px ${c.primary}` : shadow.sm }}>
      <Press
        accessibilityRole="button"
        accessibilityLabel={`${said(x)}. ${where(x)}`}
        accessibilityHint={t("df.pages")}
        onPress={() => onOpen(x.id, x.b.places.length > 0 ? "b" : OTHER.b)}
        style={{ borderRadius: radius.card, overflow: "hidden", padding: pad, gap: 12 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <HueTile icon={look.icon} hue={look.hue} size={32} />
          <Txt v="callout" weight="600" lines={1} style={{ flex: 1 }}>
            {t(`df.of.${x.of}`)}
            <Txt v="callout" color={c.textSecondary}>
              {" "}
              {t(`df.is.${x.kind}`)}
            </Txt>
          </Txt>
          <Txt v="footnote" color={c.textTertiary} tabular>
            {where(x)}
          </Txt>
          <Icon name="chevron" size={18} color={c.textTertiary} style={{ marginLeft: -4, marginRight: -4 }} />
        </View>
        {x.of === "stamp" && !x.a.text && !x.b.text ? null : <Sentence change={x} lines={6} />}
        <View style={{ flexDirection: beside ? "row" : "column", gap: beside ? 10 : 8 }}>
          {sides.map((s) => (
            <Cut key={s} paper={papers[s]} side={s} change={x} width={cut} />
          ))}
        </View>
      </Press>
      {what === "doubt" ? (
        <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: pad, paddingBottom: pad }}>
          <Button kind="secondary" size="sm" icon="check" title={t("df.doubt.same")} onPress={() => onAnswer(x.id, "same")} style={{ flex: 1, minHeight: 44 }} />
          <Button kind="secondary" size="sm" title={t("df.doubt.other")} onPress={() => onAnswer(x.id, "other")} style={{ flex: 1, minHeight: 44 }} />
        </View>
      ) : what === "sure" && read ? (
        <View style={{ alignItems: "flex-end", paddingRight: 4, marginTop: -8, paddingBottom: 4 }}>
          <Button kind="ghost" size="sm" icon="check" title={t("df.doubt.same")} onPress={() => onAnswer(x.id, "same")} />
        </View>
      ) : null}
    </Surface>
  );
});
