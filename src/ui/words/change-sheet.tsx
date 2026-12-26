/** 協改: one thing of the document and what it shall become, with every way it is written there. */
import type { OcrPage, TextEdit } from "@freedomscan/core";
import type { HueName } from "@freedomscan/ui/tokens";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { lineEdit, replaceValue } from "../../lib/words/changes.ts";
import type { PrintedLine } from "../../lib/words/plan.ts";
import type { DocValue, ValueKind } from "../../lib/words/values.ts";
import { useApp } from "../../state/app.tsx";
import { Calendar } from "../calendar.tsx";
import type { IconName } from "../icons.tsx";
import { Button, Segmented, Sheet, TextField, Txt } from "../kit.tsx";
import { radius, useTheme } from "../theme.ts";
import { ChangeText } from "./change.tsx";

export const VALUE_LOOK: Record<ValueKind, { icon: IconName; hue: HueName }> = {
  name: { icon: "user", hue: "violet" },
  company: { icon: "company", hue: "cobalt" },
  date: { icon: "calendar", hue: "emerald" },
  amount: { icon: "money", hue: "amber" },
  phone: { icon: "phone", hue: "sky" },
  email: { icon: "mail", hue: "pink" },
};

export type Target = { type: "value"; value: DocValue; /** Index in `value.found` of the place that was tapped. */ place?: number } | { type: "line"; page: number; line: PrintedLine };
export interface Decided {
  to: string;
  /** As it was typed or picked. */
  raw: string;
  edits: TextEdit[];
}

export function ChangeSheet({ target, pages, before, onSet, onClear, onClose }: { target: Target | null; pages: readonly OcrPage[]; /** What it was set to already. */ before: string | null; onSet: (d: Decided) => void; /** Gives the change up, when there is one. */ onClear?: () => void; onClose: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  // The last target stays while the sheet moves out.
  const [shown, setShown] = useState(target);
  const [to, setTo] = useState("");
  const [only, setOnly] = useState(false);
  useEffect(() => {
    if (!target) return;
    setShown(target);
    setTo(before ?? (target.type === "line" ? target.line.text : ""));
    setOnly(false);
  }, [target]);
  const value = shown?.type === "value" ? shown.value : null;
  const place = shown?.type === "value" && shown.place !== undefined ? shown.value.found[shown.place] : undefined;
  const edits = useMemo((): TextEdit[] => {
    if (!shown) return [];
    if (shown.type === "line") {
      const e = lineEdit(shown.page, shown.line, to);
      return e ? [e] : [];
    }
    return to.trim() ? replaceValue(shown.value, to, pages, only ? place : undefined) : [];
  }, [shown, to, only, place, pages]);
  // 25,000元 and 貳萬伍仟元整 both change, each in its own way: seen before it is done.
  const forms = useMemo(() => edits.filter((e, i) => edits.findIndex((x) => x.before === e.before && x.after === e.after) === i), [edits]);
  const onPages = value ? [...new Set(value.found.map((f) => f.page))] : [];

  return (
    <Sheet
      visible={target !== null}
      onClose={onClose}
      title={shown?.type === "line" ? t("aix.co.line") : t("aix.co.change", { text: value?.text ?? "" })}
      closeLabel={t("common.close")}
      footer={
        <View style={{ flexDirection: "row", gap: 10 }}>
          {onClear ? <Button kind="secondary" title={t("aix.co.unset")} onPress={onClear} style={{ flex: 1 }} /> : null}
          <Button title={t("aix.co.set")} disabled={edits.length === 0} onPress={() => onSet({ to: value?.kind === "date" ? i18n.date(to, "long") : value?.kind === "amount" && edits[0]?.after ? edits[0].after : to.trim(), raw: to, edits })} style={{ flex: 1.4 }} />
        </View>
      }
    >
      <View style={{ gap: 14 }}>
        {value ? (
          <Txt v="footnote" color={c.textSecondary}>
            {[t("aix.co.places", { count: value.found.length }), pages.length > 1 ? onPages.slice(0, 5).map((page) => t("aix.page", { page: i18n.number(page) })).join(" ") : ""].filter(Boolean).join(" · ")}
          </Txt>
        ) : null}
        {value?.kind === "date" ? (
          <Calendar key={value.value} value={to || value.value} onChange={setTo} />
        ) : (
          <TextField
            value={to}
            onChangeText={setTo}
            autoFocus
            multiline={shown?.type === "line"}
            placeholder={value ? (value.kind === "amount" ? i18n.number(Number(value.value)) : value.text) : t("aix.co.line.empty")}
            accessibilityLabel={t("aix.co.to")}
            keyboardType={value?.kind === "amount" ? "decimal-pad" : value?.kind === "phone" ? "phone-pad" : value?.kind === "email" ? "email-address" : "default"}
            autoCapitalize={value?.kind === "email" ? "none" : undefined}
          />
        )}
        {place && value && value.found.length > 1 ? (
          <Segmented<string>
            value={only ? "one" : "all"}
            onChange={(v) => setOnly(v === "one")}
            options={[
              { value: "all", label: t("aix.co.all", { count: value.found.length }) },
              { value: "one", label: t("aix.co.one") },
            ]}
          />
        ) : null}
        {forms.length > 0 ? (
          <View style={{ borderRadius: radius.md, backgroundColor: c.bgSecondary, paddingHorizontal: 14, paddingVertical: 12, gap: 8 }}>
            {forms.slice(0, 5).map((e) => (
              <ChangeText key={e.id} before={e.before} after={e.after} v="callout" lines={3} />
            ))}
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}
