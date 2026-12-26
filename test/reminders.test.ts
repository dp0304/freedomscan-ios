/** Days the app watches: found on documents, changed by the user, told by the phone. */
import type { DocumentMeta, ReminderSpec } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { createAppI18n } from "../src/lib/i18n/index.ts";
import { renameDocument, updateDocumentMeta, type DocumentDeps } from "../src/lib/library/documents.ts";
import { ensureFolder } from "../src/lib/library/folders.ts";
import type { ReminderRecord } from "../src/lib/library/types.ts";
import { calendarFile, daysAhead, isSpecOf, leadChoices, planNotifications, remindersFor, sameReminder, sortLeads, toReminderRecords, upcoming } from "../src/lib/reminders.ts";
import { isoDate } from "../src/lib/time.ts";
import { namer, testLibrary } from "./helpers/docs.ts";
import { meta } from "./helpers/fixtures.ts";

const now = new Date(2026, 11, 21, 12);
const field = (key: string, value: string) => ({ key, value, confidence: 1 });
const lease = (over: Partial<DocumentMeta> = {}) => meta({ title: "租賃契約書", type: "contract", fields: [field("expiryDate", "2027-01-31")], ...over });
const own = (over: Partial<ReminderSpec> = {}): ReminderSpec => ({ kind: "custom", title: "交報告", dueDate: "2027-01-10", leadTimes: [{ days: 1 }, { days: 0 }], enabled: true, ...over });
const days = (list: { fireAt: Date }[]) => list.map((x) => isoDate(x.fireAt));

async function saved(m: DocumentMeta) {
  const l = testLibrary({ now: () => now });
  const deps: DocumentDeps = { repo: l.repo, files: l.files, docs: l.docs, now: () => now };
  const folder = await ensureFolder(l.repo, l.files, "inbox", namer, { year: 2026 });
  const res = await l.docs.create({ meta: m, fileName: m.title, folder, pages: [l.page("a")], needsReview: false, mode: null });
  await l.quiet();
  return { l, deps, id: res.record.id };
}

describe("what a document is to remind of", () => {
  it("finds the days, and says each of them as often as it should", () => {
    const passport = remindersFor(meta({ type: "passport", fields: [field("expiryDate", "2027-09-02")] }), now);
    expect(passport).toMatchObject([{ kind: "passport_expiry", dueDate: "2027-09-02", enabled: true }]);
    // Nine months before is past already.
    expect(days(planNotifications(toReminderRecords({ id: "p", reminders: passport }, { now, title: () => "P" }), now))).toEqual(["2027-03-02"]);
    const contract = toReminderRecords({ id: "c", reminders: remindersFor(lease(), now) }, { now, title: () => "C" });
    expect(contract).toMatchObject([{ id: "c:contract_expiry:expiryDate", title: "C", enabled: true }]);
    const plan = planNotifications(contract, now);
    expect(days(plan)).toEqual(["2027-01-01", "2027-01-24"]);
    expect(plan[0]!.fireAt.getHours()).toBe(9);
    // Returning something is off until somebody asks for it.
    expect(remindersFor(meta({ fields: [field("returnBy", "2027-01-10")] }), now)[0]?.enabled).toBe(false);
  });

  it("keeps what the user changed when the document changes, and forgets days that are gone", async () => {
    const { l, deps, id } = await saved(lease());
    const change = async (fn: (r: ReminderSpec[]) => ReminderSpec[]) => updateDocumentMeta(id, { reminders: fn((await l.repo.getDocument(id))!.meta.reminders) }, deps);
    await change((r) => [...r.map((x) => ({ ...x, enabled: false, leadTimes: [{ days: 60 }, { days: 3 }] })), own()]);
    await renameDocument(id, "新租約", "新租約", deps);
    await updateDocumentMeta(id, { tags: ["家"] }, deps);
    const doc = (await l.repo.getDocument(id))!;
    expect(doc.meta.reminders).toMatchObject([
      { kind: "contract_expiry", enabled: false, leadTimes: [{ days: 60 }, { days: 3 }] },
      { kind: "custom", title: "交報告", enabled: true },
    ]);
    const rows = await l.repo.listReminders();
    expect(rows.map((r) => [r.kind, r.title, r.enabled])).toEqual([["custom", "交報告", true], ["contract_expiry", "新租約", false]]);
    for (const row of rows) expect(doc.meta.reminders.filter((s, i) => isSpecOf(row, s, i))).toHaveLength(1);

    // The day itself moved: how early to say it stays.
    await updateDocumentMeta(id, { fields: [field("expiryDate", "2027-06-30")] }, deps);
    expect((await l.repo.getDocument(id))!.meta.reminders[0]).toMatchObject({ dueDate: "2027-06-30", enabled: false, leadTimes: [{ days: 60 }, { days: 3 }] });
    await updateDocumentMeta(id, { fields: [] }, deps);
    expect((await l.repo.listReminders()).map((r) => r.kind)).toEqual(["custom"]);
  });

  it("knows one again in a list that changed", () => {
    const found: ReminderSpec = { kind: "contract_expiry", fieldKey: "expiryDate", dueDate: "2027-01-31", leadTimes: [], enabled: true };
    expect(sameReminder(found, { ...found, dueDate: "2027-02-28", enabled: false })).toBe(true);
    expect(sameReminder(own(), own({ enabled: false, leadTimes: [] }))).toBe(true);
    expect(sameReminder(own(), own({ title: "開會" }))).toBe(false);
    expect(sameReminder(own(), found)).toBe(false);
  });
});

