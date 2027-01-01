/** A form made from the fields of a template (`Slot`): the design says what can be filled in, in the app's language. */
import type { Slot } from "@freedomscan/studio/compose";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { coordsText, parseCoords } from "../../lib/pictures/place.ts";
import type { PageLang } from "../../lib/pictures/lang.ts";
import { useApp } from "../../state/app.tsx";
import { Calendar } from "../calendar.tsx";
import { Icon } from "../icons.tsx";
import { Chip, IconButton, TextField, TextLink, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";

export type SlotValues = Record<string, unknown>;

export function SlotForm({
  slots,
  values,
  onChange,
  lang,
  sample = {},
  skip = [],
  extra,
}: {
  slots: readonly Slot[];
  values: SlotValues;
  /** Comes a moment after typing. */
  onChange: (values: SlotValues) => void;
  lang: PageLang;
  /** Shown in empty fields as an example. */
  sample?: SlotValues;
  /** Fields the screen asks for in another way. */
  skip?: readonly string[];
  /** Under the field of this key: a button that fills it, ready phrases. */
  extra?: Partial<Record<string, ReactNode>>;
}) {
  const [draft, setDraft] = useState(values);
  const told = useRef(values);
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ draft, onChange });
  latest.current = { draft, onChange };
  // Filled in from outside (position, a phrase): the form follows.
  useEffect(() => {
    if (values === told.current) return;
    told.current = values;
    setDraft(values);
  }, [values]);
  const flush = () => {
    if (wait.current) clearTimeout(wait.current);
    if (!wait.current) return;
    wait.current = null;
    told.current = latest.current.draft;
    latest.current.onChange(latest.current.draft);
  };
  // Closed while the last letters were still waiting.
  useEffect(() => flush, []);
  const set = (key: string, v: unknown) => {
    setDraft((d) => ({ ...d, [key]: v }));
    if (wait.current) clearTimeout(wait.current);
    wait.current = setTimeout(flush, 260);
  };
  const { t } = useApp();
  const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
  const example = (key: string) => (text(sample[key]) ? t("pi.form.eg", { value: text(sample[key]) }) : undefined);
  return (
    <View style={{ gap: 16 }}>
      {slots
        .filter((s) => !skip.includes(s.key) && s.kind !== "photo")
        .map((s) => (
          <View key={s.key} style={{ gap: 8 }}>
            {s.kind === "list" ? (
              <Lines slot={s} value={draft[s.key] as { label: string; value: string }[] | undefined} onChange={(v) => set(s.key, v)} lang={lang} />
            ) : s.kind === "date" ? (
              <DateField label={s.label[lang]} value={text(draft[s.key]) || null} onChange={(v) => set(s.key, v)} />
            ) : s.kind === "coords" ? (
              <CoordsField label={s.label[lang]} value={draft[s.key] as { lat: number; lon: number } | undefined} onChange={(v) => set(s.key, v)} />
            ) : s.choices ? (
              <View style={{ gap: 8 }}>
                <Txt v="subhead">{s.label[lang]}</Txt>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {s.choices.map((c) => (
                    <Chip key={c.value} label={c.label[lang]} selected={draft[s.key] === c.value} onPress={() => set(s.key, c.value)} />
                  ))}
                </View>
              </View>
            ) : (
              <TextField
                label={s.label[lang]}
                value={text(draft[s.key])}
                onChangeText={(v) => set(s.key, s.kind === "number" ? (v.trim() === "" ? undefined : v) : v)}
                placeholder={s.hint?.[lang] ?? example(s.key)}
                keyboardType={s.kind === "number" ? "numbers-and-punctuation" : "default"}
                multiline={s.kind === "lines"}
              />
            )}
            {extra?.[s.key] ?? null}
          </View>
        ))}
    </View>
  );
}

export function DateField({ label, value, onChange }: { label: string; value: string | null; onChange: (iso: string | undefined) => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Txt v="subhead">{label}</Txt>
      <Press ground="surface" accessibilityRole="button" accessibilityLabel={`${label}, ${value ? i18n.date(value, "long") : t("pi.form.noDate")}`} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ minHeight: 50, borderRadius: radius.md, borderWidth: open ? 2 : 1, borderColor: open ? c.primary : c.borderControl, backgroundColor: c.surface, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10, overflow: "hidden" }}>
        <Txt v="body" color={value ? c.text : c.textTertiary} style={{ flex: 1 }}>
          {value ? i18n.date(value, "long") : t("pi.form.noDate")}
        </Txt>
        <Icon name="calendar" size={20} color={c.textSecondary} />
      </Press>
      {open ? (
        <View style={{ borderRadius: radius.md, backgroundColor: c.bgSecondary, padding: 8 }}>
          <Calendar
            value={value}
            onChange={(d) => {
              onChange(d);
              setOpen(false);
            }}
          />
          {value ? (
            <View style={{ alignItems: "center", paddingVertical: 6 }}>
              <TextLink label={t("di.clearDate")} onPress={() => (onChange(undefined), setOpen(false))} />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function CoordsField({ label, value, onChange }: { label: string; value: { lat: number; lon: number } | undefined; onChange: (v: { lat: number; lon: number } | undefined) => void }) {
  const { t } = useApp();
  const [text, setText] = useState(value ? coordsText(value) : "");
  const key = value ? coordsText(value) : "";
  const mine = useRef(key);
  useEffect(() => {
    if (key === mine.current) return;
    mine.current = key;
    setText(key);
  }, [key]);
  const ok = text.trim() === "" || parseCoords(text) !== null;
  return (
    <TextField
      label={label}
      value={text}
      onChangeText={(v) => {
        setText(v);
        const c = parseCoords(v);
        if (!c && v.trim() !== "") return;
        mine.current = c ? coordsText(c) : "";
        onChange(c ?? undefined);
      }}
      placeholder="25.03396, 121.56447"
      keyboardType="numbers-and-punctuation"
      error={ok ? null : t("pi.form.coords")}
    />
  );
}

/** Rows of one's own: a word and what stands behind it. */
function Lines({ slot, value = [], onChange, lang }: { slot: Slot; value?: { label: string; value: string }[]; onChange: (v: { label: string; value: string }[] | undefined) => void; lang: PageLang }) {
  const { t } = useApp();
  const [a, b] = slot.fields ?? [];
  const set = (i: number, part: Partial<{ label: string; value: string }>) => onChange(value.map((r, k) => (k === i ? { ...r, ...part } : r)));
  return (
    <View style={{ gap: 8 }}>
      <Txt v="subhead">{slot.label[lang]}</Txt>
      {value.map((r, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <View style={{ width: 104 }}>
            <TextField value={r.label} onChangeText={(v) => set(i, { label: v })} placeholder={a?.label[lang]} accessibilityLabel={`${a?.label[lang]} ${i + 1}`} />
          </View>
          <View style={{ flex: 1 }}>
            <TextField value={r.value} onChangeText={(v) => set(i, { value: v })} placeholder={b?.label[lang]} accessibilityLabel={`${b?.label[lang]} ${i + 1}`} />
          </View>
          <IconButton icon="close" size={36} label={t("common.delete")} onPress={() => onChange(value.length > 1 ? value.filter((_, k) => k !== i) : undefined)} />
        </View>
      ))}
      {value.length < 4 ? (
        <View style={{ alignItems: "flex-start" }}>
          <Chip icon="plus" label={t("pi.form.addLine")} onPress={() => onChange([...value, { label: "", value: "" }])} />
        </View>
      ) : null}
    </View>
  );
}
