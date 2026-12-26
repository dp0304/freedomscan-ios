/** Going through the notebook like flash cards: think, look at the answer, say whether it was known. */
import { scheduleReview } from "@freedomscan/core";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import Animated, { FadeInRight, FadeOutLeft } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Mistake } from "../../lib/study/mistakes.ts";
import { daysBetween, parseIsoDate } from "../../lib/time.ts";
import { reviewMistake } from "../../native/mistakes.ts";
import { useApp } from "../../state/app.tsx";
import { useQuestionPictures } from "../../state/mistakes.ts";
import { Panel, Scene } from "../art.tsx";
import { useColumn } from "../column.tsx";
import { toastError } from "../errors.ts";
import { Icon } from "../icons.tsx";
import { Button, Txt } from "../kit.tsx";
import { MathText } from "../math-text.tsx";
import { NavBar } from "../nav-bar.tsx";
import { Press } from "../press.tsx";
import { ProgressBar } from "../progress.tsx";
import { alpha, pageInset, radius, useTheme } from "../theme.ts";
import { CardHead } from "./card-head.tsx";
import { explainMistake } from "./mistake-sheet.tsx";
import { QuestionPicture } from "./mistake-card.tsx";

export function Review({ items, onClose }: { items: readonly Mistake[]; onClose: () => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, side } = useColumn();
  // The list is fixed when the round begins: what was answered must not move the rest.
  const [round, setRound] = useState(items);
  const [at, setAt] = useState(0);
  const [shown, setShown] = useState(false);
  const [said, setSaid] = useState<{ m: Mistake; known: boolean }[]>([]);
  const m = round[at];

  const next = async (known: boolean) => {
    if (!m) return;
    void (known ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success) : Haptics.selectionAsync()).catch(() => undefined);
    setSaid((s) => [...s, { m, known }]);
    setShown(false);
    setAt(at + 1);
    try {
      await reviewMistake(app, m, known ? "good" : "again");
    } catch (e) {
      toastError(t, e);
    }
  };

  if (!m) {
    const right = said.filter((x) => x.known).length;
    const open = said.filter((x) => !x.known).map((x) => x.m);
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={t("aix.mis.review")} icon="close" onBack={onClose} />
        <View style={{ flex: 1, paddingHorizontal: pageInset + side, justifyContent: "center", gap: 20 }}>
          <Panel style={{ alignItems: "center", paddingBottom: 24, gap: 8 }}>
            <Scene name="mistakes" width={220} style={{ marginTop: 18 }} />
            <Txt v="largeTitle" center header>
              {t("aix.mis.round", { count: said.length })}
            </Txt>
            <View style={{ flexDirection: "row", gap: 22, marginTop: 6 }}>
              <Count icon="checkCircle" color={c.success} text={t("aix.mis.round.known", { count: i18n.number(right) })} />
              <Count icon="refresh" color={c.warning} text={t("aix.mis.round.again", { count: i18n.number(open.length) })} />
            </View>
          </Panel>
        </View>
        <View style={{ paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12), gap: 10 }}>
          {open.length > 0 ? (
            <Button
              kind="secondary"
              icon="refresh"
              title={t("aix.mis.round.more", { count: i18n.number(open.length) })}
              onPress={() => {
                setRound(open);
                setSaid([]);
                setAt(0);
              }}
            />
          ) : null}
          <Button kind="hero" title={t("common.done")} onPress={onClose} />
        </View>
      </View>
    );
  }

  const when = (known: boolean): string => {
    const s = scheduleReview(m.schedule, known ? "good" : "again", new Date());
    if (!s.nextReviewDate) return t("aix.mis.learned");
    const days = daysBetween(new Date(), parseIsoDate(s.nextReviewDate) ?? new Date());
    return days > 1 ? t("aix.mis.after", { count: days }) : i18n.relativeDays(s.nextReviewDate);
  };
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={t("aix.mis.review")} subtitle={`${i18n.number(at + 1)} / ${i18n.number(round.length)}`} icon="close" onBack={onClose} />
      <View style={{ paddingHorizontal: pageInset + side, paddingBottom: 6 }}>
        <ProgressBar value={at / round.length} width={width - pageInset * 2} height={5} />
      </View>
      <Animated.View key={m.id} entering={FadeInRight.duration(200)} exiting={FadeOutLeft.duration(140)} style={{ flex: 1 }}>
        <Card m={m} shown={shown} onShow={() => setShown(true)} />
      </Animated.View>
      <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 16 + side, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 12) }}>
        {shown ? (
          <>
            <Verdict icon="refresh" label={t("aix.mis.again")} note={when(false)} onPress={() => void next(false)} />
            <Verdict icon="check" main label={t("aix.mis.known")} note={when(true)} onPress={() => void next(true)} />
          </>
        ) : (
          <Button kind="hero" icon="eye" title={t("aix.solve.answer.show")} onPress={() => setShown(true)} style={{ flex: 1 }} />
        )}
      </View>
    </View>
  );
}

