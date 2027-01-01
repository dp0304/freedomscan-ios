/** The fields of a template as a form: every kind of field gets the keyboard or the picker it needs. */
import type { Slot } from "@freedomscan/studio/compose";
import { useRef, useState, type ReactNode } from "react";
import { type KeyboardTypeOptions } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { fieldsOf, isFilled, monthOf, nameOf, READY, type Spot, type Values } from "../../lib/papers/form.ts";
import type { PageLang } from "../../lib/pictures/lang.ts";
import { useApp } from "../../state/app.tsx";
import { Surface, View } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Button, Chip, IconButton, TextField, Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { DateField } from "../pictures/slot-form.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { MonthField } from "./month-field.tsx";

const str = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** Languages: labels in the app's, examples and ready words in the page's. */
export interface FormLang {
  app: PageLang;
  page: PageLang;
}
interface FieldProps {
  template: string;
  slot: Slot;
  value: unknown;
  onChange: (v: unknown) => void;
  lang: FormLang;
  /** What the example page has here. */
  sample: unknown;
  /** Opened from the page: this is what was tapped. */
  focus?: Spot | null;
}

const KEYBOARD: Record<string, KeyboardTypeOptions> = { phone: "phone-pad", principalPhone: "phone-pad", agentPhone: "phone-pad", email: "email-address", website: "url", days: "decimal-pad", amount: "decimal-pad" };
const PLAIN = new Set(["email", "website"]);

export function PaperField({ template, slot, value, onChange, lang, sample, focus }: FieldProps) {
  const { t } = useApp();
  const label = slot.label[lang.app];
  if (slot.kind === "list") {
    if (!slot.fields) return <Lines label={label} value={value} onChange={onChange} sample={sample} autoFocus={focus?.slot === slot.key} />;
    if (slot.key === "facts") return <Pairs slot={slot} value={value} onChange={onChange} lang={lang} sample={sample} />;
    return <Entries template={template} slot={slot} value={value} onChange={onChange} lang={lang} sample={sample} focus={focus} />;
  }
  if (slot.kind === "date") return <DateField label={label} value={str(value) || null} onChange={onChange} />;
  if (slot.choices)
    return (
      <View style={{ gap: 8 }}>
        <Txt v="subhead">{label}</Txt>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {slot.choices.map((c) => (
            <Chip key={c.value} label={c.label[lang.app]} selected={value === c.value} onPress={() => onChange(value === c.value ? undefined : c.value)} />
          ))}
        </View>
      </View>
    );
  const ready = READY[`${template}.${slot.key}`]?.[lang.page];
  const example = str(sample).split("\n")[0];
  return (
    <View style={{ gap: 8 }}>
      <TextField
        label={label}
        value={str(value)}
        onChangeText={onChange}
        placeholder={example ? t("pi.form.eg", { value: example }) : undefined}
        helper={slot.hint?.[lang.app]}
        keyboardType={KEYBOARD[slot.key] ?? (slot.kind === "number" || slot.kind === "money" ? "decimal-pad" : undefined)}
        autoCapitalize={PLAIN.has(slot.key) ? "none" : undefined}
        autoCorrect={PLAIN.has(slot.key) ? false : undefined}
        multiline={slot.kind === "lines"}
        autoFocus={focus?.slot === slot.key}
      />
      {ready ? <Ready words={ready} on={str(value)} onPick={onChange} /> : null}
    </View>
  );
}

function Ready({ words, on, onPick }: { words: readonly string[]; on: string; onPick: (v: string) => void }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {words.map((w) => (
        <Chip key={w} label={w} selected={w === on} onPress={() => onPick(w === on ? "" : w)} />
      ))}
    </View>
  );
}

/** A list of sentences: a line of text each. */
function Lines({ label, value, onChange, sample, autoFocus }: { label: string; value: unknown; onChange: (v: unknown) => void; sample: unknown; autoFocus?: boolean }) {
  const { t } = useApp();
  const list = Array.isArray(value) ? value.map(str) : [];
  const example = Array.isArray(sample) ? str(sample[0]) : "";
  return <TextField label={label} value={list.join("\n")} onChangeText={(v) => onChange(v === "" ? undefined : v.split("\n"))} placeholder={example ? t("pi.form.eg", { value: example }) : undefined} helper={t("aix.cv.lines")} multiline autoFocus={autoFocus} />;
}

