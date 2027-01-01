/** Signs on a marked page, and everything that shows them: the page, the score, the list, one mark. */
import { useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import Animated, { ZoomIn } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { plainMath } from "../../lib/ai/math.ts";
import { answerBeside, INK, tally, type Mark } from "../../lib/study/marks.ts";
import type { DocState, PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { TextSheet } from "../edit-sheets.tsx";
import { Icon } from "../icons.tsx";
import { Button, Segmented, Sheet, Txt } from "../kit.tsx";
import { MathText } from "../math-text.tsx";
import { PageCrop } from "../page-crop.tsx";
import { Press } from "../press.tsx";
import { alpha, radius, useTheme } from "../theme.ts";

type Verdict = "right" | "wrong" | "unsure";

const STROKES = {
  right: ["M7 55C18 62 28 74 36 88C46 60 64 32 94 9"],
  /** Japan: a circle is right, a tick is wrong. */
  maru: ["M54 8C22 4 6 32 9 57C13 83 38 96 61 91C87 85 95 60 89 38C83 16 62 4 42 11"],
  wrong: ["M12 13C34 34 60 62 88 87", "M88 12C66 34 38 64 13 88"],
  unsure: ["M27 33C28 8 74 8 74 35C74 54 50 52 50 69", "M50 90L50 90.5"],
} as const;
/** Drawn larger than shown, so that the sign stays sharp when the page is zoomed. */
const SHARP = 3;

export function MarkSign({ verdict, size, color, halo }: { verdict: Verdict; size: number; color?: string; halo?: boolean }) {
  const { locale } = useApp();
  const paths = STROKES[verdict === "right" && locale === "ja" ? "maru" : verdict];
  const ink = color ?? INK[verdict];
  const big = halo ? SHARP : 1;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size * big} height={size * big} viewBox="-8 -8 116 116" style={{ transform: [{ scale: 1 / big }] }}>
        {halo ? paths.map((d) => <Path key={`h${d}`} d={d} stroke="#FFFFFF" strokeOpacity={0.9} strokeWidth={27} strokeLinecap="round" strokeLinejoin="round" fill="none" />) : null}
        {paths.map((d) => (
          <Path key={d} d={d} stroke={ink} strokeWidth={15} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        ))}
      </Svg>
    </View>
  );
}

