/** What people usually do next with a kind of document. Order is the order of the suggestions. */
import { isOpenForm } from "@freedomscan/core";
import type { DocumentType } from "@freedomscan/schema";
import type { DocumentRecord } from "./library/types.ts";
import { docRoute, type ToolId } from "./tools.ts";

const ID: readonly ToolId[] = ["copies", "watermark", "wallet", "encrypt", "print"];
const BY_TYPE: Record<DocumentType, readonly ToolId[]> = {
  id_card: ID,
  passport: ["copies", "watermark", "wallet", "translate", "encrypt", "print"],
  drivers_license: ID,
  id_photo: ["print", "retouch", "to_album"],
  receipt: ["invoice", "text", "translate", "excel", "collage", "compress"],
  invoice: ["invoice", "text", "translate", "excel", "compress"],
  bill: ["excel", "text", "ask", "translate"],
  bank_statement: ["statement", "excel", "encrypt", "watermark", "ask"],
  pay_stub: ["excel", "encrypt", "watermark", "text"],
  tax_form: ["fill_form", "excel", "encrypt", "ask", "translate"],
  contract: ["sign", "watermark", "summary", "word", "encrypt", "translate"],
  lease: ["sign", "watermark", "summary", "word", "encrypt", "translate"],
  insurance_policy: ["summary", "ask", "text", "translate", "encrypt"],
  insurance_card: ID,
  warranty: ["text", "summary", "translate", "compress"],
  medical_record: ["text", "summary", "translate", "encrypt", "redact"],
  certificate: ["watermark", "copies", "translate", "encrypt", "word"],
  business_card: ["text", "translate", "wallet", "collage"],
  exam_paper: ["no_handwriting", "mistakes", "grade", "print", "word"],
  mistake: ["no_handwriting", "mistakes", "print", "text"],
  notes: ["text", "summary", "beautify", "word", "translate"],
  form: ["fill_form", "sign", "word", "text", "print"],
  other: ["word", "text", "sign", "translate", "watermark", "summary"],
};

/** The way a page was taken says more than "other". */
const BY_MODE: Record<string, readonly ToolId[]> = {
  book: ["text", "word", "summary", "translate", "ask"],
  whiteboard: ["ppt", "text", "retouch", "summary", "word"],
  handwritten_notes: ["text", "summary", "beautify", "word"],
  exam_paper: BY_TYPE.exam_paper,
  customs: ["copies", "translate", "watermark", "print", "encrypt"],
  id_card: ID,
  passport: BY_TYPE.passport,
};

export const MAX_SUGGESTIONS = 6;
/** As many stand beside the newest paper on the home screen. */
export const NEXT_STEPS = 3;

export function suggestTools(doc: Pick<DocumentRecord, "id" | "type" | "mode"> & { text?: string }): ToolId[] {
  const usual = (doc.type === "other" && doc.mode ? BY_MODE[doc.mode] : undefined) ?? BY_TYPE[doc.type];
  // A PDF with fields and a form without its answers want to be filled in, whatever they are about: the one of a clinic is a medical record, too.
  const list = doc.mode === "form" || isOpenForm(doc.text ?? "") ? ["fill_form" as const, ...usual.filter((t) => t !== "fill_form")] : usual;
  return list.filter((t) => docRoute(t, doc.id) !== null).slice(0, MAX_SUGGESTIONS);
}