/** Facts of one's own: a word and what stands behind it. */
function Pairs({ slot, value, onChange, lang, sample }: Omit<FieldProps, "template">) {
  const { t } = useApp();
  const [a, b] = slot.fields ?? [];
  const list = (Array.isArray(value) ? value : []) as { label?: string; value?: string }[];
  const examples = (Array.isArray(sample) ? sample : []) as { label?: string; value?: string }[];
  const used = new Set(list.map((r) => str(r.label).trim()));
  const free = (READY["facts.label"]?.[lang.page] ?? []).filter((w) => !used.has(w));
  const set = (i: number, part: { label?: string; value?: string }) => onChange(list.map((r, k) => (k === i ? { ...r, ...part } : r)));
  return (
    <View style={{ gap: 8 }}>
      <Txt v="subhead">{slot.label[lang.app]}</Txt>
      {list.map((r, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <View style={{ width: 118 }}>
            <TextField value={str(r.label)} onChangeText={(v) => set(i, { label: v })} placeholder={examples[i]?.label ?? a?.label[lang.app]} accessibilityLabel={`${a?.label[lang.app]} ${i + 1}`} />
          </View>
          <View style={{ flex: 1 }}>
            <TextField value={str(r.value)} onChangeText={(v) => set(i, { value: v })} placeholder={b?.label[lang.app]} accessibilityLabel={`${str(r.label) || a?.label[lang.app]}, ${b?.label[lang.app]}`} autoFocus={i === list.length - 1 && Boolean(r.label) && !r.value} />
          </View>
          <IconButton icon="close" size={40} label={`${t("common.delete")} ${str(r.label)}`} onPress={() => onChange(list.length > 1 ? list.filter((_, k) => k !== i) : undefined)} />
        </View>
      ))}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {free.map((w) => (
          <Chip key={w} icon="plus" label={w} onPress={() => onChange([...list, { label: w, value: "" }])} />
        ))}
        <Chip icon="plus" label={t("pi.form.addLine")} onPress={() => onChange([...list, { label: "", value: "" }])} />
      </View>
    </View>
  );
}

/** Jobs, schools, skills: a card each, one of them open. */
function Entries({ template, slot, value, onChange, lang, sample, focus }: FieldProps) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const reduced = useReducedMotion();
  const saved = (Array.isArray(value) ? value : []) as Values[];
  // Nothing there yet: the first card is open and waits for words.
  const list = saved.length > 0 ? saved : [{}];
  const [open, setOpen] = useState<number | null>(() => (focus?.slot === slot.key && focus.index !== null ? focus.index : saved.length === 0 ? 0 : saved.length === 1 ? 0 : null));
  const fresh = useRef<number | null>(saved.length === 0 && focus?.slot === slot.key ? 0 : null);
  const examples = (Array.isArray(sample) ? sample : []) as Values[];
  const fields = fieldsOf(slot);
  const show = (i: number | null) => {
    fresh.current = null;
    setOpen(i);
  };
  const swap = (i: number, k: number) => {
    const next = [...list];
    [next[i], next[k]] = [next[k] as Values, next[i] as Values];
    onChange(next);
    setOpen(k);
  };
  const remove = (i: number) => {
    onChange(list.length > 1 ? list.filter((_, k) => k !== i) : undefined);
    setOpen(null);
    if (isFilled(list[i])) toast(t("aix.cv.removed"), { action: { label: t("common.undo"), onPress: () => onChange(list) } });
  };
  return (
    <View style={{ gap: 12 }}>
      {list.map((e, i) => {
        const on = open === i;
        const name = nameOf(slot, e);
        return (
          <Surface key={i} style={{ borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.sm }}>
            <Press accessibilityRole="button" accessibilityLabel={[name || t("aix.cv.new"), note(e)].filter(Boolean).join(", ")} accessibilityState={{ expanded: on }} onPress={() => show(on ? null : i)} style={{ minHeight: 60, paddingLeft: 16, paddingRight: 12, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: radius.lg, overflow: "hidden" }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt v="headline" lines={2} color={name ? c.text : c.textTertiary}>
                  {name || t("aix.cv.new")}
                </Txt>
                {on || !note(e) ? null : (
                  <Txt v="footnote" lines={1} color={c.textSecondary}>
                    {note(e)}
                  </Txt>
                )}
              </View>
              <View style={{ transform: [{ rotate: on ? "180deg" : "0deg" }] }}>
                <Icon name="chevronDown" size={22} color={c.textSecondary} />
              </View>
            </Press>
            {on ? (
              <Animated.View entering={reduced ? undefined : FadeIn.duration(180)} style={{ paddingHorizontal: 16, paddingBottom: 10, gap: 14 }}>
                {rowsOf(fields).map((row) => (
                  <View key={row[0]?.key} style={{ flexDirection: "row", gap: 10 }}>
                    {row.map((f) => (
                      <View key={f.key} style={{ flex: 1 }}>
                        <EntryField
                          template={template}
                          slot={slot}
                          field={f}
                          entry={e}
                          lang={lang}
                          example={examples[i % Math.max(1, examples.length)]}
                          autoFocus={(fresh.current === i && f === fields[0]) || (focus?.slot === slot.key && focus.index === i && focus.field === f.key)}
                          onChange={(v) => onChange(list.map((x, k) => (k === i ? { ...x, [f.key]: v } : x)))}
                        />
                      </View>
                    ))}
                  </View>
                ))}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 2, marginHorizontal: -8 }}>
                  {list.length > 1 ? (
                    <>
                      <IconButton icon="moveUp" size={44} label={t("aix.cv.up")} disabled={i === 0} onPress={() => swap(i, i - 1)} />
                      <IconButton icon="moveDown" size={44} label={t("aix.cv.down")} disabled={i === list.length - 1} onPress={() => swap(i, i + 1)} />
                    </>
                  ) : null}
                  <View style={{ flex: 1 }} />
                  {saved.length > 0 ? <Button size="sm" kind="text" icon="trash" title={t("common.delete")} onPress={() => remove(i)} /> : null}
                </View>
              </Animated.View>
            ) : null}
          </Surface>
        );
      })}
      <Button
        kind="tonal"
        icon="plus"
        title={t("aix.cv.more")}
        disabled={!isFilled(list.at(-1))}
        onPress={() => {
          fresh.current = list.length;
          onChange([...list, {}]);
          setOpen(list.length);
        }}
      />
    </View>
  );

  /** What else is known of an entry, in one line. */
  function note(e: Values): string {
    const name = nameOf(slot, e);
    const when = [e.from, e.to ?? (e.from ? undefined : e.date)].map(str).filter(Boolean).map((m) => m.replace("-", "."));
    const rest = fields.filter((f) => ["org", "owner", "level", "items", "detail"].includes(f.key)).map((f) => (f.key === "level" && typeof e.level === "number" ? "●".repeat(e.level) + "○".repeat(5 - e.level) : str(e[f.key]))).find((v) => v && v !== name);
    return [rest, when.length > 0 ? `${when[0]} – ${when[1] ?? (e.from && fields.some((f) => f.key === "to") ? t("aix.cv.month.present") : "")}`.replace(/ – $/, "") : ""].filter(Boolean).join(" · ");
  }
}

