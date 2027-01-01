/**
 * Reminders of a document: a line for each of them, the sheet that changes one or adds another, and the line on the
 * card above the pages. The app finds the dates; people say how early they want to know, and add days of their own.
 */
import { fireDates } from "@freedomscan/core";
import type { LeadTime, ReminderSpec } from "@freedomscan/schema";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { keepWhole } from "../lib/even-lines.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import { daysAhead, leadChoices, sameLead, sameReminder, sortLeads } from "../lib/reminders.ts";
import { daysBetween, isoDate } from "../lib/time.ts";
import { addToCalendar } from "../native/calendar.ts";
import { allowReminders, changeReminders } from "../native/reminders.ts";
import { useApp, type AppContextValue } from "../state/app.tsx";
import { HueTile, Panel } from "./art.tsx";
import { Calendar } from "./calendar.tsx";
import { useThumbUri } from "./doc-row.tsx";
import { toastError } from "./errors.ts";
import { Text } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { Button, Chip, ChipRow, Sheet, TextField, Txt } from "./kit.tsx";
import { PaperThumb } from "./paper.tsx";
import { Press } from "./press.tsx";
import { radius, textStyle, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";

/** What it is about: the user's words, or what the app found. */
const reminderName = (t: AppContextValue["t"], r: Pick<ReminderSpec, "kind" | "title">): string => (r.kind === "custom" && r.title ? r.title : t(`reminder.${r.kind}`));

/** "明天", or the day with as much of its date as it needs. */
const dayWord = (i18n: AppContextValue["i18n"], d: Date): string => (daysBetween(new Date(), d) <= 1 ? i18n.relativeDays(d) : i18n.day(d));
const dayWords = (i18n: AppContextValue["i18n"], days: readonly Date[]): string => {
  const first = days.slice(0, 3).map((d) => dayWord(i18n, d));
  return first.join(i18n.locale.startsWith("zh") || i18n.locale === "ja" ? "、" : ", ") + (days.length > 3 ? "…" : "");
};

/** Saves a reminder (`before`: the one it replaces) and says when the phone will ring, or why it will not. */
export async function keepReminder(app: AppContextValue, docId: string, before: ReminderSpec | null, spec: ReminderSpec): Promise<void> {
  const { t, i18n } = app;
  try {
    await changeReminders(app, docId, (now) => (before ? now.map((r) => (sameReminder(r, before) ? spec : r)) : [...now, spec]));
    const next = fireDates(spec, new Date())[0];
    if (!next) return;
    if (await allowReminders(app)) toast(t("rm.done", { date: dayWord(i18n, next) }), { tone: "success" });
    else toast(t("rm.off"), { tone: "warning", action: { label: t("rm.on"), onPress: () => void allowReminders(app, true) } });
  } catch (e) {
    toastError(t, e);
  }
}

/** Which one the sheet is about: its place among the document's reminders, or a new one. */
export type ReminderAt = number | "new";

interface Draft {
  before: ReminderSpec | null;
  text: string;
  day: string | null;
  leads: LeadTime[];
  /** Counts the days chosen from the suggestions: the calendar turns to their month. */
  turn: number;
}

/** `at` null: closed. `about`: shows the document, with a way to open it (in the list of all reminders). */
export function ReminderSheet({ doc, at, onClose, about }: { doc: DocumentRecord; at: ReminderAt | null; onClose: () => void; about?: boolean }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const [d, setD] = useState<Draft | null>(null);
  useEffect(() => {
    if (at === null) return;
    const before = at === "new" ? null : (doc.meta.reminders[at] ?? null);
    setD(before ? { before, text: before.title ?? "", day: before.dueDate, leads: before.leadTimes, turn: 0 } : { before: null, text: "", day: null, leads: [{ days: 1 }, { days: 0 }], turn: 0 });
  }, [at]);
  const found = useMemo(() => (at === "new" ? daysAhead(doc.text, new Date()) : []), [at, doc.id]);
  if (!d) return null;

  const now = new Date();
  const own = d.before === null || d.before.kind === "custom";
  const text = d.text.trim();
  const spec: ReminderSpec | null = d.day
    ? own
      ? { kind: "custom", ...(text ? { title: text.slice(0, 200) } : {}), dueDate: d.day, leadTimes: sortLeads(d.leads), enabled: true }
      : { ...(d.before as ReminderSpec), leadTimes: sortLeads(d.leads), enabled: true }
    : null;
  const rings = spec && d.leads.length > 0 ? fireDates(spec, now) : [];
  const name = d.before ? reminderName(t, d.before) : t("rm.new");
  const save = () => {
    if (!spec) return;
    onClose();
    void keepReminder(app, doc.id, d.before, spec);
  };
  const remove = () => {
    const gone = d.before;
    if (!gone) return;
    onClose();
    void changeReminders(app, doc.id, (list) => list.filter((r) => !sameReminder(r, gone))).then(
      () => toast(t("rm.deleted"), { label: t("common.undo"), onPress: () => void changeReminders(app, doc.id, (list) => [...list, gone]) }),
      (e: unknown) => toastError(t, e),
    );
  };
  const calendar = async () => {
    if (!spec) return;
    onClose();
    const title = own ? (text || doc.title) : t("m.notify.title", { kind: name, title: doc.title });
    const ok = await addToCalendar({ id: `${doc.id}-${spec.kind}-${spec.dueDate}`, title, day: spec.dueDate, ...(own && text ? { note: doc.title } : {}) }).catch(() => false);
    if (!ok) toast(t("rm.calendar.none"), { tone: "warning" });
  };
  const leadName = (l: LeadTime) => (l.months ? t("reminder.leadMonths", { count: l.months }) : l.days ? t("reminder.leadDays", { count: l.days }) : t("reminder.onTheDay"));
  const line = !d.day ? null : d.leads.length === 0 ? t("rm.pickLead") : rings.length === 0 ? t("rm.late") : t("rm.will", { dates: dayWords(i18n, rings) });
  const good = rings.length > 0;

  return (
    <Sheet
      visible={at !== null}
      onClose={onClose}
      title={own && d.before ? t("rm.title") : name}
      closeLabel={t("common.close")}
      background={c.bg}
      footer={<Button title={d.day ? t("common.save") : t("rm.pickDay")} disabled={!spec || d.leads.length === 0 || (own && !good)} onPress={save} />}
    >
      {about ? <About doc={doc} onClose={onClose} /> : null}
      {own ? (
        <>
          <TextField value={d.text} onChangeText={(v) => setD({ ...d, text: v })} placeholder={doc.title} accessibilityLabel={t("rm.what")} maxLength={200} returnKeyType="done" />
          {found.length > 0 ? (
            <Group title={t("rm.found")}>
              <ChipRow>
                {found.map((day) => (
                  <Chip key={day} label={i18n.day(day)} icon={d.day === day ? undefined : "calendar"} selected={d.day === day} onPress={() => setD({ ...d, day, turn: d.turn + 1 })} />
                ))}
              </ChipRow>
            </Group>
          ) : null}
          <Panel style={{ paddingHorizontal: 8, paddingTop: 6, paddingBottom: 8 }}>
            <Calendar key={d.turn} value={d.day} min={isoDate(now)} onChange={(day) => setD({ ...d, day })} />
          </Panel>
        </>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 6 }}>
          <HueTile icon="calendar" hue="amber" size={44} />
          <View style={{ flex: 1 }}>
            <Txt v="headline" tabular>
              {i18n.date(d.day as string)}
            </Txt>
            <Txt v="secondary" color={c.textSecondary}>
              {i18n.relativeDays(d.day as string)}
            </Txt>
          </View>
        </View>
      )}
      <Group title={t("rm.lead")}>
        <ChipRow>
          {leadChoices(d.before?.kind ?? "custom", d.leads).map((l) => {
            const on = d.leads.some((x) => sameLead(x, l));
            const gone = d.day !== null && fireDates({ dueDate: d.day, leadTimes: [l], enabled: true }, now).length === 0;
            return <Chip key={`${l.months ?? 0}.${l.days ?? 0}`} label={leadName(l)} selected={on} disabled={gone} onPress={() => setD({ ...d, leads: on ? d.leads.filter((x) => !sameLead(x, l)) : [...d.leads, l] })} />;
          })}
        </ChipRow>
      </Group>
      {line ? (
        <View style={{ flexDirection: "row", gap: 8, paddingRight: 8 }}>
          <Icon name={good ? "alarm" : "info"} size={18} color={good ? c.primaryText : c.warning} style={{ marginTop: 1 }} />
          <Txt v="secondary" color={good ? c.primaryText : c.warning} style={{ flex: 1 }}>
            {line}
          </Txt>
        </View>
      ) : null}
      {d.before ? (
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button kind="secondary" size="sm" icon="calendar" title={t("rm.calendar")} style={{ flex: 1 }} onPress={() => void calendar()} />
          {own ? <Button kind="dangerGhost" size="sm" icon="trash" title={t("common.delete")} style={{ flex: 1 }} onPress={remove} /> : null}
        </View>
      ) : null}
    </Sheet>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 9, paddingVertical: 2 }}>
      <Txt v="label" color={c.textSecondary}>
        {title}
      </Txt>
      {children}
    </View>
  );
}

