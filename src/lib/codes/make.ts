/** Codes to make: which fields each kind asks for, what is still missing, and what the code will say. */
import type { BarcodeData, QrData, QrStyle } from "@freedomscan/studio/compose";
import { addDays, isoDate, parseIsoDate } from "../time.ts";
import { coordsText, parseCoords } from "../pictures/place.ts";
import type { CodeContent } from "./content.ts";
import { nameParts } from "./names.ts";
import { dayAndClock } from "./when.ts";

export type MakeKind = "url" | "wifi" | "contact" | "text" | "phone" | "sms" | "email" | "event" | "place" | "barcode";
export const MAKE_KINDS: readonly MakeKind[] = ["url", "wifi", "contact", "text", "phone", "sms", "email", "event", "place", "barcode"];

export type MakeValues = Readonly<Record<string, string | boolean | undefined>>;
export type FieldKind = "line" | "lines" | "url" | "email" | "phone" | "secret" | "switch" | "date" | "time" | "coords" | "code";
export interface MakeField {
  key: string;
  /** Key of its name in the catalogue. */
  label: string;
  kind: FieldKind;
  need?: boolean;
  /** Example in the empty field. */
  eg?: string;
}

const NOTE: MakeField = { key: "note", label: "cd.note", kind: "lines" };
export const FIELDS: Readonly<Record<MakeKind, readonly MakeField[]>> = {
  url: [{ key: "url", label: "cd.k.url", kind: "url", need: true, eg: "example.com" }],
  text: [{ key: "text", label: "cd.k.text", kind: "lines", need: true }],
  wifi: [
    { key: "ssid", label: "cd.f.ssid", kind: "line", need: true },
    { key: "password", label: "cd.wifi.password", kind: "secret" },
    { key: "hidden", label: "cd.f.hidden", kind: "switch" },
  ],
  contact: [
    { key: "name", label: "cd.f.name", kind: "line", need: true },
    { key: "phone", label: "cd.k.phone", kind: "phone" },
    { key: "email", label: "cd.k.email", kind: "email" },
    { key: "company", label: "cd.f.company", kind: "line" },
    { key: "title", label: "cd.f.title", kind: "line" },
    { key: "address", label: "cd.address", kind: "line" },
    { key: "url", label: "cd.website", kind: "url" },
    NOTE,
  ],
  phone: [{ key: "phone", label: "cd.k.phone", kind: "phone", need: true }],
  sms: [
    { key: "phone", label: "cd.k.phone", kind: "phone", need: true },
    { key: "text", label: "cd.message", kind: "lines" },
  ],
  email: [
    { key: "to", label: "cd.k.email", kind: "email", need: true },
    { key: "subject", label: "cd.subject", kind: "line" },
    { key: "body", label: "cd.message", kind: "lines" },
  ],
  event: [
    { key: "title", label: "cd.f.event", kind: "line", need: true },
    { key: "allDay", label: "cd.f.allDay", kind: "switch" },
    { key: "day", label: "cd.event.from", kind: "date", need: true },
    { key: "clock", label: "cd.f.clock", kind: "time", eg: "19:00" },
    { key: "endDay", label: "cd.event.to", kind: "date" },
    { key: "endClock", label: "cd.f.endClock", kind: "time", eg: "21:00" },
    { key: "place", label: "cd.k.place", kind: "line" },
    NOTE,
  ],
  place: [
    { key: "at", label: "cd.f.coords", kind: "coords", need: true, eg: "25.03396, 121.56447" },
    { key: "label", label: "cd.f.place", kind: "line" },
  ],
  barcode: [
    { key: "code", label: "cd.f.code", kind: "code", need: true, eg: "4710088432339" },
    { key: "title", label: "cd.f.over", kind: "line" },
  ],
};

/** The clock fields mean nothing for whole days. */
export const fieldsFor = (kind: MakeKind, v: MakeValues): readonly MakeField[] => (kind === "event" && v.allDay ? FIELDS.event.filter((f) => f.kind !== "time") : FIELDS[kind]);

const text = (v: MakeValues, key: string): string => (typeof v[key] === "string" ? v[key].trim() : "");
const some = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== "" && x !== undefined && x !== false)) as T;

