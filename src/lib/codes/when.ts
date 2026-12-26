/** Times as calendars write them (`20261224T190000Z`) and as people read them. */

/** Minutes that the clock in `zone` is ahead of UTC at that moment; null for a zone nobody knows. */
function ahead(utc: number, zone: string): number | null {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(utc));
    const n = (type: string) => Number(p.find((x) => x.type === type)?.value);
    return Math.round((Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute")) - utc) / 60000);
  } catch {
    return null;
  }
}

/**
 * `20261224` → `2026-12-24`; `20261224T190000` → `2026-12-24T19:00` (the clock on the wall, wherever
 * one is); with `Z` or a known zone → the instant, `2026-12-24T11:00:00.000Z`.
 */
export function instant(value: string, zone?: string): string | undefined {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2})(?::?(\d{2}))?(Z)?)?$/i.exec(value);
  if (!m) return undefined;
  const [y, mo, d, h, mi] = [1, 2, 3, 4, 5].map((i) => Number(m[i] ?? 0)) as [number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59) return undefined;
  if (m[4] === undefined) return `${m[1]}-${m[2]}-${m[3]}`;
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (m[7]) return new Date(wall).toISOString();
  if (zone) {
    const off = ahead(wall, zone.replace(/^"|"$/g, ""));
    if (off !== null) return new Date(wall - off * 60000).toISOString();
  }
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
}

/** The moment in milliseconds for the phone's calendar. Days start at midnight UTC there. */
export function calendarMs(time: string): number {
  if (time.length === 10) return Date.parse(`${time}T00:00:00Z`);
  return new Date(time).getTime();
}

/** Day and clock on this phone: `["2026-12-24", "19:00"]`; no clock for whole days. */
export function dayAndClock(time: string): [string, string | null] {
  if (time.length === 10) return [time, null];
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return [time.slice(0, 10), null];
  const two = (n: number) => String(n).padStart(2, "0");
  return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, `${two(d.getHours())}:${two(d.getMinutes())}`];
}