function About({ doc, onClose }: { doc: DocumentRecord; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const uri = useThumbUri();
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${t("rm.open")}: ${doc.title}`}
      onPress={() => {
        onClose();
        router.push({ pathname: "/document/[id]", params: { id: doc.id } });
      }}
      feedback="highlight"
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, borderRadius: radius.lg, backgroundColor: c.bgSecondary, paddingLeft: 12, paddingRight: 10, paddingVertical: 8, overflow: "hidden" }}
    >
      <View style={{ width: 36, height: 44, alignItems: "center", justifyContent: "center" }}>
        <PaperThumb uri={uri(doc)} width={34} maxHeight={42} seed={doc.id} />
      </View>
      <Txt v="callout" weight="500" lines={2} style={{ flex: 1 }}>
        {doc.title}
      </Txt>
      <Icon name="chevron" size={20} color={c.textTertiary} />
    </Press>
  );
}

/** Beside the leaf with month and day: within a season the days that are left, later the year is all that is missing. In one piece: "2028年12月31 / 日" lost its last character to the next line. */
const dueText = (app: Pick<AppContextValue, "t" | "i18n">, day: string): string => keepWhole(daysBetween(new Date(), new Date(`${day}T00:00:00`)) > 90 ? app.t("se.year", { year: day.slice(0, 4) }) : app.i18n.relativeDays(day));

/** The day as a leaf of a calendar. `soon`: within the next weeks. */
function DayTile({ day, tone }: { day: string; tone: "soon" | "later" | "off" }) {
  const { locale } = useApp();
  const { c } = useTheme();
  const d = new Date(`${day}T00:00:00`);
  const tint = tone === "off" ? { bg: c.bgSecondary, fg: c.textSecondary } : tone === "soon" ? { bg: c.warningBg, fg: c.warning } : { bg: c.primarySubtle, fg: c.primaryText };
  return (
    <View style={{ width: 48, minHeight: 50, paddingVertical: 4, borderRadius: radius.md, backgroundColor: tint.bg, alignItems: "center", justifyContent: "center" }}>
      <Txt v="caption" color={tint.fg} lines={1} style={{ letterSpacing: 0 }}>
        {d.toLocaleDateString(locale, { month: "short" })}
      </Txt>
      <Txt v="headline" color={tint.fg} tabular style={{ fontSize: 19, lineHeight: 23 }}>
        {String(d.getDate())}
      </Txt>
    </View>
  );
}

/** On or off, as an alarm clock: a column of switches is louder than the days it is about. */
function AlarmToggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: on }} onPress={() => onChange(!on)} ripple="borderless" style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
      <Icon name={on ? "alarm" : "alarmOff"} filled={on} size={23} color={on ? c.primary : c.textTertiary} />
    </Press>
  );
}

/** One reminder in a list: its day, what it is about and how long there is still time. `sub`: the document, or when the phone rings. */
export function ReminderRow({ day, title, sub, on, onPress, onToggle }: { day: string; title: string; sub?: string | null; on: boolean; onPress?: () => void; /** Null: nothing to switch. */ onToggle: ((on: boolean) => void) | null }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const left = daysBetween(new Date(), new Date(`${day}T00:00:00`));
  const due = dueText({ t, i18n }, day);
  const past = left < 0;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 6 }}>
      <Press accessibilityRole="button" accessibilityLabel={[title, sub, i18n.date(day), i18n.relativeDays(day)].filter(Boolean).join(", ")} disabled={!onPress} onPress={onPress} feedback="highlight" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 14, minHeight: 70, paddingLeft: 14, paddingRight: 8, paddingVertical: 10 }}>
        <DayTile day={day} tone={past || !on ? "off" : left <= 30 ? "soon" : "later"} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="callout" weight="500" color={on || past ? c.text : c.textSecondary} lines={2}>
            {title}
            <Text style={{ fontSize: textStyle("footnote").fontSize, fontWeight: "400", color: on && !past && left <= 7 ? c.warning : c.textTertiary }}>{`   ${due}`}</Text>
          </Txt>
          {sub ? (
            <Txt v="footnote" color={c.textSecondary} lines={1} tabular>
              {sub}
            </Txt>
          ) : null}
        </View>
      </Press>
      {past || !onToggle ? null : <AlarmToggle label={`${t("rm.title")}, ${title}`} on={on} onChange={onToggle} />}
    </View>
  );
}

/** One reminder in the details of its document. */
export function ReminderLine({ spec, onPress, onToggle }: { spec: ReminderSpec; onPress: () => void; onToggle: (on: boolean) => void }) {
  const { t, i18n } = useApp();
  const past = spec.dueDate < isoDate();
  const rings = past ? [] : fireDates(spec, new Date());
  return <ReminderRow day={spec.dueDate} title={reminderName(t, spec)} sub={rings.length > 0 ? t("rm.next", { dates: dayWords(i18n, rings) }) : null} on={spec.enabled !== false} onPress={past && spec.kind !== "custom" ? undefined : onPress} onToggle={onToggle} />;
}

/** The one that comes next, of those that are on. Reviews of the mistakes book have their own place. */
export function nextReminder(list: readonly ReminderSpec[], now = new Date()): number | null {
  const today = isoDate(now);
  let best: number | null = null;
  list.forEach((r, i) => {
    if (r.enabled === false || r.kind === "mistake_review" || r.dueDate < today) return;
    if (best === null || r.dueDate < (list[best] as ReminderSpec).dueDate) best = i;
  });
  return best;
}

/** On the card above the pages: what is due next, and when the phone says so. */
export function NextReminder({ doc }: { doc: DocumentRecord }) {
  const app = useApp();
  const { t, i18n, settings } = app;
  const { c } = useTheme();
  const [at, setAt] = useState<ReminderAt | null>(null);
  const i = nextReminder(doc.meta.reminders);
  const spec = i === null ? null : (doc.meta.reminders[i] as ReminderSpec);
  if (!spec) return <ReminderSheet doc={doc} at={null} onClose={() => setAt(null)} />;
  const rings = fireDates(spec, new Date());
  const name = reminderName(t, spec);
  const silent = !settings.notifications.granted && rings.length > 0;
  const right = silent ? t("rm.on") : rings.length > 0 ? t("rm.next", { dates: dayWords(i18n, rings.slice(0, 1)) }) : i18n.relativeDays(spec.dueDate);
  const press = async () => {
    if (!silent) return setAt(i);
    if (await allowReminders(app, true)) toast(t("rm.done", { date: dayWord(i18n, rings[0] as Date) }), { tone: "success" });
  };
  return (
    <>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginHorizontal: 14 }} />
      <Press accessibilityRole="button" accessibilityLabel={[name, i18n.date(spec.dueDate), right].join(", ")} onPress={() => void press()} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 8 }}>
        <Icon name="alarm" size={19} color={c.warning} />
        <Txt v="secondary" weight="500" lines={1} tabular style={{ flex: 1 }}>
          {`${name} · ${i18n.day(spec.dueDate)}`}
        </Txt>
        <Txt v="footnote" color={silent ? c.primary : c.textTertiary} weight={silent ? "600" : undefined} lines={1} tabular>
          {right}
        </Txt>
      </Press>
      <ReminderSheet doc={doc} at={at} onClose={() => setAt(null)} />
    </>
  );
}
