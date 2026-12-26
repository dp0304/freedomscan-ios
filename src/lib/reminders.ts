/**
 * Reminders (§8.15): the core works them out from the dates on a document (a passport 9 and 6 months before it
 * expires, a bill 7 days and 1 day before it is due, …), the user adds own ones, and the app schedules them all as
 * local notifications.
 */
import { fireDates, generateReminders } from "@freedomscan/core";
import type { DocumentMeta, LeadTime, ReminderSpec } from "@freedomscan/schema";
import { quickFacts } from "./ai/facts.ts";
import type { AppI18n } from "./i18n/index.ts";
import type { LibraryRepository, ReminderRecord } from "./library/types.ts";
import { addDays, isoDate, isoDateTimeLocal } from "./time.ts";

/** What a document is to remind of now: its dates as they are, with what the user changed about them, and the user's own. */
export function remindersFor(doc: Pick<DocumentMeta, "type" | "fields" | "documentDate" | "reminders">, now: Date): ReminderSpec[] {
  return [...generateReminders(doc, { now, before: doc.reminders }), ...doc.reminders.filter((r) => r.kind === "custom")];
}

/** document.json reminder specs → index rows (deterministic ids so re-saving replaces them). */
export function toReminderRecords(meta: Pick<DocumentMeta, "id" | "reminders">, opts: { now: Date; title: (spec: ReminderSpec) => string }): ReminderRecord[] {
  return meta.reminders.map((spec, i) => {
    const next = fireDates(spec, opts.now)[0];
    return {
      id: `${meta.id}:${spec.kind}:${spec.fieldKey ?? i}`,
      documentId: meta.id,
      kind: spec.kind,
      title: spec.title ?? opts.title(spec),
      fieldKey: spec.fieldKey ?? null,
      dueDate: spec.dueDate,
      leadTimes: spec.leadTimes,
      enabled: spec.enabled !== false,
      nextFireAt: next ? isoDateTimeLocal(next) : null,
    };
  });
}

/** The same reminder, also when the list around it has changed meanwhile. */
export const sameReminder = (a: ReminderSpec, b: ReminderSpec): boolean =>
  a.kind === b.kind && (a.fieldKey ?? "") === (b.fieldKey ?? "") && (a.kind !== "custom" || (a.title === b.title && a.dueDate === b.dueDate));

/** Which of a document's reminders a row of the index is. */
export const isSpecOf = (row: ReminderRecord, spec: ReminderSpec, i: number): boolean => row.id === `${row.documentId}:${spec.kind}:${spec.fieldKey ?? i}`;

export interface PlannedNotification {
  reminderId: string;
  /** Reviews of one day share a notification: the ids of the others. */
  more?: string[];
  fireAt: Date;
  title: string;
  dueDate: string;
}

/**
 * The notifications to schedule, the next one first: every date of every reminder that is still to come. All of them
 * and not just the next: nobody has to open the app in between.
 */
export function planNotifications(reminders: readonly ReminderRecord[], now: Date): PlannedNotification[] {
  const all = reminders
    .flatMap((r) => fireDates(r, now).map((fireAt) => ({ kind: r.kind, plan: { reminderId: r.id, fireAt, title: r.title, dueDate: r.dueDate } as PlannedNotification })))
    .sort((a, b) => a.plan.fireAt.getTime() - b.plan.fireAt.getTime());
  // Twelve questions to review on one morning are one notification, not twelve.
  const review = new Map<number, PlannedNotification>();
  return all.flatMap(({ kind, plan }) => {
    if (kind !== "mistake_review") return [plan];
    const first = review.get(plan.fireAt.getTime());
    if (first) {
      first.more = [...(first.more ?? []), plan.reminderId];
      return [];
    }
    review.set(plan.fireAt.getTime(), plan);
    return [plan];
  });
}

/** iOS keeps 64 at most; the later ones are scheduled when the app is opened in between. */
const MOST = 60;

export interface Upcoming {
  at: Date;
  title: string;
  body: string;
  /** The body when it comes on another day, after the phone was off: without "in 7 days". */
  late: string;
  /** The screen a tap opens. */
  url: string;
}

/**
 * What the phone is to say, and when. In the words of the day it rings, not of today. `discreet`: the app has a lock,
 * and what is behind it is not to be read on the lock screen either: the day, but not whose or what.
 */
