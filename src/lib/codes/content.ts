/**
 * What a scanned code says, sorted by what people do with it: a link to open, a network to join, a
 * person to save, money to pay. Everything here is plain text work; nothing is looked up online.
 */
import { goodsOnTheRight, parseInvoiceQr, readRightQr, type InvoiceQr } from "@freedomscan/ocr/documents";
import { instant } from "./when.ts";

export type CodeType = "qr" | "aztec" | "datamatrix" | "pdf417" | "maxicode" | "code128" | "code39" | "code93" | "codabar" | "itf14" | "ean13" | "ean8" | "upc_a" | "upc_e";

/** A moment as the code gives it: `2026-12-24`, `2026-12-24T19:00` (clock on the wall) or an instant with `Z`. */
export type CodeTime = string;

export interface ContactInfo {
  name: string;
  familyName?: string;
  givenName?: string;
  company?: string;
  title?: string;
  phones: string[];
  /** Which of them are mobiles. Missing: nothing says so. */
  mobiles?: string[];
  emails: string[];
  address?: string;
  url?: string;
  note?: string;
}

/** The systems whose payment codes say who gets the money; "app" means: only its own app can read it. */
export type PaySystem = "emv" | "sepa" | "upi" | "pix" | "swiss" | "wechat" | "alipay" | "taiwanpay" | "linepay" | "crypto";

export type CodeContent =
  | { kind: "url"; url: string }
  | { kind: "wifi"; ssid: string; password?: string; security: "WPA" | "WEP" | "SAE" | "EAP" | "nopass"; hidden: boolean }
  | ({ kind: "contact" } & ContactInfo)
  | { kind: "email"; to: string; subject?: string; body?: string }
  | { kind: "phone"; number: string }
  | { kind: "sms"; number: string; body?: string }
  | { kind: "event"; title: string; start?: CodeTime; end?: CodeTime; allDay: boolean; place?: string; note?: string }
  | { kind: "place"; lat: number; lon: number; label?: string }
  | { kind: "product"; digits: string; /** Where the number was given out, not where the thing was made. */ country?: string }
  | { kind: "book"; isbn: string }
  | { kind: "invoice"; invoice: InvoiceQr; /** Only the right-hand code of a Taiwanese e-invoice: some goods, no number and no amount. */ half?: true }
  | { kind: "pay"; system: PaySystem; to?: string; account?: string; amount?: string; currency?: string; note?: string; /** Opens the app that can pay. */ link?: string }
  | { kind: "boarding"; name: string; flights: { from: string; to: string; flight: string; date?: string; seat?: string; booking?: string }[] }
  | { kind: "otp"; issuer?: string; account?: string; link: string }
  | { kind: "app"; link: string }
  | { kind: "text"; text: string };
export type CodeKind = CodeContent["kind"];

const clean = (s: string | undefined): string | undefined => {
  const v = s?.trim();
  return v ? v : undefined;
};
const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** `a=1&b=2`; only here a plus is a blank. */
function query(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split("&")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).toLowerCase()] = decode(part.slice(i + 1).replace(/\+/g, "%20"));
  }
  return out;
}

/** `KEY:value;KEY:value;;` with `\;` for a semicolon in a value, as in WIFI:, MECARD: and MATMSG:. */
function fields(body: string): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  let key: string | null = null;
  let part = "";
  const push = () => {
    if (key !== null) out.push({ key: key.toUpperCase(), value: part });
    key = null;
    part = "";
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string;
    if (c === "\\" && i + 1 < body.length) part += body[++i];
    else if (c === ";") push();
    else if (c === ":" && key === null) {
      key = part.trim();
      part = "";
    } else part += c;
  }
  push();
  return out;
}
const field = (list: readonly { key: string; value: string }[], key: string): string | undefined => clean(list.find((f) => f.key === key)?.value);

