/**
 * What the card above a document's pages tells of what was read on them: who or what it is about, and how much or until
 * when. Two things at most, always in the same places, so that the paper itself starts high on the screen. The rest
 * stands in the details.
 */
import type { DocumentType } from "@freedomscan/schema";
import type { FieldRow } from "./pipeline/document.ts";

/** Per type: who or what, and what counts about it; the first one found in each list is shown. */
const FACTS: Record<DocumentType, readonly [who: readonly string[], what: readonly string[]]> = {
  id_card: [["name"], ["expiryDate", "idNumber"]],
  passport: [["name"], ["expiryDate", "passportNumber"]],
  drivers_license: [["name"], ["expiryDate", "licenseNumber"]],
  id_photo: [["spec"], ["size"]],
  receipt: [["vendor"], ["total", "date"]],
  invoice: [["issuer", "recipient"], ["amount", "dueDate", "invoiceNumber"]],
  bill: [["institution"], ["amountDue", "dueDate", "period"]],
  bank_statement: [["bank"], ["closingBalance", "period"]],
  pay_stub: [["employer"], ["netPay", "period"]],
  tax_form: [["formType", "payer"], ["amount", "taxYear"]],
  contract: [["parties", "title"], ["expiryDate", "amount", "effectiveDate"]],
  lease: [["landlord", "address"], ["endDate", "monthlyRent", "startDate"]],
  insurance_policy: [["insurer", "insured"], ["renewalDate", "premium", "period"]],
  insurance_card: [["insurer", "insured"], ["validUntil", "memberId"]],
  warranty: [["product", "brand"], ["warrantyExpiry", "purchaseDate"]],
  medical_record: [["institution", "physician"], ["kind", "date"]],
  certificate: [["name", "holder"], ["issuer", "date"]],
  business_card: [["name", "company"], ["phone", "email"]],
  exam_paper: [["subject"], ["score", "date"]],
  mistake: [["knowledgePoint", "subject"], ["reviewStatus", "nextReviewDate"]],
  notes: [["title"], ["subject", "date"]],
  form: [["formName", "issuer"], ["formNumber", "date"]],
  other: [["title"], ["sender", "date"]],
};

/** `said`: values that stand on the screen already (the name, the day, when it is due); nothing is told twice. */
export function keyFacts<R extends Pick<FieldRow, "key" | "value" | "display">>(type: DocumentType, rows: readonly R[], said: readonly (string | null | undefined)[] = []): R[] {
  const told = new Set(said.filter(Boolean));
  const open = rows.filter((r) => r.value !== null && r.value !== "" && r.display !== "" && !(typeof r.value === "string" && told.has(r.value)));
  return (FACTS[type] ?? []).flatMap((keys) => {
    for (const key of keys) {
      const row = open.find((r) => r.key === key);
      if (row) return [row];
    }
    return [];
  });
}
