/** A business card as a contact: what its lines say, and as a file every address book opens. */
import { extractFields, isFirmName, type OcrPage } from "@freedomscan/core";
import type { Field, Locale, RegionCode } from "@freedomscan/schema";
import type { ContactInfo } from "../codes/content.ts";
import { nameParts } from "../codes/names.ts";
import { findEntities, type Entity } from "./entities.ts";

export interface CardContact extends ContactInfo {
  mobiles: string[];
  /** Numbers as they stand on the card, by what the phone gets. */
  printed: Readonly<Record<string, string>>;
}

const FAX = /(?:fax|facsimile|傳真|传真|ファックス|ファクス|(?<![A-Za-z])f)[\s.:：)）]*$/i;
const MOBILE = /(?:mobile|cell(?:ular)?|handy|móvil|movil|celular|cellulare|portable|手機|手机|行動(?:電話)?|携帯(?:電話)?|(?<![A-Za-z])(?:mob|m))[\s.:：)）]*$/i;
/** Numbers only mobiles have: Taiwan, mainland China, Japan. */
const MOBILE_NUMBER = /^(?:09\d{8}$|\+?8869|1[3-9]\d{9}$|\+?861[3-9]|0[789]0\d{8}$)/;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

interface Side {
  field: (key: string) => string | undefined;
  phones: Entity[];
  faxes: Entity[];
  emails: string[];
  links: string[];
  firms: string[];
  mobiles: string[];
}

function sideOf(page: OcrPage, o: { locale: Locale; region: RegionCode }): Side {
  const fields = extractFields({ type: "business_card", pages: [page], locale: o.locale, region: o.region });
  const things = findEntities(page.text, o);
  const before = (e: Entity): string => page.text.slice(0, e.start);
  const of = (kind: Entity["kind"]): Entity[] => things.filter((e, i) => e.kind === kind && things.findIndex((x) => x.kind === kind && x.value === e.value) === i);
  const phones = of("phone").filter((e) => !FAX.test(before(e)));
  return {
    field: (key) => {
      const v = fields.find((f) => f.key === key)?.value;
      return typeof v === "string" && v.trim() ? v.trim() : undefined;
    },
    phones,
    faxes: of("phone").filter((e) => FAX.test(before(e))),
    emails: of("email").map((e) => e.value),
    links: of("link").map((e) => e.value),
    firms: page.lines.map((l) => l.text.trim()).filter(isFirmName),
    mobiles: phones.filter((e) => MOBILE.test(before(e)) || MOBILE_NUMBER.test(e.value)).map((e) => e.value),
  };
}

/**
 * `pages`: the side in view first, then the back. What is missing is filled in from there; more numbers
 * are only taken from a side that belongs to the same person. `confirmed`: what the user has checked.
 */
export function contactOf(pages: readonly OcrPage[], confirmed: readonly Field[], o: { locale: Locale; region: RegionCode; fax: string }): CardContact | null {
  const sides = pages.map((p) => sideOf(p, o));
  const front = sides[0];
  if (!front) return null;
  const shares = (s: Side): boolean => s.phones.some((x) => front.phones.some((y) => y.value === x.value)) || s.emails.some((x) => front.emails.includes(x));
  const mine = sides.filter((s) => s === front || (front.phones.length === 0 && front.emails.length === 0) || (s.phones.length === 0 && s.emails.length === 0) || shares(s));
  const sure = (key: string): string | undefined => {
    const v = confirmed.find((f) => f.key === key && f.confirmed)?.value;
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  const one = (key: string): string | undefined => sure(key) ?? mine.map((s) => s.field(key)).find(Boolean);
  const all = <T>(of: (s: Side) => readonly T[]): T[] => [...new Set(mine.flatMap(of))];
  const printed: Record<string, string> = {};
  for (const e of all((s) => [...s.phones, ...s.faxes])) printed[e.value] ??= e.text;
  const phones = [...new Set(all((s) => s.phones).map((e) => e.value))];
  const emails = all((s) => s.emails);
  // A number the phone rules don't know is still the one on the card.
  if (phones.length === 0 && one("phone")) phones.push(one("phone")!);
  if (emails.length === 0 && one("email")) emails.push(one("email")!);

  const person = one("name");
  let company = one("company");
  // Two sides in two languages: the company as the person is written.
  const firms = all((s) => s.firms);
  const own = person !== undefined && CJK.test(person);
  if (!sure("company")) company = firms.find((f) => CJK.test(f) === own) ?? firms[0] ?? (company === person ? undefined : company);

  const name = person ?? company ?? emails[0] ?? phones[0];
  if (!name || (phones.length === 0 && emails.length === 0 && !(person && (company || one("title"))))) return null;
  const faxes = [...new Set(all((s) => s.faxes).map((e) => e.value))];
  const url = all((s) => s.links)[0] ?? one("website");
  const more = { company, title: one("title"), address: one("address"), url, note: faxes.length > 0 ? faxes.map((f) => `${o.fax} ${printed[f] ?? f}`).join("\n") : undefined };
  return { name, phones, mobiles: all((s) => s.mobiles), emails, printed, ...(Object.fromEntries(Object.entries(more).filter(([, v]) => v)) as Partial<ContactInfo>) };
}

/** vCard 3.0: the version every phone and mail program reads. */
export function vcardOf(c: ContactInfo): string {
  const safe = (s: string): string => s.replace(/\\/g, "\\\\").replace(/([;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
  const [family, given] = c.name === c.company ? ["", ""] : nameParts(c.name);
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${safe(family)};${safe(given)};;;`,
    `FN:${safe(c.name)}`,
    c.company && `ORG:${safe(c.company)}`,
    c.title && `TITLE:${safe(c.title)}`,
    ...c.phones.map((p) => `TEL;TYPE=${c.mobiles?.includes(p) || MOBILE_NUMBER.test(p) ? "CELL" : "WORK"}:${p}`),
    ...c.emails.map((m) => `EMAIL;TYPE=INTERNET:${safe(m)}`),
    c.address && `ADR;TYPE=WORK:;;${safe(c.address)};;;;`,
    c.url && `URL:${safe(c.url)}`,
    c.note && `NOTE:${safe(c.note)}`,
    "END:VCARD",
  ];
  return `${lines.filter(Boolean).join("\r\n")}\r\n`;
}