function wifi(text: string): CodeContent | null {
  const f = fields(text.slice(5));
  // Not trimmed: a space at the end of a network's name is part of it.
  const get = (k: string) => f.find((x) => x.key === k)?.value;
  const ssid = get("S");
  if (!ssid) return null;
  const type = (get("T") ?? "").toUpperCase();
  const password = get("P") || undefined;
  const security = type.includes("EAP") ? "EAP" : type === "WEP" ? "WEP" : type === "SAE" || type === "WPA3" ? "SAE" : type === "NOPASS" || (!type && !password) ? "nopass" : "WPA";
  return { kind: "wifi", ssid: unquote(ssid), ...(password && security !== "nopass" ? { password: unquote(password) } : {}), security, hidden: /^true$/i.test(get("H") ?? "") };
}
/** Some generators put names that look like hexadecimal numbers in quotes, as the format wants. */
const unquote = (s: string): string => (/^"[0-9A-Fa-f]+"$/.test(s) ? s.slice(1, -1) : s);

// vCard, iCalendar -----------------------------------------------------------------------------------

interface Line {
  name: string;
  params: string;
  value: string;
}
/** Folded lines joined, groups (`item1.TEL`) dropped, quoted-printable (old phones) decoded. */
function contentLines(text: string): Line[] {
  const raw = text.replace(/\r\n?/g, "\n").replace(/=\n/g, "=\u0000").replace(/\n[ \t]/g, "").split("\n");
  const out: Line[] = [];
  for (const l of raw) {
    const i = l.indexOf(":");
    if (i < 1) continue;
    const [head = "", ...params] = l.slice(0, i).split(";");
    let value = l.slice(i + 1);
    const p = params.join(";").toUpperCase();
    if (p.includes("QUOTED-PRINTABLE")) value = quotedPrintable(value.replace(/=\u0000/g, ""));
    out.push({ name: head.replace(/^.*\./, "").trim().toUpperCase(), params: p, value: value.replace(/\u0000/g, "") });
  }
  return out;
}
function quotedPrintable(s: string): string {
  try {
    return decodeURIComponent(s.replace(/%/g, "%25").replace(/=([0-9A-Fa-f]{2})/g, "%$1"));
  } catch {
    return s;
  }
}
const plain = (s: string): string => s.replace(/\\n/gi, "\n").replace(/\\([\\;,:])/g, "$1");
/** `;`-separated parts of a value, `\;` kept together. */
const parts = (s: string): string[] => s.split(/(?<!\\);/).map((x) => plain(x).trim());

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const fullName = (family: string | undefined, given: string | undefined): string => {
  const both = [family, given].filter(Boolean) as string[];
  return both.some((x) => CJK.test(x)) ? both.join("") : both.reverse().join(" ");
};

function vcard(text: string): CodeContent | null {
  const lines = contentLines(text);
  const one = (n: string) => clean(lines.find((l) => l.name === n)?.value);
  const many = (n: string) => [...new Set(lines.filter((l) => l.name === n).map((l) => plain(l.value).trim()).filter(Boolean))];
  const [family, given] = parts(one("N") ?? "");
  const name = clean(plain(one("FN") ?? "")) ?? fullName(clean(family), clean(given));
  const company = one("ORG") ? parts(one("ORG") as string).filter(Boolean).join(" ") : undefined;
  const phones = many("TEL").map((p) => p.replace(/^tel:/i, ""));
  const emails = many("EMAIL").map((p) => p.replace(/^mailto:/i, ""));
  if (!name && !company && phones.length + emails.length === 0) return null;
  const adr = one("ADR");
  const [, , street, city, region, zip, country] = adr ? parts(adr) : [];
  const address = [street, city, region, zip, country].filter(Boolean) as string[];
  return {
    kind: "contact",
    name: name || company || (phones[0] ?? emails[0] ?? ""),
    ...opt("familyName", clean(family)),
    ...opt("givenName", clean(given)),
    ...opt("company", clean(company)),
    ...opt("title", clean(plain(one("TITLE") ?? ""))),
    phones,
    emails,
    ...opt("address", address.length > 0 ? (address.some((x) => CJK.test(x)) ? [zip, country, region, city, street].filter(Boolean).join("") : address.join(", ")) : undefined),
    ...opt("url", clean(plain(one("URL") ?? ""))),
    ...opt("note", clean(plain(one("NOTE") ?? ""))),
  };
}
const opt = <K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } => (value === undefined ? {} : ({ [key]: value } as { [P in K]?: V }));