export async function upcoming(repo: Pick<LibraryRepository, "listReminders" | "getDocument">, i18n: AppI18n, now: Date, discreet = false): Promise<Upcoming[]> {
  const reminders = await repo.listReminders({ enabledOnly: true });
  const byId = new Map(reminders.map((r) => [r.id, r]));
  const out: Upcoming[] = [];
  for (const n of planNotifications(reminders, now).slice(0, MOST)) {
    const r = byId.get(n.reminderId) as ReminderRecord;
    if (r.kind === "mistake_review") {
      const ids = [r.id, ...(n.more ?? [])];
      const names = ids.map((id) => byId.get(id)?.title).filter(Boolean);
      const body = discreet ? "" : [...new Set(names)].slice(0, 4).join(" · ");
      out.push({ at: n.fireAt, title: i18n.t("aix.mis.notify", { count: ids.length }), body, late: body, url: "/tools/mistakes?review=1" });
      continue;
    }
    const when = { date: i18n.date(n.dueDate), relative: i18n.relativeDays(n.dueDate, n.fireAt) };
    const url = `/document/${r.documentId}`;
    if (discreet) out.push({ at: n.fireAt, title: i18n.t("m.notify.discreet"), body: i18n.t("m.notify.day", when), late: when.date, url });
    else if (r.kind === "custom") {
      const doc = r.documentId ? await repo.getDocument(r.documentId) : null;
      const [body, late] = [i18n.t("m.notify.day", when), when.date].map((day) => [doc && doc.title !== n.title ? doc.title : null, day].filter(Boolean).join(" · ")) as [string, string];
      out.push({ at: n.fireAt, title: n.title, body, late, url });
    } else out.push({ at: n.fireAt, title: i18n.t("m.notify.title", { kind: i18n.t(`reminder.${r.kind}`), title: n.title }), body: i18n.t("m.notify.body", when), late: i18n.t("m.notify.late", when), url });
  }
  return out;
}

/** How long before, in days, for sorting (a month is about 30). */
const daysOf = (l: LeadTime): number => (l.months ?? 0) * 30.4 + (l.days ?? 0);
export const sameLead = (a: LeadTime, b: LeadTime): boolean => (a.days ?? 0) === (b.days ?? 0) && (a.months ?? 0) === (b.months ?? 0);

/** What can be chosen, from the day itself to long before; `now`: what the reminder has, whatever it is. */
export function leadChoices(kind: ReminderSpec["kind"], now: readonly LeadTime[]): LeadTime[] {
  const days = [0, 1, 3, 7, 14, 30, 60].map((d): LeadTime => ({ days: d }));
  const months: LeadTime[] = kind === "passport_expiry" || kind === "id_expiry" ? [{ months: 3 }, { months: 6 }, { months: 9 }] : [];
  const out = [...days, ...months];
  for (const l of now) if (!out.some((x) => sameLead(x, l))) out.push({ ...l });
  return out.sort((a, b) => daysOf(a) - daysOf(b));
}
export const sortLeads = (leads: readonly LeadTime[]): LeadTime[] => [...leads].sort((a, b) => daysOf(b) - daysOf(a));

/** Days that stand on the pages and are still to come: what somebody may want to be reminded of. */
export function daysAhead(text: string, now: Date, max = 4): string[] {
  const from = isoDate(now);
  const to = isoDate(addDays(now, 3660));
  return quickFacts([{ page: 1, text }], 60)
    .dates.map((d) => d.value ?? "")
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d > from && d < to)
    .sort()
    .slice(0, max);
}

/** Lines of a calendar file are at most 75 bytes long; longer ones go on after a line break and a space. */
function folded(line: string): string {
  let out = "";
  let bytes = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (bytes + n > 73) {
      out += "\r\n ";
      bytes = 1;
    }
    out += ch;
    bytes += n;
  }
  return out;
}

/** A whole day for the calendars of other apps (RFC 5545). */
export function calendarFile(e: { id: string; title: string; day: string; note?: string }, now: Date): string {
  const plain = (s: string) => s.replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
  const compact = (iso: string) => iso.replace(/-/g, "");
  const next = isoDate(addDays(new Date(`${e.day}T12:00:00`), 1));
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Freedomscan//Reminders//EN",
    "BEGIN:VEVENT",
    `UID:${e.id}@freedomscan`,
    `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d+/g, "")}`,
    `DTSTART;VALUE=DATE:${compact(e.day)}`,
    `DTEND;VALUE=DATE:${compact(next)}`,
    `SUMMARY:${plain(e.title)}`,
    ...(e.note ? [`DESCRIPTION:${plain(e.note)}`] : []),
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map((l) => `${folded(l)}\r\n`).join("");
}
