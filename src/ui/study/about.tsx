/** What a mistake is about: subject, why it went wrong, topics. Three small buttons, each with its sheet. */
import { SUBJECTS, subjectName } from "@freedomscan/core";
import { MistakeCause } from "@freedomscan/schema";
import { useState } from "react";
import { View } from "react-native";
import { useApp } from "../../state/app.tsx";
import { ChoiceSheet, TextSheet } from "../edit-sheets.tsx";
import { Chip, Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { isCjkText, radius, useTheme } from "../theme.ts";

export interface About {
  /** Subject id of core, or the user's own word. */
  subject: string;
  cause: MistakeCause | null;
  points: string[];
}
const OTHER = "other";
const NONE = "none";
export const splitPoints = (s: string): string[] => [...new Set(s.split(/[,，、;；\n]/).map((x) => x.trim()).filter(Boolean))];

/** The language of the country and what everybody has at school first. */
function subjectsFirst(locale: string) {
  const own = locale.startsWith("zh") ? "chinese" : locale === "ja" ? "japanese" : locale === "ko" ? "korean" : "english";
  const order = [own, "math", "english", "science", "physics", "chemistry", "biology", "history", "geography", "social"];
  const rank = (id: string) => (order.indexOf(id) + order.length + 1) % (order.length + 1);
  return [...SUBJECTS].sort((a, b) => rank(a.id) - rank(b.id));
}

function Tile({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press ground={on ? "surface" : undefined} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label} onPress={onPress} style={{ flexGrow: 1, flexBasis: "29%", minHeight: 50, paddingHorizontal: 8, borderRadius: radius.control, backgroundColor: on ? c.chosen : c.bgSecondary, borderWidth: 1.5, borderColor: on ? c.chosen : "transparent", alignItems: "center", justifyContent: "center" }}>
      <Txt v="callout" weight={on ? "600" : "500"} color={on ? c.onChosen : c.text} lines={1}>
        {label}
      </Txt>
    </Press>
  );
}

export function AboutPills({ value, onChange, center }: { value: About; onChange: (patch: Partial<About>) => void; center?: boolean }) {
  const { t, locale } = useApp();
  const [open, setOpen] = useState<"subject" | "own" | "cause" | "points" | null>(null);
  const close = () => setOpen(null);
  const known = SUBJECTS.some((s) => s.id === value.subject);
  const points = value.points.join(isCjkText() ? "、" : ", ");
  return (
    <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: center ? "center" : "flex-start" }}>
        <Chip icon="book" selected={value.subject !== ""} label={value.subject ? (subjectName(value.subject, locale) ?? value.subject) : t("field.subject")} onPress={() => setOpen("subject")} />
        <Chip icon="help" selected={value.cause !== null} label={value.cause ? t(`mistake.cause.${value.cause}`) : t("field.cause")} onPress={() => setOpen("cause")} />
        <Chip icon="idea" selected={value.points.length > 0} label={points || t("aix.solve.points")} onPress={() => setOpen("points")} />
      </View>
      <Sheet visible={open === "subject"} onClose={close} title={t("field.subject")} closeLabel={t("common.close")}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingBottom: 6 }}>
          {[...subjectsFirst(locale).map((s) => ({ value: s.id, label: s.names[locale] })), { value: OTHER, label: known || !value.subject ? t("aix.mis.subject.other") : value.subject }, { value: NONE, label: t("aix.mis.none") }].map((s) => (
            <Tile
              key={s.value}
              label={s.label}
              on={s.value === (known ? value.subject : value.subject ? OTHER : NONE)}
              onPress={() => {
                if (s.value === OTHER) return setOpen("own");
                close();
                onChange({ subject: s.value === NONE ? "" : s.value });
              }}
            />
          ))}
        </View>
      </Sheet>
      <TextSheet visible={open === "own"} title={t("field.subject")} initial={known ? "" : value.subject} onSave={(v) => onChange({ subject: v })} onClose={close} />
      <ChoiceSheet
        visible={open === "cause"}
        title={t("aix.mis.why")}
        value={value.cause ?? NONE}
        options={[...MistakeCause.options.map((v) => ({ value: v as string, label: t(`mistake.cause.${v}`) })), { value: NONE, label: t("aix.mis.none") }]}
        onPick={(v) => onChange({ cause: MistakeCause.safeParse(v).data ?? null })}
        onClose={close}
      />
      <TextSheet visible={open === "points"} title={t("aix.solve.points")} initial={points} placeholder={t("aix.mis.points.ph")} allowEmpty onSave={(v) => onChange({ points: splitPoints(v) })} onClose={close} />
    </>
  );
}