const clock = (s: string): string | null => {
  const m = /^(\d{1,2})\s*[:：.]?\s*(\d{2})$/.exec(s);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${(m[1] as string).padStart(2, "0")}:${m[2]}` : null;
};

/** The last digit of an EAN-13 from the twelve before it. */
export function eanDigit(twelve: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(twelve[i]) * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** What is wrong with a field, as a key of the catalogue with its values. Empty fields are not wrong, only missing. */
export function problem(kind: MakeKind, f: MakeField, v: MakeValues): { key: string; params?: Record<string, string> } | null {
  const s = text(v, f.key);
  if (!s) return null;
  if (f.kind === "url") return /^[a-z][a-z0-9+.-]*:.+/i.test(s) || /^[^\s/]+\.[^\s/.]{2,}(?:[/?#:].*)?$/.test(s) ? null : { key: "cd.e.url" };
  if (f.kind === "email") return /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(s) ? null : { key: "cd.e.email" };
  if (f.kind === "phone") return (s.match(/\d/g) ?? []).length >= 3 && !/[^\d+*#,;()\s./-]/.test(s) ? null : { key: "cd.e.phone" };
  if (f.kind === "coords") return parseCoords(s) ? null : { key: "pi.form.coords" };
  if (f.kind === "time") return clock(s) ? null : { key: "cd.e.clock" };
  if (f.kind === "code") {
    if (/^\d{13}$/.test(s) && Number(s[12]) !== eanDigit(s)) return { key: "cd.e.ean", params: { digit: String(eanDigit(s)) } };
    return /^[\x20-\x7e]+$/.test(s) ? (s.length > 60 ? { key: "cd.e.codeLong" } : null) : { key: "cd.e.code" };
  }
  if (kind === "event" && f.key === "endDay" && text(v, "day") && s < text(v, "day")) return { key: "cd.e.end" };
  return null;
}

export type MadeCode = { type: "qr"; data: QrData } | { type: "barcode"; data: BarcodeData; title: string };

/** The code's content, or null while something is missing or wrong. */
export function contentOf(kind: MakeKind, v: MakeValues): MadeCode | null {
  const fields = fieldsFor(kind, v);
  if (fields.some((f) => (f.need && !text(v, f.key)) || problem(kind, f, v) !== null)) return null;
  const s = (key: string) => text(v, key);
  const qr = (data: QrData): MadeCode => ({ type: "qr", data: some(data) });
  switch (kind) {
    case "url":
      return qr({ type: "url", url: s("url") });
    case "text":
      return qr({ type: "text", text: s("text") });
    case "wifi":
      return qr({ type: "wifi", ssid: s("ssid"), password: s("password"), security: s("password") ? (s("security") === "WEP" ? "WEP" : "WPA") : "nopass", hidden: v.hidden === true });
    case "contact": {
      const [familyName, givenName] = nameParts(s("name"));
      return qr({ type: "contact", name: s("name"), ...(familyName && givenName ? { familyName, givenName } : {}), phone: s("phone"), email: s("email"), company: s("company"), title: s("title"), address: s("address"), url: s("url"), note: s("note") });
    }
    case "phone":
      return qr({ type: "phone", phone: s("phone") });
    case "sms":
      return qr({ type: "sms", phone: s("phone"), text: s("text") });
    case "email":
      return qr({ type: "email", to: s("to"), subject: s("subject"), body: s("body") });
    case "place": {
      const at = parseCoords(s("at"));
      return at && qr({ type: "location", ...at, label: s("label") });
    }
    case "event": {
      const day = s("day");
      const last = s("endDay") || day;
      if (v.allDay) {
        // Calendars end a whole day with the morning after it.
        const after = parseIsoDate(last);
        return qr({ type: "event", title: s("title"), start: day, end: after ? isoDate(addDays(after, 1)) : undefined, allDay: true, place: s("place"), note: s("note") });
      }
      const from = clock(s("clock")) ?? "09:00";
      const to = clock(s("endClock"));
      const start = `${day}T${from}`;
      const end = to ? `${last}T${to}` : s("endDay") ? `${last}T${from}` : undefined;
      if (end && end <= start) return null;
      return qr({ type: "event", title: s("title"), start, end, place: s("place"), note: s("note") });
    }
    case "barcode": {
      const code = s("code");
      const digits = /^\d{12}$/.test(code) ? `${code}${eanDigit(code)}` : code;
      return { type: "barcode", title: s("title"), data: /^\d{13}$/.test(digits) ? { type: "ean13", digits } : { type: "code128", text: code } };
    }
  }
}

/** What a scanned code would look like in the form; null for kinds that are not made here. */
export function valuesFrom(c: CodeContent, raw: string): { kind: MakeKind; values: MakeValues } {
  switch (c.kind) {
    case "url":
      return { kind: "url", values: { url: c.url } };
    case "wifi":
      return { kind: "wifi", values: some({ ssid: c.ssid, password: c.password, hidden: c.hidden, security: c.security === "WEP" ? "WEP" : undefined }) };
    case "contact":
      return { kind: "contact", values: some({ name: c.name, phone: c.phones[0], email: c.emails[0], company: c.company === c.name ? undefined : c.company, title: c.title, address: c.address, url: c.url, note: c.note }) };
    case "phone":
      return { kind: "phone", values: { phone: c.number } };
    case "sms":
      return { kind: "sms", values: some({ phone: c.number, text: c.body }) };
    case "email":
      return { kind: "email", values: some({ to: c.to, subject: c.subject, body: c.body }) };
    case "place":
      return { kind: "place", values: some({ at: coordsText(c), label: c.label }) };
    case "event": {
      const [day, from] = c.start ? dayAndClock(c.start) : ["", null];
      const [endDay, to] = c.end ? dayAndClock(c.end) : ["", null];
      return { kind: "event", values: some({ title: c.title, allDay: c.allDay, day, clock: from ?? undefined, endDay: endDay === day ? undefined : endDay, endClock: to ?? undefined, place: c.place, note: c.note }) };
    }
    case "product":
    case "book":
      return { kind: "barcode", values: { code: raw.trim() } };
    default:
      return { kind: "text", values: { text: raw } };
  }
}

// Looks -------------------------------------------------------------------------------------------------

export type LookId = "classic" | "rounded" | "dots" | "fluid" | "leaf";
export const LOOKS: readonly LookId[] = ["classic", "rounded", "dots", "fluid", "leaf"];
const SHAPE: Record<LookId, Pick<QrStyle, "dots" | "eyes">> = {
  classic: { dots: "square", eyes: "square" },
  rounded: { dots: "rounded", eyes: "rounded" },
  dots: { dots: "dots", eyes: "circle" },
  fluid: { dots: "fluid", eyes: "rounded" },
  leaf: { dots: "rounded", eyes: "leaf" },
};

/** A neighbour of the colour, for a code that runs from one into the other. */
export function neighbour(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255) as [number, number, number];
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [l, d] = [(hi + lo) / 2, hi - lo];
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = d === 0 ? 215 : hi === r ? 60 * (((g - b) / d) % 6) : hi === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  h = (h + 360 + (s < 0.35 ? 0 : 42)) % 360;
  // Nearly black: into a deep colour, so that something can be seen of it.
  const [s2, l2] = s < 0.35 || l < 0.16 ? [0.72, 0.42] : [s, Math.min(0.46, l * 1.12)];
  const k = (i: number) => (i + h / 30) % 12;
  const part = (i: number) => Math.round(255 * (l2 - s2 * Math.min(l2, 1 - l2) * Math.max(-1, Math.min(k(i) - 3, 9 - k(i), 1))));
  return `#${[0, 8, 4].map((i) => part(i).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

const bytes = (s: string): number => new TextEncoder().encode(s).length;
/** More text than a QR code holds. */
export const MOST_BYTES = 2900;
export const tooLong = (said: string): boolean => bytes(said) > MOST_BYTES;

export function styleOf(o: { look: LookId; color: string; gradient: boolean; background: string; logo: boolean }, said: string): Omit<QrStyle, "logo"> {
  const n = bytes(said);
  return { ...SHAPE[o.look], color: o.color, ...(o.gradient ? { color2: neighbour(o.color) } : {}), background: o.background, level: o.logo ? (n > 1200 ? "M" : "H") : n > 1200 ? "L" : "M" };
}
