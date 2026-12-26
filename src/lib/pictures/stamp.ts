/** What people filled in for photo stamps, kept once for all designs: the company is the same on each of them. */
import type { StampFields, StampId, StampOptions } from "@freedomscan/studio/compose";
import { templateInfo } from "@freedomscan/studio/compose/registry";
import type { PageLang } from "./lang.ts";
import { isRough, type Where } from "./position.ts";

export type StampCorner = NonNullable<StampOptions["at"]>;
export interface StampMemory {
  /** Values by field; `title` is kept per design, every design has its own heading. */
  values: Record<string, unknown>;
  titles: Partial<Record<StampId, string>>;
  /** Moved to another corner, by design. */
  at: Partial<Record<StampId, StampCorner>>;
  scale?: number;
}
export const EMPTY_STAMP: StampMemory = { values: {}, titles: {}, at: {} };
/** Where a design stands when nobody moved it. */
export const usualCorner = (d: StampId): StampCorner => (d === "stamp-film" ? "bottom-right" : d === "stamp-calendar" ? "top-right" : "bottom-left");

/** From the settings; anything odd starts empty. */
export function readStamp(text: string): StampMemory {
  try {
    const v = JSON.parse(text) as StampMemory;
    if (!v || typeof v !== "object" || typeof v.values !== "object" || v.values === null) return EMPTY_STAMP;
    return { values: v.values, titles: v.titles && typeof v.titles === "object" ? v.titles : {}, at: v.at && typeof v.at === "object" ? v.at : {}, ...(typeof v.scale === "number" ? { scale: Math.min(1.4, Math.max(0.7, v.scale)) } : {}) };
  } catch {
    return EMPTY_STAMP;
  }
}

/** The values one design shows, as its form wants them. */
export function stampValues(m: StampMemory, design: StampId): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const s of templateInfo(design).slots) {
    if (s.key === "time") continue;
    const v = s.key === "title" ? m.titles[design] : m.values[s.key];
    if (v !== undefined && v !== "") out[s.key] = v;
  }
  return out;
}

/** The form's values back into the memory. What another design needs stays. */
export function keepStamp(m: StampMemory, design: StampId, values: Record<string, unknown>): StampMemory {
  const next: StampMemory = { ...m, values: { ...m.values }, titles: { ...m.titles } };
  for (const s of templateInfo(design).slots) {
    if (s.key === "time") continue;
    const v = values[s.key];
    const empty = v === undefined || v === "";
    if (s.key === "title") {
      if (empty) delete next.titles[design];
      else next.titles[design] = String(v);
    } else if (empty) delete next.values[s.key];
    else next.values[s.key] = v;
  }
  return next;
}

const NUMBERS = new Set(["temperature", "altitude"]);

/** `where`: the phone's position while it is on; it goes before what was typed. */
export function stampOptions(m: StampMemory, design: StampId, o: { lang: PageLang; time: string; where?: Where | null }): StampOptions {
  const fields: Record<string, unknown> = { time: o.time };
  for (const [k, v] of Object.entries(stampValues(m, design))) {
    if (NUMBERS.has(k)) {
      const n = Number(String(v).replace(",", "."));
      if (Number.isFinite(n)) fields[k] = n;
    } else if (k === "lines" && Array.isArray(v)) {
      const rows = (v as { label?: string; value?: string }[]).filter((r) => (r.label ?? "").trim() !== "" || (r.value ?? "").trim() !== "").map((r) => ({ label: r.label ?? "", value: r.value ?? "" }));
      if (rows.length > 0) fields[k] = rows;
    } else fields[k] = typeof v === "string" ? v.trim() : v;
  }
  if (o.where) {
    const has = new Set(templateInfo(design).slots.map((s) => s.key));
    if (has.has("place") && o.where.place) fields.place = o.where.place;
    // Seconds of a degree on a photo say "here", not "within two kilometres".
    if (has.has("coords") && !isRough(o.where)) fields.coords = { lat: o.where.lat, lon: o.where.lon };
    // Phones without a height say 0.
    if (has.has("altitude") && o.where.altitude) fields.altitude = Math.round(o.where.altitude);
  }
  return { design, lang: o.lang, fields: fields as StampFields, at: m.at[design] ?? usualCorner(design), ...(m.scale ? { scale: m.scale } : {}) };
}

/** Local time as the templates read it: "2026-12-22T17:08:05". */
export function localTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** "9:05", "09:05", "0905", "9點05" → "09:05"; null when it isn't a time. */
export function readClock(text: string): string | null {
  const m = /^\s*(\d{1,2})\s*[:：.點点時时h]?\s*(\d{2})\s*分?\s*$/.exec(text);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` : null;
}
