/**
 * Steps 4–9 of §8.3 (classify → extract → name → folder → reminders → document.json) via
 * @freedomscan/core `processCapture`, plus the review-screen model (§13.5): name, folder, fields
 * with confidence (high = apply, medium = yellow "please confirm", low = ask).
 */
import {
  CONFIDENCE,
  confidenceLevel,
  DOCUMENT_FIELDS,
  SENSITIVE_DOCUMENT_TYPES,
  TYPE_DEFAULT_FOLDER,
  type CaptureMode,
  type ConfidenceLevel,
  type DefaultFolderKey,
  type DocumentMeta,
  type DocumentType,
  type Field,
  type FieldValue,
  type Locale,
  type RegionCode,
} from "@freedomscan/schema";
import { maskValue, processCapture, sanitizeFileName, type OcrPage } from "@freedomscan/core";
import { newId } from "../ids.ts";

export interface Labels {
  docType(type: DocumentType): string;
  field(key: string): string;
  date(iso: string): string;
  money(amount: number, currency: string): string;
  /** The word for a value that is kept as a code ("careless" → "Careless", "TWN" → "Taiwan"); null: show it as it is. */
  choice?(key: string, value: string): string | null;
}

export interface ReviewDraft {
  meta: DocumentMeta;
  /** File name without extension (App. B). */
  fileName: string;
  folderKey: DefaultFolderKey | null;
  /** Set when the user picked a folder by hand (wins over type defaults). */
  folderOverride: string | null;
  typeConfirmed: boolean;
}

export interface AnalyzeInput {
  pages: OcrPage[];
  mode: CaptureMode;
  locale: Locale;
  region: RegionCode;
  device: string;
  now: Date;
  id?: string;
}

export function analyzeDocument(input: AnalyzeInput): ReviewDraft {
  const { meta, fileName, folderKey } = processCapture({ ...input, id: input.id ?? newId(input.now) });
  return { meta, fileName, folderKey, folderOverride: null, typeConfirmed: false };
}

/** A name every drive and system can store. */
export const safeFileName = (name: string): string => sanitizeFileName(name);

// ---------------------------------------------------------------------------
// Review model
// ---------------------------------------------------------------------------

export interface FieldRow {
  key: string;
  label: string;
  /** Display string (masked when sensitive and not revealed). */
  display: string;
  value: FieldValue;
  /** The value is a code, `display` is its word. */
  coded?: true;
  level: ConfidenceLevel;
  /** Medium/low confidence and not yet confirmed → yellow "please confirm" (§12.6 field row). */
  needsConfirm: boolean;
  sensitive: boolean;
  page?: number;
}

export function formatFieldValue(field: Field, kind: string | undefined, labels: Labels): string {
  const v = field.value;
  if (v === null) return "—";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "boolean") return v ? "✓" : "✕";
  if (kind === "money" && typeof v === "number") return field.currency ? labels.money(v, field.currency) : v.toFixed(2);
  if (kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return labels.date(v);
  if (typeof v === "string") return labels.choice?.(field.key, v) ?? v;
  return String(v);
}

export function fieldRows(meta: DocumentMeta, labels: Labels, opts: { reveal?: boolean } = {}): FieldRow[] {
  const defs = DOCUMENT_FIELDS[meta.type] ?? [];
  const order = new Map(defs.map((d, i) => [d.key, i]));
  return [...meta.fields]
    .sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99))
    .map((f) => {
      const def = defs.find((d) => d.key === f.key);
      const sensitive = Boolean(def?.sensitive);
      const display = formatFieldValue(f, def?.kind, labels);
      const level = f.confirmed ? "high" : confidenceLevel(f.confidence);
      const row: FieldRow = {
        key: f.key,
        label: labels.field(f.key),
        display: sensitive && !opts.reveal && f.value !== null ? maskValue(display) : display,
        value: f.value,
        level,
        needsConfirm: !f.confirmed && (level !== "high" || f.needsReview === true),
        sensitive,
      };
      if (f.page !== undefined) row.page = f.page;
      if (typeof f.value === "string" && labels.choice?.(f.key, f.value)) row.coded = true;
      return row;
    });
}

export function typeLevel(draft: ReviewDraft): ConfidenceLevel {
  if (draft.typeConfirmed) return "high";
  return confidenceLevel(draft.meta.typeConfidence ?? 0);
}

/** Anything still marked "please confirm" → the document shows up in Home › To review (§8.3). */
export function draftNeedsReview(draft: ReviewDraft): boolean {
  if (typeLevel(draft) !== "high") return true;
  return draft.meta.fields.some((f) => !f.confirmed && (f.confidence < CONFIDENCE.high || f.needsReview === true));
}

export function renameDraft(draft: ReviewDraft, name: string): ReviewDraft {
  const fileName = safeFileName(name);
  return { ...draft, fileName, meta: { ...draft.meta, title: fileName } };
}

export function editField(draft: ReviewDraft, key: string, value: FieldValue): ReviewDraft {
  const exists = draft.meta.fields.some((f) => f.key === key);
  const fields: Field[] = exists
    ? draft.meta.fields.map((f) => (f.key === key ? { ...f, value, confidence: 1, confirmed: true, needsReview: false } : f))
    : [...draft.meta.fields, { key, value, confidence: 1, confirmed: true }];
  return { ...draft, meta: { ...draft.meta, fields } };
}

/** Changing the type re-derives the default folder (unless picked by hand) and sensitivity. */
export function setDocumentType(draft: ReviewDraft, type: DocumentType): ReviewDraft {
  const sensitivity = SENSITIVE_DOCUMENT_TYPES.has(type) ? "sensitive" : draft.meta.sensitivity;
  return {
    ...draft,
    typeConfirmed: true,
    folderKey: draft.folderOverride ? draft.folderKey : (TYPE_DEFAULT_FOLDER[type] ?? "inbox"),
    meta: { ...draft.meta, type, typeConfidence: 1, sensitivity },
  };
}

export function setFolderOverride(draft: ReviewDraft, folderPath: string | null): ReviewDraft {
  return { ...draft, folderOverride: folderPath };
}