function Count({ icon, color, text }: { icon: "checkCircle" | "refresh"; color: string; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
      <Icon name={icon} size={20} color={color} />
      <Txt v="callout" weight="600" tabular>
        {text}
      </Txt>
    </View>
  );
}

/** What was known, and when it comes back. */
function Verdict({ icon, label, note, main, onPress }: { icon: "refresh" | "check"; label: string; note: string; main?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const color = main ? c.success : c.warning;
  return (
    <Press accessibilityRole="button" accessibilityLabel={`${label}, ${note}`} onPress={onPress} style={{ flex: 1, minHeight: 64, borderRadius: radius.control, backgroundColor: main ? c.successBg : c.warningBg, boxShadow: `inset 0 0 0 1px ${alpha(color, 0.22)}`, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
      <Icon name={icon} size={24} color={color} />
      <View>
        <Txt v="headline" color={c.text}>
          {label}
        </Txt>
        <Txt v="label" color={c.textSecondary} tabular style={{ fontWeight: "400" }}>
          {note}
        </Txt>
      </View>
    </Press>
  );
}

function Card({ m, shown, onShow }: { m: Mistake; shown: boolean; onShow: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const { width: column, side } = useColumn();
  const width = column - pageInset * 2;
  const pictures = useQuestionPictures(m);
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 10, paddingBottom: 16, gap: 14 }}>
      <Press accessibilityRole="button" accessibilityLabel={m.question || t("aix.frame.one")} accessibilityHint={shown ? undefined : t("aix.solve.answer.show")} disabled={shown} onPress={onShow} ripple={false} style={{ borderRadius: radius.card, backgroundColor: c.paper, boxShadow: shadow.sm, overflow: "hidden", minHeight: 150, justifyContent: "center" }}>
        <QuestionPicture picture={pictures?.question ?? null} width={width} seed={m.id} />
      </Press>
      {shown ? (
        <>
          {m.answer ? (
            <Panel style={{ padding: 16, gap: 12 }}>
              <CardHead icon="checkCircle" hue="emerald" title={t("aix.solve.answer")} />
              <MathText text={m.answer} v="title" />
              {m.explanation ? <MathText text={m.explanation} v="callout" color={c.textSecondary} /> : null}
            </Panel>
          ) : m.explanation ? (
            <Panel style={{ padding: 16, gap: 12 }}>
              <CardHead icon="idea" hue="amber" title={t("aix.mis.explain")} />
              <MathText text={m.explanation} />
            </Panel>
          ) : null}
          {pictures?.original ? (
            <Panel style={{ overflow: "hidden" }}>
              <View style={{ padding: 16, paddingBottom: 12 }}>
                <CardHead icon="pen" hue="ink" title={t("aix.mis.side.original")} />
              </View>
              <QuestionPicture picture={pictures.original} width={width} maxHeight={260} seed={m.id} label={t("aix.mis.side.original")} />
            </Panel>
          ) : null}
          {m.answer ? null : <Button kind="tonal" icon="sparkle" title={t("aix.mis.ask")} onPress={() => void explainMistake(m).catch(() => undefined)} />}
        </>
      ) : null}
    </ScrollView>
  );
}
