/**
 * A photo record (電子證據): what was photographed, when, where and with what, and the fingerprint of
 * every original file. It is kept with the document, so that a file can be checked against it later.
 */
export interface EvidenceStamp {
  /** Who signed: the name people see. */
  authority: string;
  server: string;
  /** UTC */
  time: string;
  serial: string;
  policy: string;
}
export interface EvidenceItem {
  name: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  /** With zone when the phone took it; local time when it comes from the photo. */
  takenAt: string | null;
  device: string | null;
  place: string | null;
  coords: { lat: number; lon: number; accuracyM?: number } | null;
  stamp: EvidenceStamp | null;
}
export interface EvidenceRecord {
  v: 1;
  title: string;
  subject: string;
  note: string;
  preparedBy: string;
  reference: string;
  preparedAt: string;
  items: EvidenceItem[];
}

/** Keys of the files kept with the first page. */
export const RECORD_ASSET = "evidence";
export const originalAsset = (i: number): string => `original${i + 1}`;
export const tokenAsset = (i: number): string => `token${i + 1}`;

export function readRecord(text: string): EvidenceRecord | null {
  try {
    const r = JSON.parse(text) as EvidenceRecord;
    return r && r.v === 1 && Array.isArray(r.items) && r.items.every((i) => /^[0-9a-f]{64}$/.test(i.sha256)) ? r : null;
  } catch {
    return null;
  }
}

export type Verdict = { same: true; item: EvidenceItem; index: number } | { same: false; /** A photo of that name is in the record, but its content differs. */ named: number | null };

/** Which original a file is, by its content; its name only helps to explain a difference. */
export function compareFile(r: EvidenceRecord, file: { sha256: string; name?: string | null }): Verdict {
  const index = r.items.findIndex((i) => i.sha256 === file.sha256.toLowerCase());
  if (index >= 0) return { same: true, item: r.items[index] as EvidenceItem, index };
  const named = file.name ? r.items.findIndex((i) => i.name === file.name) : -1;
  return { same: false, named: named >= 0 ? named : null };
}

/** A fingerprint typed or pasted from paper: spaces and colons don't matter. The line of a QR code works too. */
export function readFingerprint(text: string): string | null {
  const m = /^([0-9a-f]{64})(?:\s{2}\S.*)?$/i.exec(text.trim()) ?? /^([0-9a-f]{64})$/i.exec(text.replace(/[\s:.-]+/g, ""));
  return m ? (m[1] as string).toLowerCase() : null;
}

/** Four characters at a time, as people compare them. */
export const shortPrint = (sha256: string): string => `${sha256.slice(0, 4)} ${sha256.slice(4, 8)} … ${sha256.slice(-4)}`;
export const groupedPrint = (sha256: string): string => (sha256.match(/.{1,4}/g) ?? []).join(" ");
