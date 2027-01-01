/** The panel under a form: how many blanks there are, the one button that fills them, and what is left to look at. */
import type { CardOffer } from "@freedomscan/core";
import type { ProfileCard } from "@freedomscan/schema";
import { View } from "react-native";
import { isFilled } from "@freedomscan/core/sheet";
import { useApp } from "../../state/app.tsx";
import { SHEET_COLUMN } from "../column.tsx";
import { DarkChip, darkSurface, dimText } from "../dark.tsx";
import { INK_COLORS, PanelRow, Swatches } from "../editor/controls.tsx";
import { ActivityIndicator } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Button, Txt } from "../kit.tsx";
import { DARK_THEME, onCamera } from "../theme.ts";
import { cardKeyName } from "./card-words.ts";
import { useBlankName } from "./blank-bar.tsx";
import type { Fill } from "./use-fill.ts";

export interface FillPanelProps {
  fill: Fill;
  cards: readonly ProfileCard[];
  color: string;
  onColor: (c: string) => void;
  onCard: () => void;
  /** What was typed and is on no card yet. */
  news: readonly CardOffer[];
  onKeep: () => void;
  onTurn: () => void;
  /** A PDF form: its answers become part of the pages. */
  flat: boolean;
  onFlat: (v: boolean) => void;
}

export function FillPanel({ fill, cards, color, onColor, onCard, news, onKeep, onTurn, flat, onFlat }: FillPanelProps) {
  const { t } = useApp();
  const c = DARK_THEME.c;
  const name = useBlankName(fill);
  const { status, count } = fill;
  const any = fill.blanks.length > 0;
  const started = count.filled > 0;
  const lead = status === "reading" && !any ? t("ff.reading") : status === "sideways" ? t("ff.sideways") : status === "none" ? t("ff.none") : started ? t("ff.count", { filled: count.filled, all: count.all }) : t("ff.found", { count: count.all });
  const note = status === "reading" && !any ? null : status === "sideways" ? t("ff.sideways.d") : status === "none" ? t("ff.none.d") : started ? (flat ? t("ff.flat.d") : null) : t("ff.found.d");
  const names = (keys: readonly CardOffer["key"][]) => keys.map((k) => t(cardKeyName(k))).join(t("ff.missing.and"));
  const signs = fill.blanks.filter((b) => b.kind === "signature" && !isFilled(fill.valueOf(b)));
  // The first blank that asks for something the card did not have.
  const chips = started ? [...fill.doubts.map(({ blank }) => ({ blank, icon: "warning" as const, label: t("ff.check", { name: name(blank) }) })), ...signs.slice(0, 1).map((blank) => ({ blank, icon: "sign" as const, label: t("ff.sign") }))] : [];
  return (
    <View style={{ gap: 6, paddingTop: 8, width: "100%", maxWidth: SHEET_COLUMN, alignSelf: "center" }}>
      <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 }}>
        {status === "reading" && !any ? <ActivityIndicator size="small" color={onCamera} /> : status === "sideways" ? <Icon name="info" size={20} color={c.warning} /> : null}
        <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
          <Txt v="headline" color={onCamera} tabular lines={2}>
            {lead}
          </Txt>
          {note ? (
            <Txt v="footnote" color={dimText} lines={2}>
              {note}
            </Txt>
          ) : null}
        </View>
        {status === "sideways" ? <DarkChip icon="rotate" label={t("ff.turn")} onPress={onTurn} /> : started && !fill.answers ? <Swatches colors={INK_COLORS} value={color} onChange={onColor} more={false} /> : null}
      </View>
      {started ? (
        <View style={{ height: 4, borderRadius: 2, marginHorizontal: 16, backgroundColor: darkSurface, overflow: "hidden" }}>
          <View style={{ height: 4, borderRadius: 2, width: `${Math.round((100 * count.filled) / Math.max(1, count.all))}%`, backgroundColor: count.filled === count.all ? c.success : c.accent }} />
        </View>
      ) : null}
      {chips.length > 0 || (started && fill.answers) ? (
        <PanelRow scroll>
          {chips.map((x) => (
            <DarkChip key={x.blank.name} icon={x.icon} label={x.label} onPress={() => fill.show(x.blank)} />
          ))}
          {started && fill.answers ? <DarkChip icon="lock" label={t("ff.flat")} selected={flat} onPress={() => onFlat(!flat)} /> : null}
        </PanelRow>
      ) : null}
      {news.length > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 }}>
          <Txt v="footnote" color={dimText} style={{ flex: 1 }} lines={2}>
            {t("ff.news", { names: names(news.map((o) => o.key)) })}
          </Txt>
          <DarkChip icon="profileCard" label={t("ff.news.keep")} onPress={onKeep} />
        </View>
      ) : started && fill.missing.length > 0 ? (
        <Txt v="footnote" color={dimText} style={{ paddingHorizontal: 16 }} lines={2}>
          {t("ff.missing", { names: names(fill.missing) })}
        </Txt>
      ) : null}
      {any ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 2, paddingBottom: 4 }}>
          <Button kind={fill.begun ? "secondary" : "hero"} icon="profileCard" title={t(fill.begun && cards.length > 0 ? "ff.card.again" : "ff.card")} onPress={onCard} />
        </View>
      ) : null}
    </View>
  );
}
