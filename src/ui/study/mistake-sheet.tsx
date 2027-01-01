/** A question of the notebook opened: what it asked, what is right, why it went wrong. Everything can be changed here. */
import { router } from "expo-router";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import type { Mistake } from "../../lib/study/mistakes.ts";
import { questionPictures, useQuestionPictures } from "../../state/mistakes.ts";
import { updateMistake } from "../../native/mistakes.ts";
import { useApp } from "../../state/app.tsx";
import { TextSheet } from "../edit-sheets.tsx";
import { toastError } from "../errors.ts";
import { Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Button, Segmented, Sheet, Txt } from "../kit.tsx";
import { MathText } from "../math-text.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import { AboutPills } from "./about.tsx";
import { QuestionPicture, Steps, useReviewText } from "./mistake-card.tsx";

/** The solver with this question; what it finds comes back into the notebook. */
export async function explainMistake(m: Mistake): Promise<void> {
  const { question } = await questionPictures(m);
  router.push(`/tools/solve?photo=${encodeURIComponent(question.uri)}&mistake=${m.id}` as never);
}

export function MistakeSheet({ mistake, onReview, onRemove, onClose }: { mistake: Mistake | null; onReview: (m: Mistake) => void; onRemove: (m: Mistake) => void; onClose: () => void }) {
  // The sheet keeps what it shows while it slides away.
  const [last, setLast] = useState(mistake);
  if (mistake && mistake !== last) setLast(mistake);
  const m = mistake ?? last;
  return m ? <Opened key={m.id} m={m} visible={mistake !== null} onReview={onReview} onRemove={onRemove} onClose={onClose} /> : null;
}

function Opened({ m, visible, onReview, onRemove, onClose }: { m: Mistake; visible: boolean; onReview: (m: Mistake) => void; onRemove: (m: Mistake) => void; onClose: () => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const width = Math.min(useWindowDimensions().width, 640) - 40;
  const pictures = useQuestionPictures(m);
  const review = useReviewText()(m);
  const [side, setSide] = useState<"question" | "original">("question");
  const [typing, setTyping] = useState<"answer" | "explanation" | null>(null);
  const change = async (patch: Parameters<typeof updateMistake>[2]) => {
    try {
      await updateMistake(app, m.id, patch);
    } catch (e) {
      toastError(t, e);
    }
  };
  const picture = pictures ? (side === "original" ? pictures.original : pictures.question) : null;
  return (
    <>
      <Sheet
        visible={visible && typing === null}
        onClose={onClose}
        title={m.doc.title}
        closeLabel={t("common.close")}
        background={c.bg}
        footer={
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="dangerGhost" title={t("aix.mis.remove")} onPress={() => onRemove(m)} style={{ flex: 1 }} />
            <Button kind="primary" icon="refresh" title={t("aix.mis.review.one")} onPress={() => onReview(m)} style={{ flex: 1.4 }} />
          </View>
        }
      >
        <View style={{ borderRadius: radius.lg, overflow: "hidden" }}>
          <QuestionPicture picture={picture} width={width} maxHeight={320} seed={m.id} label={m.question || t("aix.frame.one")} />
        </View>
        {pictures?.original ? (
          <Segmented
            options={[
              { value: "question", label: t("aix.mis.side.question") },
              { value: "original", label: t("aix.mis.side.original") },
            ]}
            value={side}
            onChange={setSide}
          />
        ) : null}
        <Surface style={{ borderRadius: radius.lg, backgroundColor: c.surface, overflow: "hidden" }}>
          <Entry label={t("aix.solve.answer")} text={m.answer} add={t("aix.mis.answer.add")} onEdit={() => setTyping("answer")} />
          <View style={{ height: 1, backgroundColor: c.border, marginLeft: 16 }} />
          <Entry label={t("aix.mis.explain")} text={m.explanation} add={t("aix.mis.explain.add")} onEdit={() => setTyping("explanation")} />
        </Surface>
        {m.answer && m.explanation ? null : <Button kind="tonal" icon="sparkle" title={t("aix.mis.ask")} onPress={() => (onClose(), void explainMistake(m).catch((e) => toastError(t, e)))} />}
        <AboutPills value={{ subject: m.subject, cause: m.cause, points: m.points }} onChange={(p) => void change(p)} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Steps m={m} />
          <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
            {[review.mastered || review.due ? review.text : t("aix.mis.next", { date: review.text }), m.source, i18n.date(m.added)].filter(Boolean).join(" · ")}
          </Txt>
        </View>
      </Sheet>
      <TextSheet visible={typing === "answer"} title={t("aix.solve.answer")} initial={m.answer} multiline allowEmpty onSave={(answer) => void change({ answer })} onClose={() => setTyping(null)} />
      <TextSheet visible={typing === "explanation"} title={t("aix.mis.explain")} initial={m.explanation} multiline allowEmpty onSave={(explanation) => void change({ explanation })} onClose={() => setTyping(null)} />
    </>
  );
}

function Entry({ label, text, add, onEdit }: { label: string; text: string; add: string; onEdit: () => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={text ? `${label}: ${text}` : add} onPress={onEdit} feedback="highlight" style={{ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}>
      <View style={{ flex: 1, gap: 3 }}>
        {text ? (
          <Txt v="footnote" color={c.textTertiary}>
            {label}
          </Txt>
        ) : null}
        {text ? (
          <MathText text={text} />
        ) : (
          <Txt v="callout" color={c.primaryText}>
            {add}
          </Txt>
        )}
      </View>
      <Icon name={text ? "edit" : "plus"} size={18} color={c.textTertiary} />
    </Press>
  );
}
