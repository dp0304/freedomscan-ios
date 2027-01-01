/** One question of the notebook: its picture, what it is about, and how far the reviews are. */
import { subjectName } from "@freedomscan/core";
import { MISTAKE_REVIEW_INTERVAL_DAYS } from "@freedomscan/schema";
import { Image } from "expo-image";

import { plainMath } from "../../lib/ai/math.ts";
import type { Mistake } from "../../lib/study/mistakes.ts";
import { isoDate } from "../../lib/time.ts";
import type { Picture } from "../../native/mistakes.ts";
import { useApp } from "../../state/app.tsx";
import { useQuestionPictures } from "../../state/mistakes.ts";
import { Surface, View } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { PaperLines } from "../paper.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";

const EDGE = 10;

/** A picture of a question at a size that can be read: as wide as the card, tall ones are cut at the bottom. */
export function QuestionPicture({ picture, width, maxHeight = Infinity, seed, label }: { picture: Picture | null; width: number; maxHeight?: number; seed: string; label?: string }) {
  const { c } = useTheme();
  const inner = width - EDGE * 2;
  const full = picture ? (inner * picture.height) / Math.max(1, picture.width) : Math.min(maxHeight, 96) - EDGE * 2;
  const height = Math.max(56, Math.min(maxHeight, full + EDGE * 2));
  return (
    <Surface accessible={!!label} accessibilityRole={label ? "image" : undefined} accessibilityLabel={label} style={{ width, height, overflow: "hidden", backgroundColor: c.paper, paddingHorizontal: EDGE, paddingTop: full + EDGE * 2 > height ? EDGE : 0, justifyContent: full + EDGE * 2 > height ? "flex-start" : "center" }}>
      {picture ? <Image source={{ uri: picture.uri }} style={{ width: inner, height: full }} contentFit="fill" recyclingKey={picture.uri} transition={100} accessibilityIgnoresInvertColors /> : <PaperLines width={inner} height={full} seed={seed} />}
    </Surface>
  );
}

export function useReviewText(): (m: Mistake) => { text: string; due: boolean; mastered: boolean } {
  const { t, i18n } = useApp();
  return (m) => {
    const next = m.schedule.nextReviewDate;
    if (m.schedule.status === "mastered" || !next) return { text: t("aix.mis.learned"), due: false, mastered: true };
    const due = next <= isoDate();
    return { text: due ? t("aix.mis.due") : i18n.relativeDays(next), due, mastered: false };
  };
}

/** Five reviews until it sits. */
export function Steps({ m }: { m: Mistake }) {
  const { c } = useTheme();
  const all = MISTAKE_REVIEW_INTERVAL_DAYS.length;
  const done = m.schedule.status === "mastered" ? all : Math.min(m.schedule.step, all);
  return (
    <View style={{ flexDirection: "row", gap: 3 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: all }, (_, i) => (
        <View key={i} style={{ width: 9, height: 4, borderRadius: 2, backgroundColor: i < done ? c.success : c.borderStrong }} />
      ))}
    </View>
  );
}

export function MistakeCard({ m, width, onPress }: { m: Mistake; width: number; onPress: () => void }) {
  const { t, locale } = useApp();
  const { c, shadow } = useTheme();
  const pictures = useQuestionPictures(m);
  const review = useReviewText()(m);
  const subject = subjectName(m.subject, locale) ?? m.subject;
  const about = m.points[0] ?? (m.cause ? t(`mistake.cause.${m.cause}`) : "");
  const name = [subject, about].filter(Boolean).join(" · ") || t("aix.mis.one");
  return (
    <Press ground="surface" accessibilityRole="button" accessibilityLabel={[name, plainMath(m.question), review.text].filter(Boolean).join(", ")} onPress={onPress} scaleOnAndroid ripple={false} style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, overflow: "hidden" }}>
      <QuestionPicture picture={pictures?.question ?? null} width={width} maxHeight={132} seed={m.id} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, paddingHorizontal: 14, borderTopWidth: 1, borderTopColor: c.border }}>
        <Txt v="subhead" weight="600" lines={1} style={{ flex: 1 }}>
          {name}
        </Txt>
        <Steps m={m} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {review.mastered ? <Icon name="check" size={14} color={c.success} /> : null}
          <Txt v="footnote" weight={review.due ? "600" : "400"} color={review.mastered ? c.success : review.due ? c.warning : c.textTertiary} tabular>
            {review.text}
          </Txt>
        </View>
      </View>
    </Press>
  );
}
