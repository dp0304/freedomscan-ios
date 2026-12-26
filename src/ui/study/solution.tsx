/** A solution that is uncovered step by step: hints, then the way, then the answer. */
import type { PracticeResult, SolveResult } from "@freedomscan/ai";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { partsOf } from "../../lib/study/solution.ts";
import { useApp } from "../../state/app.tsx";
import { Panel } from "../art.tsx";
import { Icon } from "../icons.tsx";
import { Button, StatusPill, TextLink, Txt } from "../kit.tsx";
import { MathText } from "../math-text.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import { CardHead } from "./card-head.tsx";

const pad = { padding: 16, gap: 14 } as const;

export function Solution({ result, arriving, hintsFirst, hintsOnly }: { result: SolveResult; /** More is on its way. */ arriving: boolean; hintsFirst: boolean; hintsOnly: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [shown, setShown] = useState(1);
  const [way, setWay] = useState(!hintsFirst);
  const [answer, setAnswer] = useState(!hintsFirst);
  const { hints, steps } = partsOf(result.steps, hintsFirst || hintsOnly);
  // In hints-only answers every step is a hint, whatever the model called it.
  const tips = hintsOnly ? [...hints, ...steps] : hints;
  const rest = hintsOnly ? [] : steps;
  const visible = tips.slice(0, shown);
  return (
    <>
      {tips.length > 0 ? (
        <Panel style={pad}>
          <CardHead icon="idea" hue="amber" title={t("aix.solve.hints")} note={tips.length > 1 ? `${Math.min(shown, tips.length)} / ${tips.length}` : undefined} />
          <MathText steps={visible} />
          {shown < tips.length ? <Button size="sm" kind="tonal" icon="idea" title={t("aix.solve.hint.more")} onPress={() => setShown(shown + 1)} /> : null}
        </Panel>
      ) : null}
      {rest.length > 0 && way ? (
        <Panel style={pad}>
          <CardHead icon="list" hue="cobalt" title={t("aix.solve.steps")} />
          <MathText steps={rest} />
        </Panel>
      ) : null}
      {rest.length > 0 && !way ? <Cover icon="list" title={t("aix.solve.steps.show")} onPress={() => setWay(true)} /> : null}
      {result.answer && !arriving ? (
        answer ? (
          <Panel style={pad}>
            <CardHead icon="checkCircle" hue="emerald" title={t("aix.solve.answer")} />
            <MathText text={result.answer} v="title" />
            {result.sure === "low" ? <StatusPill tone="warning" icon="warning" label={t("aix.solve.unsure")} /> : null}
          </Panel>
        ) : (
          <Cover icon="eye" title={t("aix.solve.answer.show")} onPress={() => setAnswer(true)} />
        )
      ) : null}
      {result.knowledgePoints.length > 0 && !arriving ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }} accessibilityLabel={`${t("aix.solve.points")}: ${result.knowledgePoints.join(", ")}`} accessible>
          <Txt v="footnote" color={c.textTertiary} style={{ marginRight: 2 }}>
            {t("aix.solve.points")}
          </Txt>
          {result.knowledgePoints.map((k) => (
            <View key={k} style={{ backgroundColor: c.bgSecondary, borderRadius: radius.full, paddingHorizontal: 11, paddingVertical: 5 }}>
              <Txt v="footnote" color={c.textSecondary} weight="600">
                {k}
              </Txt>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

/** Something that is there but covered: the pupil decides when to look. */
export function Cover({ icon, title, onPress }: { icon: "list" | "eye"; title: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={{ minHeight: 54, borderRadius: radius.card, backgroundColor: c.bgSecondary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
      <Icon name={icon} size={20} color={c.textSecondary} />
      <Txt v="callout" weight="600" color={c.text}>
        {title}
      </Txt>
    </Press>
  );
}

export function Exercises({ result, action }: { result: PracticeResult; action?: ReactNode }) {
  const { t } = useApp();
  return (
    <Panel style={pad}>
      <CardHead icon="refresh" hue="sky" title={t("aix.solve.similar")} />
      <View style={{ gap: 20 }}>
        {result.exercises.map((e, i) => (
          <Exercise key={i} n={i + 1} text={e.text} hint={e.hint} answer={e.answer} />
        ))}
      </View>
      {action}
    </Panel>
  );
}

function Exercise({ n, text, hint, answer }: { n: number; text: string; hint: string; answer: string }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [open, setOpen] = useState({ hint: false, answer: false });
  // One text instead of three: with formulas each would be a page of its own.
  const all = [text, open.hint ? `**${t("aix.solve.similar.hint")}** ${hint}` : "", open.answer ? `**${t("aix.solve.answer")}** ${answer}` : ""].filter(Boolean).join("\n\n");
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <Txt v="body" weight="700" color={c.primaryText} tabular style={{ minWidth: 14 }}>
        {n}
      </Txt>
      <View style={{ flex: 1, gap: 8 }}>
        <MathText text={all} />
        <View style={{ flexDirection: "row", gap: 20 }}>
          {hint && !open.hint ? <TextLink label={t("aix.solve.similar.hint")} onPress={() => setOpen({ ...open, hint: true })} /> : null}
          {answer && !open.answer ? <TextLink label={t("aix.solve.answer.show")} onPress={() => setOpen({ ...open, answer: true })} /> : null}
        </View>
      </View>
    </View>
  );
}
