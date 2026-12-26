/**
 * A mistake is a document of type "mistake": its page is the question (its second page the question
 * as it was handed in), everything else stands in its fields (`mistakeFields` of @freedomscan/core, the
 * same for the web app). So the notebook is searched, backed up and synced like all other documents.
 */
import { dueMistakes, scheduleReview, subjectId, type MistakeDraft, type ReviewOutcome } from "@freedomscan/core";
import { MistakeCause, ReviewStatus, type Box, type Field } from "@freedomscan/schema";
import type { ListedDocument } from "../library/types.ts";
import { addDays as plusDays, dayOf, isoDate, parseIsoDate } from "../time.ts";
import { area, overlap } from "./frames.ts";
import type { TextLine } from "./questions.ts";

export interface Schedule {
  status: ReviewStatus;
  step: number;
  nextReviewDate: string | null;
}
export interface Mistake extends Required<Omit<MistakeDraft, "cause" | "points">> {
  id: string;
  doc: ListedDocument;
  /** YYYY-MM-DD. */
  added: string;
  points: string[];
  cause: MistakeCause | null;
  schedule: Schedule;
  /** The page as it was handed in is there too. */
  original: boolean;
}

const addDays = (day: string, n: number): string => {
  const d = parseIsoDate(day);
  return d ? isoDate(plusDays(d, n)) : day;
};
const known = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 1, confirmed: true });

const scheduleFields = (s: Schedule): Field[] => [known("reviewStatus", s.status), known("reviewStep", s.step), known("nextReviewDate", s.nextReviewDate)];

const read = (doc: ListedDocument, key: string) => doc.meta.fields.find((f) => f.key === key)?.value ?? null;

export function mistakeOf(doc: ListedDocument): Mistake {
  const text = (key: string) => {
    const v = read(doc, key);
    return typeof v === "string" ? v : "";
  };
  const step = read(doc, "reviewStep");
  const next = text("nextReviewDate");
  const status = ReviewStatus.safeParse(read(doc, "reviewStatus")).data ?? "new";
  const subject = text("subject");
  return {
    id: doc.id,
    doc,
    added: dayOf(doc.capturedAt),
    subject: subjectId(subject) ?? subject,
    points: text("knowledgePoint").split(/[,、，;；]/).map((p) => p.trim()).filter(Boolean),
    cause: MistakeCause.safeParse(read(doc, "cause")).data ?? null,
    question: text("question"),
    answer: text("answer"),
    explanation: text("explanation"),
    source: text("source"),
    schedule: {
      status,
      step: typeof step === "number" ? step : 0,
      // A mistake that came without a date (made by hand, another app) is due at once.
      nextReviewDate: status === "mastered" ? null : next || dayOf(doc.capturedAt),
    },
    original: doc.pages > 1,
  };
}

/** Replaces some of a document's fields and keeps the others. */
export function withFields(doc: ListedDocument, patch: Partial<Record<string, Field["value"]>>): Field[] {
  const kept = doc.meta.fields.filter((f) => !(f.key in patch));
  return [...kept, ...Object.entries(patch).flatMap(([key, v]) => (v === null || v === undefined || v === "" ? [] : [known(key, v)]))];
}

/** The fields after a review: "again" starts over tomorrow, "good" waits longer each time. */
export function reviewed(m: Mistake, outcome: ReviewOutcome, now: Date): Field[] {
  const s = scheduleReview(m.schedule, outcome, now);
  return [...m.doc.meta.fields.filter((f) => f.key !== "reviewStatus" && f.key !== "reviewStep" && f.key !== "nextReviewDate"), ...scheduleFields({ status: s.status, step: s.step, nextReviewDate: s.nextReviewDate ?? null })];
}

export const dueNow = (all: readonly Mistake[], today: string): Mistake[] => {
  const by = new Map(all.map((m) => [m.id, m]));
  return dueMistakes(all.map((m) => ({ id: m.id, ...m.schedule })), today).map((d) => by.get(d.id)!);
};

export interface SubjectCount {
  subject: string;
  count: number;
}
/** Subjects with their number of mistakes, the largest first; those without one last. */
export function subjectsOf(all: readonly Mistake[]): SubjectCount[] {
  const n = new Map<string, number>();
  for (const m of all) n.set(m.subject, (n.get(m.subject) ?? 0) + 1);
  return [...n].map(([subject, count]) => ({ subject, count })).sort((a, b) => Number(a.subject === "") - Number(b.subject === "") || b.count - a.count || a.subject.localeCompare(b.subject));
}

/** By day they were added, newest first. */
export function byDay(all: readonly Mistake[]): { day: string; items: Mistake[] }[] {
  const days = new Map<string, Mistake[]>();
  for (const m of [...all].sort((a, b) => b.doc.capturedAt.localeCompare(a.doc.capturedAt))) days.set(m.added, [...(days.get(m.added) ?? []), m]);
  return [...days].map(([day, items]) => ({ day, items }));
}

/** Reviews of the coming days, today first (with everything that waited longer). */
export function comingUp(all: readonly Mistake[], today: string, days: number): { day: string; count: number }[] {
  const list = Array.from({ length: days }, (_, i) => ({ day: addDays(today, i), count: 0 }));
  for (const m of all) {
    const next = m.schedule.status === "mastered" ? null : m.schedule.nextReviewDate;
    if (!next) continue;
    const slot = next <= today ? list[0] : list.find((d) => d.day === next);
    if (slot) slot.count++;
  }
  return list;
}

/** The words inside a frame, line by line. */
export const textIn = (lines: readonly TextLine[], b: Box): string =>
  lines
    .filter((l) => {
      const y = (l.box[1] + l.box[3]) / 2;
      const inside = Math.min(l.box[2], b[2]) - Math.max(l.box[0], b[0]);
      return y > b[1] && y < b[3] && inside > (l.box[2] - l.box[0]) * 0.5;
    })
    .map((l) => l.text.trim())
    .join("\n");

/** Where a question already known to be wrong lies on the page: the found frame, or its own. */
export function framesWith(found: readonly { box: Box; number?: string }[], wrong: readonly Box[]): { box: Box; number?: string; on: boolean }[] {
  const frames = found.map((f) => ({ ...f, on: false }));
  for (const w of wrong) {
    const hit = frames.find((f) => overlap(f.box, w) > 0.5 * Math.min(area(f.box), area(w)));
    if (hit) hit.on = true;
    else frames.push({ box: w, on: true });
  }
  return frames;
}