describe("what the phone says", () => {
  it("speaks as of the day it rings", async () => {
    const { l } = await saved(lease({ reminders: [own({ dueDate: "2026-12-24" })] }));
    const zh = await upcoming(l.repo, createAppI18n("zh-Hant"), now);
    expect(zh.map((n) => [isoDate(n.at), n.title, n.body])).toEqual([
      ["2026-12-23", "交報告", "租賃契約書 · 2026年12月24日（明天）"],
      ["2026-12-24", "交報告", "租賃契約書 · 2026年12月24日（今天）"],
      ["2027-01-01", "合約到期：租賃契約書", "到期日 2027年1月31日（還有 30 天）"],
      ["2027-01-24", "合約到期：租賃契約書", "到期日 2027年1月31日（還有 7 天）"],
    ]);
    expect(new Set(zh.map((n) => n.url)).size).toBe(1);
    // The phone was off on that day: "in 7 days" would be wrong now, the date is not.
    expect(zh.slice(1).map((n) => n.late)).toEqual(["租賃契約書 · 2026年12月24日", "到期日 2027年1月31日", "到期日 2027年1月31日"]);
    // One without words of its own is called like its document, once.
    const { l: other } = await saved(meta({ title: "Flyer", type: "other", fields: [], reminders: [{ kind: "custom", dueDate: "2026-12-24", leadTimes: [{ days: 0 }], enabled: true }] }));
    expect((await upcoming(other.repo, createAppI18n("en"), now)).map((n) => [n.title, n.body])).toEqual([["Flyer", "Dec 24, 2026 (today)"]]);
  });

  it("does not tell the lock screen whose papers these are when the app has a lock", async () => {
    const { l } = await saved(lease({ reminders: [own({ dueDate: "2026-12-24" })] }));
    const list = await upcoming(l.repo, createAppI18n("zh-Hant"), now, true);
    expect(list.slice(0, 2).map((n) => [n.title, n.body])).toEqual([
      ["文件提醒", "2026年12月24日（明天）"],
      ["文件提醒", "2026年12月24日（今天）"],
    ]);
    expect(list.map((n) => n.title + n.body + n.late).join()).not.toMatch(/租賃|報告|合約/);
    // the tap still opens the right one, behind the lock
    expect(list.map((n) => n.url)).toEqual((await upcoming(l.repo, createAppI18n("zh-Hant"), now)).map((n) => n.url));
  });

  it("is silent about what is switched off, in the trash or past", async () => {
    const { l, id } = await saved(lease({ reminders: [own({ enabled: false }), own({ title: "x", dueDate: "2026-12-01" })] }));
    expect((await upcoming(l.repo, createAppI18n("en"), now)).every((n) => n.title.startsWith("Contract expiry"))).toBe(true);
    await l.repo.trashDocument(id, now.toISOString());
    expect(await upcoming(l.repo, createAppI18n("en"), now)).toEqual([]);
  });

  it("never plans more than an iPhone keeps", async () => {
    const row = (i: number): ReminderRecord => ({ id: `r${i}`, documentId: "d", kind: "payment_due", title: `Bill ${i}`, fieldKey: null, dueDate: `2027-${String((i % 12) + 1).padStart(2, "0")}-15`, leadTimes: [{ days: 7 }, { days: 1 }], enabled: true, nextFireAt: null });
    const all = Array.from({ length: 80 }, (_, i) => row(i));
    const list = await upcoming({ listReminders: async () => all, getDocument: async () => null }, createAppI18n("en"), now);
    expect(list).toHaveLength(60);
    expect(list.map((n) => n.at.getTime())).toEqual([...list.map((n) => n.at.getTime())].sort((a, b) => a - b));
  });
});

describe("choosing a day", () => {
  it("offers how early, and what the reminder has already", () => {
    expect(leadChoices("custom", [{ days: 45 }]).map((l) => l.days ?? `${l.months}m`)).toEqual([0, 1, 3, 7, 14, 30, 45, 60]);
    expect(leadChoices("passport_expiry", [{ months: 9 }]).map((l) => (l.months ? `${l.months}m` : l.days))).toEqual([0, 1, 3, 7, 14, 30, 60, "3m", "6m", "9m"]);
    expect(sortLeads([{ days: 0 }, { months: 1 }, { days: 7 }])).toEqual([{ months: 1 }, { days: 7 }, { days: 0 }]);
  });

  it("offers the days on the pages that are still to come", () => {
    expect(daysAhead("講座 2027/03/05 下午兩點\n報名截止：2027年2月20日\n發文日期 2026-12-01\n再次提醒 2027/03/05", now)).toEqual(["2027-02-20", "2027-03-05"]);
    expect(daysAhead("", now)).toEqual([]);
    expect(daysAhead("立約日 2026年12月21日，到 2099年1月1日 止", now)).toEqual([]);
  });

  it("writes a day as calendars read it", () => {
    const file = calendarFile({ id: "x", title: "交報告, 第 1 版; 終稿", day: "2026-12-31", note: `租賃\n${"很長的說明".repeat(12)}` }, now);
    const lines = file.split("\r\n");
    expect(lines).toContain("DTSTART;VALUE=DATE:20261231");
    expect(lines).toContain("DTEND;VALUE=DATE:20270101");
    expect(lines).toContain("SUMMARY:交報告\\, 第 1 版\\; 終稿");
    expect(lines.every((x) => new TextEncoder().encode(x).length <= 75)).toBe(true);
    expect(file.replace(/\r\n /g, "")).toContain(`DESCRIPTION:租賃\\n${"很長的說明".repeat(12)}`);
    expect(file.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});