/** Japanese phones' business card: `MECARD:N:Owen,Sean;TEL:…;;`. */
function mecard(text: string): CodeContent | null {
  const f = fields(text.slice(7));
  const all = (k: string) => f.filter((x) => x.key === k).map((x) => x.value.trim()).filter(Boolean);
  const [family, given] = (field(f, "N") ?? "").split(",").map((x) => x.trim());
  const phones = all("TEL");
  const emails = all("EMAIL");
  const name = fullName(family || undefined, given || undefined) || field(f, "ORG") || phones[0] || emails[0];
  if (!name) return null;
  return {
    kind: "contact",
    name,
    ...opt("familyName", clean(family)),
    ...opt("givenName", clean(given)),
    ...opt("company", field(f, "ORG")),
    phones,
    emails,
    ...opt("address", field(f, "ADR")),
    ...opt("url", field(f, "URL")),
    ...opt("note", field(f, "NOTE")),
  };
}

function event(text: string): CodeContent | null {
  const from = text.search(/BEGIN:VEVENT/i);
  const lines = contentLines(text.slice(from));
  const line = (n: string) => lines.find((l) => l.name === n);
  const time = (l: Line | undefined) => (l ? instant(l.value.trim(), /TZID=([^;]+)/i.exec(l.params)?.[1]) : undefined);
  const start = time(line("DTSTART"));
  const title = clean(plain(line("SUMMARY")?.value ?? ""));
  if (!start && !title) return null;
  let end = time(line("DTEND"));
  const allDay = start !== undefined && start.length === 10;
  // An all-day event ends on the morning after its last day.
  if (allDay && end?.length === 10) {
    const d = new Date(`${end}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    end = d.toISOString().slice(0, 10);
    if (end <= (start as string)) end = undefined;
  }
  return { kind: "event", title: title ?? "", ...opt("start", start), ...opt("end", end), allDay, ...opt("place", clean(plain(line("LOCATION")?.value ?? ""))), ...opt("note", clean(plain(line("DESCRIPTION")?.value ?? ""))) };
}

// Payment ----------------------------------------------------------------------------------------------

/** EMVCo merchant code: two digits of name, two of length, value, … closed by a checksum in field 63. */
function tlv(s: string): Map<string, string> | null {
  const out = new Map<string, string>();
  let i = 0;
  while (i < s.length) {
    const id = s.slice(i, i + 2);
    const n = Number(s.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(s.slice(i + 2, i + 4)) || i + 4 + n > s.length) return null;
    out.set(id, s.slice(i + 4, i + 4 + n));
    i += 4 + n;
  }
  return out;
}
/** CRC-16/CCITT-FALSE over everything up to and including `6304`. */
export function emvSum(s: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
const CURRENCY: Record<string, string> = { "036": "AUD", "124": "CAD", "156": "CNY", "344": "HKD", "356": "INR", "360": "IDR", "392": "JPY", "410": "KRW", "446": "MOP", "458": "MYR", "608": "PHP", "702": "SGD", "704": "VND", "764": "THB", "826": "GBP", "840": "USD", "901": "TWD", "978": "EUR", "986": "BRL" };

function pay(text: string): CodeContent | null {
  if (/^000201/.test(text)) {
    const at = text.lastIndexOf("6304");
    const f = at > 0 && at === text.length - 8 ? tlv(text) : null;
    if (f && emvSum(text.slice(0, at + 4)) === text.slice(at + 4).toUpperCase()) {
      const currency = CURRENCY[f.get("53") ?? ""];
      return {
        kind: "pay",
        system: [...f].some(([id, v]) => Number(id) >= 26 && Number(id) <= 51 && /br\.gov\.bcb\.pix/i.test(v)) ? "pix" : "emv",
        ...opt("to", clean([clean(f.get("59")), clean(f.get("60"))].filter((v) => v && !/^(NA|N\/A)$/i.test(v)).join(", "))),
        ...opt("amount", clean(f.get("54"))),
        ...opt("currency", currency),
      };
    }
  }
  if (/^BCD\r?\n00[12]\r?\n/.test(text)) {
    const [, , , id, , to, account, sum, , ref, note] = text.split(/\r?\n/);
    const m = /^([A-Z]{3})([\d.]+)$/.exec(sum ?? "");
    if (id === "SCT" && account) return { kind: "pay", system: "sepa", ...opt("to", clean(to)), account: account.replace(/\s/g, ""), ...opt("amount", m?.[2]), ...opt("currency", m?.[1]), ...opt("note", clean(note) ?? clean(ref)) };
  }
  if (/^SPC\r?\n0200\r?\n/.test(text)) {
    const l = text.split(/\r?\n/);
    return { kind: "pay", system: "swiss", ...opt("to", clean(l[5])), ...opt("account", clean(l[3])), ...opt("amount", clean(l[18])), ...opt("currency", clean(l[19])), ...opt("note", clean(l[29])) };
  }
  if (/^upi:\/\/pay\?/i.test(text)) {
    const q = query(text.slice(text.indexOf("?") + 1));
    return { kind: "pay", system: "upi", ...opt("to", clean(q.pn) ?? clean(q.pa)), ...opt("account", clean(q.pa)), ...opt("amount", clean(q.am)), currency: q.cu || "INR", ...opt("note", clean(q.tn)), link: text };
  }
  if (/^TWQRP:\/\//i.test(text)) {
    const [head = "", tail = ""] = text.slice(8).split("?");
    const q = query(tail);
    // D1: the amount in cents; D5, D6: bank and account of a transfer. The address starts with the shop's name.
    const cents = Number(q.d1);
    return { kind: "pay", system: "taiwanpay", ...opt("to", clean(decode(head.split("/")[0] ?? ""))), ...opt("account", q.d5 && q.d6 ? `${q.d5}-${q.d6}` : undefined), ...opt("amount", Number.isFinite(cents) && cents > 0 ? String(cents / 100) : undefined), currency: "TWD", link: text };
  }
  if (/^(wxp:\/\/|weixin:\/\/wxpay)/i.test(text) || /^https:\/\/(payapp\.weixin\.qq\.com|wx\.tenpay\.com)\//i.test(text)) return { kind: "pay", system: "wechat", link: text };
  if (/^(alipays?:\/\/|https:\/\/qr\.alipay\.com\/)/i.test(text)) return { kind: "pay", system: "alipay", link: text };
  if (/^https:\/\/(pay\.line\.me|qrcodepay\.line\.me|web-pay\.line\.me)\//i.test(text) || /^linepay:\/\//i.test(text)) return { kind: "pay", system: "linepay", link: text };
  const coin = /^(bitcoin|ethereum|litecoin|dogecoin|monero|solana):([A-Za-z0-9]+)(?:@\d+)?(?:\?(.*))?$/i.exec(text);
  if (coin) {
    const q = query(coin[3] ?? "");
    return { kind: "pay", system: "crypto", ...opt("to", clean(q.label)), account: coin[2] as string, ...opt("amount", clean(q.amount)), currency: (coin[1] as string).toLowerCase(), ...opt("note", clean(q.message)), link: text };
  }
  return null;
}

// Tickets, goods ---------------------------------------------------------------------------------------

/** IATA boarding pass (BCBP): fixed columns, up to four flights. The date is the day of the year. */
function boarding(text: string, today: Date): CodeContent | null {
  const m = /^M([1-4])(.{20})([E ])/.exec(text);
  if (!m) return null;
  const [last = "", first = ""] = (m[2] as string).trim().split("/");
  const flights: Extract<CodeContent, { kind: "boarding" }>["flights"] = [];
  let at = 23;
  for (let leg = 0; leg < Number(m[1]); leg++) {
    const s = text.slice(at, at + 37);
    const f = /^(.{7})([A-Z]{3})([A-Z]{3})(.{3})(\d{4}[A-Z ])(\d{3})(.)(.{4})(.{5})(.)([0-9A-F]{2})$/.exec(s);
    if (!f) break;
    flights.push({
      from: f[2] as string,
      to: f[3] as string,
      flight: `${(f[4] as string).trim()} ${(f[5] as string).trim().replace(/^0+/, "")}`,
      ...opt("date", dayOfYear(Number(f[6]), today)),
      ...opt("seat", clean((f[8] as string).replace(/^0+/, ""))),
      ...opt("booking", clean(f[1])),
    });
    at += 37 + parseInt(f[11] as string, 16);
  }
  if (flights.length === 0) return null;
  return { kind: "boarding", name: [first.replace(/(MR|MRS|MS|MISS|MSTR)$/, "").trim(), last.trim()].filter(Boolean).join(" "), flights };
}
/** The year is not in the code: the one that brings the day closest to today. */
function dayOfYear(n: number, today: Date): string | undefined {
  if (n < 1 || n > 366) return undefined;
  const y = today.getFullYear();
  const at = (year: number) => new Date(Date.UTC(year, 0, n));
  const now = Date.UTC(y, today.getMonth(), today.getDate());
  const best = [y - 1, y, y + 1].map(at).sort((a, b) => Math.abs(a.getTime() - now) - Math.abs(b.getTime() - now))[0] as Date;
  return best.toISOString().slice(0, 10);
}

/** GS1 prefixes: who gave the number out. Only ranges that belong to one place. */
const GS1: readonly (readonly [number, number, string])[] = [
  [0, 19, "US"], [30, 39, "US"], [60, 139, "US"], [300, 379, "FR"], [380, 380, "BG"], [383, 383, "SI"], [385, 385, "HR"], [400, 440, "DE"], [450, 459, "JP"], [460, 469, "RU"], [471, 471, "TW"],
  [474, 474, "EE"], [475, 475, "LV"], [477, 477, "LT"], [479, 479, "LK"], [480, 480, "PH"], [482, 482, "UA"], [489, 489, "HK"], [490, 499, "JP"], [500, 509, "GB"], [520, 521, "GR"], [528, 528, "LB"],
  [529, 529, "CY"], [539, 539, "IE"], [540, 549, "BE"], [560, 560, "PT"], [569, 569, "IS"], [570, 579, "DK"], [590, 590, "PL"], [594, 594, "RO"], [599, 599, "HU"], [600, 601, "ZA"], [618, 618, "CI"],
  [619, 619, "TN"], [622, 622, "EG"], [626, 626, "IR"], [628, 628, "SA"], [629, 629, "AE"], [640, 649, "FI"], [680, 681, "CN"], [690, 699, "CN"], [700, 709, "NO"], [729, 729, "IL"], [730, 739, "SE"],
  [750, 750, "MX"], [754, 755, "CA"], [759, 759, "VE"], [760, 769, "CH"], [770, 771, "CO"], [773, 773, "UY"], [775, 775, "PE"], [778, 779, "AR"], [780, 780, "CL"], [786, 786, "EC"], [789, 790, "BR"],
  [800, 839, "IT"], [840, 849, "ES"], [850, 850, "CU"], [858, 858, "SK"], [859, 859, "CZ"], [860, 860, "RS"], [865, 865, "MN"], [868, 869, "TR"], [870, 879, "NL"], [880, 880, "KR"], [884, 884, "KH"],
  [885, 885, "TH"], [888, 888, "SG"], [890, 890, "IN"], [893, 893, "VN"], [896, 896, "PK"], [899, 899, "ID"], [900, 919, "AT"], [930, 939, "AU"], [940, 949, "NZ"], [955, 955, "MY"], [958, 958, "MO"],
];
const GOODS: readonly CodeType[] = ["ean13", "ean8", "upc_a", "upc_e", "itf14"];

function product(text: string, type: CodeType): CodeContent | null {
  if (!GOODS.includes(type) || !/^\d{6,14}$/.test(text)) return null;
  const ean = type === "upc_a" ? `0${text}` : text;
  if (ean.length === 13 && /^97[89]/.test(ean)) return { kind: "book", isbn: text };
  const n = ean.length === 13 ? Number(ean.slice(0, 3)) : -1;
  const country = GS1.find(([a, b]) => n >= a && n <= b)?.[2];
  return { kind: "product", digits: text, ...opt("country", country) };
}

// ------------------------------------------------------------------------------------------------------

/** A host without a scheme: `example.com/a`. Needs a real ending, "3.5" and "e.g." are words. */
const BARE_URL = /^(?:www\.[\w-]+\.[\w.-]+|(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|app|dev|info|biz|me|co|ai|tw|cn|hk|mo|jp|kr|sg|my|uk|de|fr|es|it|pt|eu|us|ca|au|nz|in|tv|cc|shop|store|link))(?::\d+)?(?:[/?#]\S*)?$/i;
const EMAIL = /^[^\s@:/]+@[^\s@:/]+\.[a-z]{2,}$/i;

/** Reads one code. `others`: codes seen next to it (Taiwan's e-invoices are spread over two). */
export function readCode(raw: string, type: CodeType = "qr", o: { others?: readonly string[]; today?: Date } = {}): CodeContent {
  const text = raw.replace(/^\ufeff/, "");
  const s = text.trim();
  const is = (re: RegExp) => re.test(s);
  const goods = product(s, type);
  if (goods) return goods;
  const found =
    (is(/^WIFI:/i) && wifi(s)) ||
    (is(/^BEGIN:VCARD/i) && vcard(s)) ||
    (is(/^MECARD:/i) && mecard(s)) ||
    (is(/BEGIN:VEVENT/i) && event(s)) ||
    pay(s) ||
    boarding(text.trimStart(), o.today ?? new Date()) ||
    null;
  if (found) return found;
  if (parseInvoiceQr(text)) return { kind: "invoice", invoice: parseInvoiceQr([text, ...(o.others ?? []).filter((x) => readRightQr(x))]) as InvoiceQr };
  const goods2 = readRightQr(text);
  if (goods2) return { kind: "invoice", invoice: { format: "tw_einvoice", items: goods2 }, half: true };

  if (is(/^otpauth(-migration)?:\/\//i)) {
    const [, label = "", tail = ""] = /^otpauth:\/\/\w+\/([^?]*)\??(.*)$/i.exec(s) ?? [];
    const [a, b] = decode(label).split(":");
    return { kind: "otp", ...opt("issuer", clean(query(tail).issuer) ?? (b ? clean(a) : undefined)), ...opt("account", clean(b ?? a)), link: s };
  }
  if (is(/^mailto:/i)) {
    const [to = "", tail = ""] = s.slice(7).split("?");
    const q = query(tail);
    return { kind: "email", to: decode(to), ...opt("subject", clean(q.subject)), ...opt("body", clean(q.body)) };
  }
  if (is(/^MATMSG:/i)) {
    const f = fields(s.slice(7));
    const to = field(f, "TO");
    if (to) return { kind: "email", to, ...opt("subject", field(f, "SUB")), ...opt("body", field(f, "BODY")) };
  }
  if (is(/^SMTP:/i)) {
    const [, to = "", subject, ...body] = s.split(":");
    if (EMAIL.test(to)) return { kind: "email", to, ...opt("subject", clean(subject)), ...opt("body", clean(body.join(":"))) };
  }
  if (is(/^tel:/i)) return { kind: "phone", number: decode(s.slice(4)) };
  const sms = /^(?:sms|smsto|mms|mmsto):([^:?]*)(?::([\s\S]*)|\?(.*))?$/i.exec(s);
  if (sms) return { kind: "sms", number: decode(sms[1] as string), ...opt("body", clean(sms[2]) ?? clean(query(sms[3] ?? "").body)) };
  const geo = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,[^?]*)?(?:\?(.*))?$/i.exec(s);
  if (geo) {
    const lat = Number(geo[1]);
    const lon = Number(geo[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      const q = query(geo[3] ?? "").q;
      const named = /\(([^)]+)\)\s*$/.exec(q ?? "")?.[1] ?? (q && !/^-?\d/.test(q) ? q : undefined);
      return { kind: "place", lat, lon, ...opt("label", clean(named)) };
    }
  }
  const mark = /^MEBKM:/i.test(s) ? field(fields(s.slice(6)), "URL") : undefined;
  if (mark) return { kind: "url", url: mark };
  if (is(/^url(to)?:/i) && /^url(to)?:\s*https?:/i.test(s)) return { kind: "url", url: s.replace(/^url(to)?:\s*/i, "") };
  if (is(/^https?:\/\/\S+$/i)) return { kind: "url", url: s };
  if (BARE_URL.test(s) && !EMAIL.test(s)) return { kind: "url", url: `https://${s}` };
  if (EMAIL.test(s)) return { kind: "email", to: s };
  if (is(/^[a-z][a-z0-9+.-]{1,30}:\/\/\S+$/i)) return { kind: "app", link: s };
  return { kind: "text", text };
}

/** One line that tells this code from others in a list. */
export function lineOf(c: CodeContent): string {
  switch (c.kind) {
    case "url":
      return c.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
    case "wifi":
      return c.ssid;
    case "contact":
      return [c.name, c.company !== c.name ? c.company : undefined].filter(Boolean).join(" · ");
    case "email":
      return c.to;
    case "phone":
    case "sms":
      return c.number;
    case "event":
      return c.title || (c.start ?? "");
    case "place":
      return c.label ?? `${c.lat}, ${c.lon}`;
    case "product":
      return c.digits;
    case "book":
      return c.isbn;
    case "invoice":
      return c.invoice.number ?? (c.invoice.items ?? []).map((i) => i.name).join(", ");
    case "pay":
      return c.to ?? c.account ?? "";
    case "boarding":
      return c.flights.map((f) => `${f.flight} ${f.from} → ${f.to}`).join(", ");
    case "otp":
      return [c.issuer, c.account].filter(Boolean).join(" · ");
    case "app":
      return c.link;
    case "text":
      return c.text.replace(/\s+/g, " ").trim();
  }
}

type Corners = readonly { x: number; y: number }[];

/** How far apart two codes lie, in widths of the first, when they stand side by side like the two of an invoice; otherwise null. */
function apart(a: Corners, b: Corners): number | null {
  const [p, q] = [a[0], a[1]];
  if (!p || !q || b.length === 0) return null;
  const size = Math.hypot(q.x - p.x, q.y - p.y);
  if (size <= 0) return null;
  const mean = (c: Corners, k: "x" | "y") => c.reduce((n, at) => n + at[k], 0) / c.length;
  const [dx, dy] = [mean(b, "x") - mean(a, "x"), mean(b, "y") - mean(a, "y")];
  // Along the code's own sides: the paper can lie any way round.
  const [u, v] = [Math.abs(dx * (q.x - p.x) + dy * (q.y - p.y)) / size ** 2, Math.abs(dy * (q.x - p.x) - dx * (q.y - p.y)) / size ** 2];
  return Math.max(u, v) < 3 && Math.min(u, v) < 0.7 ? u + v : null;
}

/**
 * Codes in view that belong together count as one: the two halves of a Taiwanese e-invoice, told by
 * standing side by side and by the number of goods. `more` is the text of the right-hand code. One
 * without a partner stays out as long as there is an invoice to look at. Corners in pixels, or all
 * in the same units.
 */
export function joinCodes<T extends { text: string; type: CodeType; at?: Corners | null }>(codes: readonly T[]): (T & { content: CodeContent; more?: string })[] {
  const all = codes.map((c) => ({ ...c, content: readCode(c.text, c.type) }));
  const goodsOf = (c: CodeContent) => (c.kind === "invoice" && c.half ? (c.invoice.items?.length ?? 0) : null);
  const lefts = all.filter((c) => c.content.kind === "invoice" && !c.content.half && c.content.invoice.format === "tw_einvoice");
  const halves = all.filter((c) => goodsOf(c.content) !== null);
  if (lefts.length === 0 || halves.length === 0) return all;
  const pairs = lefts.flatMap((left) =>
    halves.flatMap((right) => {
      const wanted = goodsOnTheRight(left.text);
      const odd = wanted !== null && wanted !== goodsOf(right.content);
      if (left.at && right.at) {
        const far = apart(left.at, right.at);
        return far === null ? [] : [{ left, right, far: far + (odd ? 1 : 0) }];
      }
      // Nobody knows where they lie: only when there is no doubt.
      return (lefts.length === 1 && halves.length === 1) || !odd ? [{ left, right, far: 0 }] : [];
    }),
  );
  pairs.sort((x, y) => x.far - y.far);
  const partner = new Map<object, string>();
  const taken = new Set<object>();
  for (const { left, right } of pairs) {
    if (partner.has(left) || taken.has(right)) continue;
    partner.set(left, right.text);
    taken.add(right);
  }
  return all
    .filter((c) => !halves.includes(c))
    .map((c) => {
      const more = partner.get(c);
      return more === undefined ? c : { ...c, content: readCode(c.text, c.type, { others: [more] }), more };
    });
}

/** The left-hand code of an e-invoice says that goods are missing: its partner is worth a moment. */
export const wantsHalf = (text: string): boolean => (goodsOnTheRight(text) ?? 0) > 0;
