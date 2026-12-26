/**
 * When the next holiday of a greeting card is. Lunar dates come from the studio's table (2020–2050);
 * Mother's, Father's and Teachers' Day differ between countries.
 */
import { lunarOf } from "@freedomscan/studio/compose/lunar";

export interface Upcoming {
  card: string;
  /** ISO date of the day itself. */
  date: string;
  /** Days from today; 0 is today. */
  days: number;
}

type Rule = (year: number, country: string) => string | null;

const iso = (y: number, m: number, d: number): string => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const DAY = 86_400_000;
const at = (date: string): number => Date.parse(`${date}T00:00:00Z`);

/** The nth Sunday of a month. */
export function nthSunday(year: number, month: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return iso(year, month, 1 + ((7 - first) % 7) + (n - 1) * 7);
}

/** Western Easter Sunday (Gauss, in the form of Meeus and Jones). */
export function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return iso(year, Math.floor(n / 31), (n % 31) + 1);
}

/** Gregorian date of a day in the lunar year that begins in `year`. */
export function lunarDay(year: number, month: number, day: number): string | null {
  // The lunar year begins between 21 January and 20 February, so month m is found within these days.
  const from = at(iso(year, 1, 20)) + (month - 1) * 29 * DAY;
  for (let i = 0; i < 70; i++) {
    const d = new Date(from + i * DAY);
    const l = lunarOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    if (l && l.year === year && l.month === month && !l.leap && l.day === day) return d.toISOString().slice(0, 10);
  }
  return null;
}

const RULES: Record<string, Rule> = {
  "card-new-year": (y) => iso(y, 1, 1),
  "card-spring-festival": (y) => lunarDay(y, 1, 1),
  "card-lantern-festival": (y) => lunarDay(y, 1, 15),
  "card-valentine": (y) => iso(y, 2, 14),
  // Mothering Sunday is the fourth Sunday of Lent, three weeks before Easter.
  "card-mothers-day": (y, c) => (c === "GB" || c === "IE" ? new Date(at(easter(y)) - 21 * DAY).toISOString().slice(0, 10) : nthSunday(y, 5, 2)),
  "card-dragon-boat": (y) => lunarDay(y, 5, 5),
  "card-fathers-day": (y, c) => (c === "TW" ? iso(y, 8, 8) : c === "AU" || c === "NZ" ? nthSunday(y, 9, 1) : nthSunday(y, 6, 3)),
  "card-teachers-day": (y, c) => (c === "TW" ? iso(y, 9, 28) : c === "CN" || c === "HK" || c === "MO" ? iso(y, 9, 10) : iso(y, 10, 5)),
  "card-mid-autumn": (y) => lunarDay(y, 8, 15),
  "card-christmas": (y) => iso(y, 12, 25),
};

/** New Year wishes are still welcome some days later. */
const STILL: Record<string, number> = { "card-spring-festival": 7, "card-new-year": 3 };

/** The holidays from today on, nearest first. */
export function upcoming(today: string, country: string): Upcoming[] {
  const year = Number(today.slice(0, 4));
  const out: Upcoming[] = [];
  for (const [card, rule] of Object.entries(RULES)) {
    for (const y of [year, year + 1]) {
      const date = rule(y, country);
      if (!date) continue;
      const days = Math.round((at(date) - at(today)) / DAY);
      if (days < -(STILL[card] ?? 0)) continue;
      out.push({ card, date, days });
      break;
    }
  }
  return out.sort((a, b) => a.days - b.days || a.card.localeCompare(b.card));
}
