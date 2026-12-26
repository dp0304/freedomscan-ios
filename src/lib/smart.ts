/** The lists the app keeps by itself, and how many documents are in each of them. */
import type { DocumentType } from "@freedomscan/schema";
import { docDate } from "./doc-line.ts";
import type { LibraryRepository, ListedDocument, ReminderRecord, SortKey } from "./library/types.ts";
import { addDays, dayOf, isoDate } from "./time.ts";

/** What lies in the ID wallet, in its order; the filter of the documents and the number on Me mean the same. */
export const CARD_TYPES: readonly DocumentType[] = ["id_card", "passport", "drivers_license", "insurance_card", "certificate", "business_card"];

export const SMART_IDS = ["toSort", "expiring", "receiptsThisYear", "sensitive", "recent"] as const;
/** With those that are reached from elsewhere: a tag, scans whose PDF is still being made. */
export type SmartId = (typeof SMART_IDS)[number] | "tag" | "pendingPdf";

export interface SmartFolder {
  docs: ListedDocument[];
  sort: SortKey;
  /** Of the expiring ones: the next day of each document, by its id. The list is in this order. */
  due?: ReadonlyMap<string, string>;
}

const RECENT_DAYS = 7;

/** The next `days` as the library is asked for them. */
export const comingUp = (now: Date, days: number) => ({ enabledOnly: true, fromDate: isoDate(now), toDate: isoDate(addDays(now, days)) });
/** How far "expiring soon" looks ahead. */
export const EXPIRING_DAYS = 90;

/** When something is due next, by document, the soonest first. Reviews of the mistakes book are homework, nothing expires. */
export function dueDays(reminders: readonly Pick<ReminderRecord, "documentId" | "dueDate" | "kind">[]): Map<string, string> {
  const due = new Map<string, string>();
  for (const r of [...reminders].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) if (r.documentId && r.kind !== "mistake_review" && !due.has(r.documentId)) due.set(r.documentId, r.dueDate);
  return due;
}

export async function smartFolder(repo: Pick<LibraryRepository, "listDocuments" | "listReminders" | "getDocument">, id: SmartId, { tag, now }: { tag?: string; now: Date }): Promise<SmartFolder> {
  switch (id) {
    // What came in last is what somebody comes here to put in order.
    case "toSort":
      return { docs: await repo.listDocuments({ needsReview: true, sort: "captured_at" }), sort: "captured_at" };
    case "pendingPdf":
      return { docs: await repo.listDocuments({ fileStatus: "pending_pdf", sort: "captured_at" }), sort: "captured_at" };
    case "recent":
      return { docs: (await repo.listDocuments({ sort: "captured_at" })).filter((d) => dayOf(d.capturedAt) >= isoDate(addDays(now, -RECENT_DAYS))), sort: "captured_at" };
    case "receiptsThisYear":
      return { docs: (await repo.listDocuments({ type: "receipt", sort: "document_date" })).filter((d) => docDate(d).startsWith(String(now.getFullYear()))), sort: "document_date" };
    case "sensitive":
      return { docs: (await repo.listDocuments({ sort: "captured_at" })).filter((d) => d.sensitivity === "sensitive"), sort: "captured_at" };
    case "expiring": {
      const due = dueDays(await repo.listReminders(comingUp(now, EXPIRING_DAYS)));
      const docs: ListedDocument[] = [];
      for (const docId of due.keys()) {
        const d = await repo.getDocument(docId);
        if (d && !d.trashedAt) docs.push(d);
      }
      return { docs, sort: "document_date", due };
    }
    case "tag":
      return { docs: await repo.listDocuments({ tag: tag ?? "", sort: "captured_at" }), sort: "captured_at" };
    default:
      return { docs: [], sort: "captured_at" };
  }
}

export async function smartCounts(repo: Parameters<typeof smartFolder>[0], now: Date): Promise<Record<(typeof SMART_IDS)[number], number>> {
  const counts = await Promise.all(SMART_IDS.map(async (id) => [id, (await smartFolder(repo, id, { now })).docs.length] as const));
  return Object.fromEntries(counts) as Record<(typeof SMART_IDS)[number], number>;
}
