/** Date helpers. File names and stored dates always use YYYY-MM-DD (App. B). */

const pad = (n: number, w = 2) => String(Math.abs(Math.trunc(n))).padStart(w, "0");

/** Local calendar date `YYYY-MM-DD`. */
export function isoDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local timestamp with offset, e.g. `2026-12-21T16:22:05-08:00` (App. C `capturedAt`). */
export function isoDateTimeLocal(d: Date = new Date()): string {
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const off = `${sign}${pad(Math.floor(Math.abs(offsetMin) / 60))}:${pad(Math.abs(offsetMin) % 60)}`;
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${off}`
  );
}

/** The day of a stored moment: as written with its own offset, in world time ("…Z", from the web app or a server) the day it was here. */
export function dayOf(iso: string): string {
  return /T\d{2}:.*Z$/i.test(iso) ? isoDate(new Date(iso)) : iso.slice(0, 10);
}

/** Parse `YYYY-MM-DD` as a local date at midnight (avoids the UTC shift of `new Date("2026-01-01")`). */
export function parseIsoDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole days from `from` to `to` (calendar days, local time). */
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86_400_000);
}

export function addDays(d: Date, days: number): Date {
  const r = new Date(d.getTime());
  r.setDate(r.getDate() + days);
  return r;
}