/** Goes into `ZoomPaper`'s overlay. */
export function MarkOverlay({ marks, w, h }: { marks: readonly Mark[]; w: number; h: number }) {
  const { c } = useTheme();
  return (
    <>
      {marks.map((m) => {
        if (!m.at || m.verdict === "none") return null;
        const s = Math.max(15, m.size * w * 1.16);
        const beside = answerBeside(m, marks, w / Math.max(1, h));
        return (
          <View key={m.id} style={{ position: "absolute", left: 0, top: 0 }}>
            <Animated.View entering={ZoomIn.duration(170)} style={{ position: "absolute", left: m.at[0] * w - s / 2, top: m.at[1] * h - s / 2 }}>
              <MarkSign verdict={m.verdict} size={s} halo />
            </Animated.View>
            {beside ? (
              <View style={{ position: "absolute", left: beside.left * w, top: beside.top * h, height: beside.height * h, minWidth: beside.width * w, justifyContent: "center", alignItems: "center", borderRadius: 3, backgroundColor: alpha(c.paper, 0.92) }}>
                <Txt v="caption" lines={1} color={INK.wrong} style={{ fontSize: beside.size * w, lineHeight: beside.size * w * 1.35, fontWeight: "700", letterSpacing: 0 }}>
                  {beside.text}
                </Txt>
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}

function useSignColor(): (v: Verdict) => string {
  const { c } = useTheme();
  return (v) => (v === "right" ? c.success : v === "wrong" ? c.danger : c.warning);
}

/** 8/10, and how many of each. Opens the list. */
export function ScoreRow({ marks, note, onPress }: { marks: readonly Mark[]; note?: string; onPress: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const color = useSignColor();
  const n = tally(marks);
  const counts = [
    ["right", n.right],
    ["wrong", n.wrong],
    ["unsure", n.unsure + n.blank],
  ] as const;
  const label = t("aix.grade.score", { right: i18n.number(n.right), total: i18n.number(n.judged) });
  return (
    <Press accessibilityRole="button" accessibilityLabel={`${label}, ${t("aix.grade.list")}`} onPress={onPress} ripple={false} style={{ minHeight: 58, flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 20 }}>
      <Txt v="largeTitle" tabular lines={1}>
        {i18n.number(n.right)}
        <Txt v="title" color={c.textTertiary} tabular>
          {`/${i18n.number(n.judged)}`}
        </Txt>
      </Txt>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: "row", gap: 14 }}>
          {counts.map(([v, count]) =>
            count === 0 ? null : (
              <View key={v} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <MarkSign verdict={v} size={15} color={color(v)} />
                <Txt v="subhead" weight="600" tabular>
                  {i18n.number(count)}
                </Txt>
              </View>
            ),
          )}
        </View>
        {note ? (
          <Txt v="label" color={c.textTertiary} lines={2} style={{ fontWeight: "400" }}>
            {note}
          </Txt>
        ) : null}
      </View>
      <Txt v="subhead" color={c.primaryText} weight="600">
        {t("aix.grade.list")}
      </Txt>
    </Press>
  );
}

type Filter = "all" | "wrong" | "unsure";

export function MarkList({ docId, visible, marks, pages, onPick, onClose }: { docId: string; visible: boolean; marks: readonly Mark[]; pages: readonly PageState[]; onPick: (m: Mark) => void; onClose: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  // What is left for a question's picture between the sign and the chevron.
  const room = Math.min(useWindowDimensions().width, 640) - 40 - 28 - 22 - 18 - 24;
  const [filter, setFilter] = useState<Filter>("all");
  const color = useSignColor();
  const n = tally(marks);
  const rows = marks.filter((m) => filter === "all" || m.verdict === filter);
  const options = [
    { value: "all" as const, label: `${t("aix.grade.all")} ${i18n.number(marks.length)}` },
    { value: "wrong" as const, label: `${t("aix.grade.wrong")} ${i18n.number(n.wrong)}` },
    { value: "unsure" as const, label: `${t("aix.grade.unsure")} ${i18n.number(n.unsure + n.blank)}` },
  ];
  return (
    <Sheet visible={visible} onClose={onClose} title={t("aix.grade.list")} closeLabel={t("common.close")} background={c.bg}>
      <Segmented options={options} value={filter} onChange={setFilter} />
      {rows.length === 0 ? (
        <Txt v="callout" color={c.textTertiary} center style={{ paddingVertical: 28 }}>
          {t("aix.grade.empty")}
        </Txt>
      ) : null}
      {rows.map((m, i) => {
        const p = pages.findIndex((x) => x.key === m.key);
        const head = pages.length > 1 && (i === 0 || rows[i - 1]!.key !== m.key);
        const v: Verdict = m.verdict === "none" ? "unsure" : m.verdict;
        const wrote = m.answer ? t("aix.grade.wrote", { answer: plainMath(m.answer) }) : m.answer === null ? t("aix.grade.blank") : "";
        const right = m.correct && v !== "right" ? t("aix.grade.should", { answer: plainMath(m.correct) }) : "";
        return (
          <View key={m.id} style={{ gap: 8 }}>
            {head ? (
              <Txt v="footnote" color={c.textTertiary} style={{ marginTop: i === 0 ? 0 : 8 }}>
                {t("aix.page", { page: p + 1 })}
              </Txt>
            ) : null}
            <Press ground="surface" accessibilityRole="button" onPress={() => onPick(m)} feedback="highlight" style={{ minHeight: 56, borderRadius: radius.lg, backgroundColor: c.surface, flexDirection: "row", gap: 12, paddingHorizontal: 14, paddingVertical: 12 }}>
              <View style={{ width: 22, paddingTop: 2 }}>
                <MarkSign verdict={v} size={19} color={color(v)} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                {m.question ? (
                  <Txt v="callout" lines={2}>
                    {plainMath([m.number && (/^\d+$/.test(m.number) ? `${m.number}.` : m.number), m.question].filter(Boolean).join(" "))}
                  </Txt>
                ) : m.box && pages[p] ? (
                  <PageCrop docId={docId} page={pages[p]} boxes={[m.box]} marks={[]} width={room} maxHeight={64} minWide={0.8} label={t("aix.frame.one")} />
                ) : null}
                {wrote || right ? (
                  <Txt v="footnote" color={c.textSecondary} lines={2}>
                    {[wrote, right].filter(Boolean).join(" · ")}
                  </Txt>
                ) : null}
                {m.explanation && v !== "right" ? (
                  <Txt v="footnote" color={c.textTertiary} lines={3}>
                    {plainMath(m.explanation)}
                  </Txt>
                ) : null}
              </View>
              <Icon name="chevron" size={18} color={c.textTertiary} style={{ alignSelf: "center" }} />
            </Press>
          </View>
        );
      })}
    </Sheet>
  );
}

/** One question: what was written, what is right, and the verdict to change. */
export function MarkSheet({ docId, state, mark, added, adding, onChange, onRemove, onAdd, onClose }: { docId: string; state: DocState; mark: Mark | null; added: boolean; adding: boolean; onChange: (patch: Partial<Mark>) => void; onRemove: () => void; onAdd: () => void; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const color = useSignColor();
  const [typing, setTyping] = useState(false);
  // The sheet keeps what it shows while it slides away.
  const [last, setLast] = useState(mark);
  if (mark && mark !== last) setLast(mark);
  const m = mark ?? last;
  const page = m ? state.pages.find((p) => p.key === m.key) : undefined;
  if (!m) return null;
  const verdicts = [
    ["right", "aix.grade.right"],
    ["wrong", "aix.grade.wrong"],
    ["unsure", "aix.grade.unsure"],
  ] as const;
  return (
    <>
      <Sheet
        visible={mark !== null && !typing}
        onClose={onClose}
        title={m.number ? t("aix.frame.n", { n: m.number }) : t("aix.frame.one")}
        closeLabel={t("common.close")}
        footer={
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="dangerGhost" size="sm" title={t("aix.grade.remove")} onPress={onRemove} style={{ flex: 1 }} />
            {m.box && m.verdict !== "right" ? <Button kind="tonal" size="sm" icon={added ? "check" : "mistakeBook"} title={t(added ? "aix.solve.in" : "aix.solve.save")} disabled={added} loading={adding} onPress={onAdd} style={{ flex: 1.3 }} /> : null}
          </View>
        }
      >
        {page && m.box ? <PageCrop docId={docId} page={page} boxes={[m.box]} marks={[]} width={Math.min(width, 640) - 40} maxHeight={200} label={plainMath(m.question)} /> : m.question ? <MathText text={m.question} /> : null}
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 8 }}>
          {verdicts.map(([v, key]) => {
            const on = m.verdict === v;
            return (
              <Press
                key={v}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={t(key)}
                onPress={() => onChange({ verdict: v })}
                style={{ flex: 1, minHeight: 52, borderRadius: radius.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: on ? alpha(color(v), 0.14) : c.bgSecondary, borderWidth: 1.5, borderColor: on ? color(v) : "transparent" }}
              >
                <MarkSign verdict={v} size={18} color={on ? color(v) : c.textTertiary} />
                <Txt v="subhead" weight="600" color={on ? c.text : c.textSecondary} lines={1}>
                  {t(key)}
                </Txt>
              </Press>
            );
          })}
        </View>
        {m.answer !== undefined ? (
          <Line label={t("aix.grade.written")}>
            <MathText text={m.answer ?? t("aix.grade.blank")} color={m.answer === null ? c.textTertiary : c.text} />
          </Line>
        ) : null}
        <Press accessibilityRole="button" accessibilityLabel={t(m.correct ? "aix.grade.correct" : "aix.grade.correct.add")} accessibilityHint={t("common.edit")} onPress={() => setTyping(true)} feedback="highlight">
          <Line label={t("aix.grade.correct")} edit>
            {m.correct ? <MathText text={m.correct} /> : <Txt v="body" color={c.primaryText}>{t("aix.grade.correct.add")}</Txt>}
          </Line>
        </Press>
        {m.explanation && m.verdict !== "right" ? <MathText text={m.explanation} v="callout" color={c.textSecondary} /> : null}
      </Sheet>
      <TextSheet visible={typing} title={t("aix.grade.correct")} initial={m.correct ?? ""} allowEmpty saveLabel={t("common.done")} onClose={() => setTyping(false)} onSave={(v) => (setTyping(false), onChange({ correct: v.trim() || undefined }))} />
    </>
  );
}

function Line({ label, edit, children }: { label: string; edit?: boolean; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center", minHeight: 44 }}>
      <Txt v="footnote" color={c.textTertiary} style={{ width: 88 }}>
        {label}
      </Txt>
      <View style={{ flex: 1 }}>{children}</View>
      {edit ? <Icon name="edit" size={18} color={c.textTertiary} /> : null}
    </View>
  );
}