/** From and to stand side by side. */
function rowsOf(fields: readonly Slot[]): Slot[][] {
  const out: Slot[][] = [];
  for (const f of fields) {
    if (f.key === "to" && out.at(-1)?.[0]?.key === "from") out.at(-1)?.push(f);
    else out.push([f]);
  }
  return out;
}

function EntryField({ template, slot, field, entry, lang, example, autoFocus, onChange }: { template: string; slot: Slot; field: Slot; entry: Values; lang: FormLang; example?: Values; autoFocus: boolean; onChange: (v: unknown) => void }): ReactNode {
  const { t } = useApp();
  const label = field.label[lang.app];
  const value = entry[field.key];
  const resume = template.startsWith("resume-");
  if (field.key === "level" && field.kind === "number") return <Level label={label.replace(/[（(].*$/, "")} value={typeof value === "number" ? value : 0} onChange={(n) => onChange(n || undefined)} />;
  if (resume && ["from", "to", "date"].includes(field.key)) return <MonthField label={label} value={str(value)} onChange={(v) => onChange(v || undefined)} present={field.key === "to" && monthOf(entry.from) !== null} />;
  if (field.kind === "list") return <Lines label={label} value={value} onChange={onChange} sample={example?.[field.key]} autoFocus={autoFocus} />;
  const ready = READY[`${slot.key}.${field.key}`]?.[lang.page];
  const hint = str(example?.[field.key]).split("\n")[0];
  return (
    <View style={{ gap: 8 }}>
      <TextField label={label} value={str(value)} onChangeText={onChange} placeholder={hint ? t("pi.form.eg", { value: hint }) : undefined} multiline={field.kind === "lines"} autoFocus={autoFocus} />
      {ready ? <Ready words={ready} on={str(value)} onPick={onChange} /> : null}
    </View>
  );
}

/** One to five, by tapping; the same dot again takes it away. */
function Level({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <View style={{ gap: 2 }}>
      <Txt v="subhead">{label}</Txt>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", marginLeft: -10 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Press key={n} accessibilityRole="radio" accessibilityLabel={t("aix.cv.level", { n })} accessibilityState={{ checked: n === value }} onPress={() => onChange(n === value ? 0 : n)} ripple="borderless" style={{ width: 48, height: 46, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: n <= value ? c.chosen : "transparent", borderWidth: n <= value ? 0 : 2, borderColor: c.borderControl }} />
          </Press>
        ))}
      </View>
    </View>
  );
}
