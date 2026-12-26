/**
 * P 圖檢測: what the checks of pictures (`tamper.check`) and of PDFs (`pdf.traces`) found, brought
 * together page by page, with the numbers people see on the page, in the list and on the shared picture.
 */
import type { TamperFinding } from "@freedomscan/ai";
import type { PdfTraces } from "@freedomscan/pdf/traces";
import type { Box } from "@freedomscan/schema";
import type { TamperFound } from "../../../engine/src/tasks/tamper.ts";

export type { TamperFound } from "../../../engine/src/tasks/tamper.ts";
export type Turn = 0 | 90 | 180 | 270;

/** Why a place stands out. The first four are about pictures, the others about PDFs. */
export type Why = "text" | "compression" | "copied" | "painted" | "covered" | "changed" | "mixed";
/** What an explanation starts with, when a place has several reasons: the one people can check with their own eyes. */
const ORDER: readonly Why[] = ["covered", "changed", "mixed", "copied", "text", "painted", "compression"];

export type Level = "none" | "look_closer" | "likely_edited";
const RANK: Record<Level, number> = { none: 0, look_closer: 1, likely_edited: 2 };
export const strongest = (levels: readonly Level[]): Level => levels.reduce<Level>((a, b) => (RANK[b] > RANK[a] ? b : a), "none");

export interface Sign {
  /** Fractions of the picture that is shown. */
  box: Box;
  why: Why[];
  strong: boolean;
  /** 0..1 */
  score?: number;
  /** The place with the same content. */
  twin?: Box;
  /** PDFs: the words that stood there, and those that stand there now. */
  before?: string;
  after?: string;
}

export type FileNote =
  | { code: "editor"; name: string }
  /** ISO, without zone. */
  | { code: "changed_later"; from?: string; to: string }
  | { code: "additions"; count: number }
  | { code: "pages_before"; count: number }
  | { code: "resaved" }
  | { code: "traces_lost" }
  | { code: "signed" };

/** What was looked at: the photo as it came, the PDF page, or the page as the app keeps it. */
export type Source = "photo" | "pdf" | "page";

export interface PageReport {
  key: string;
  source: Source;
  /** The picture the places are marked on; null: the page itself. */
  shown: { uri: string; width: number; height: number } | null;
  level: Level;
  signs: Sign[];
  notes: FileNote[];
  /** The strength of the signs as a picture over `box` of what is shown. */
  heat: { uri: string; box: Box } | null;
}

/** A sign with its number, counted through the document. */
export interface Spot extends Sign {
  n: number;
  key: string;
  /** 1-based. */
  page: number;
}

// Places ------------------------------------------------------------------------------------------

/** The box on a page that is turned clockwise. */
export function turnBox([x0, y0, x1, y1]: Box, turn: Turn): Box {
  if (turn === 90) return [1 - y1, x0, 1 - y0, x1];
  if (turn === 180) return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
  if (turn === 270) return [y0, 1 - x1, y1, 1 - x0];
  return [x0, y0, x1, y1];
}
export const turnBy = (a: number, b: number): Turn => ((((a + b) % 360) + 360) % 360) as Turn;

/** A place within `frame` as a place on the page. */
export const boxIn = (frame: Box, b: Box): Box => {
  const [w, h] = [frame[2] - frame[0], frame[3] - frame[1]];
  const part = (v: number) => Math.min(1, Math.max(0, v));
  return [part(frame[0] + b[0] * w), part(frame[1] + b[1] * h), part(frame[0] + b[2] * w), part(frame[1] + b[3] * h)];
};

// Pictures ----------------------------------------------------------------------------------------

/** "2026:12:01 09:30:00" as cameras write it. */
const exifDate = (s: string): string | null => {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d)/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00` : null;
};

/** From here on the check itself calls a picture probably edited. */
const SURE = 0.8;

/** A copy is found from both ends; it is one thing to look at. The stronger end comes first. */
function once(spots: TamperFound["spots"]): TamperFound["spots"] {
  const out: TamperFound["spots"] = [];
  for (const s of spots) {
    const other = s.twin && out.find((o) => o.twin && overlap(o.twin, s.box) > 0.5 && overlap(o.box, s.twin!) > 0.5);
    if (!other || s.why.some((w) => !other.why.includes(w))) out.push(s);
  }
  return out;
}

/** Two equal figures of one number: that is typed print, not a copy from elsewhere. */
function alone(s: TamperFound["spots"][number]): TamperFound["spots"][number] {
  if (!s.twin || s.why.length < 2 || overlap(s.box, s.twin) < 0.5) return s;
  const { twin: _same, ...rest } = s;
  return { ...rest, why: s.why.filter((w) => w !== "copied") };
}

/** `frame`: where the checked picture lies on what is shown. */
export function ofPicture(found: TamperFound, frame: Box = [0, 0, 1, 1]): Pick<PageReport, "level" | "signs" | "notes" | "heat"> {
  return {
    level: found.level,
    signs: once(found.spots.map(alone)).map((s) => ({ box: boxIn(frame, s.box), why: inOrder(s.why), strong: s.score >= SURE, score: s.score, ...(s.twin ? { twin: boxIn(frame, s.twin) } : {}) })),
    notes: found.notes.flatMap((n): FileNote[] => {
      if (n.code === "editor") return [{ code: "editor", name: n.detail }];
      if (n.code !== "changed_later") return [{ code: n.code }];
      const to = exifDate(n.detail);
      return to ? [{ code: "changed_later", to }] : [];
    }),
    heat: found.heat ? { uri: found.heat, box: frame } : null,
  };
}

const inOrder = (why: readonly Why[]): Why[] => ORDER.filter((w) => why.includes(w));

// PDFs --------------------------------------------------------------------------------------------

/** Other words than before are a change of what the page says; words that were only added or hidden can be a form or a blacked-out name. */
const isStrong = (s: PdfTraces["signs"][number]): boolean => s.kind !== "mixed" && s.before !== "" && s.after !== "";

export function ofPdfPage(traces: PdfTraces, page: number, turn: Turn): Pick<PageReport, "level" | "signs"> {
  const signs: Sign[] = [];
  for (const s of traces.signs) {
    if (s.page !== page) continue;
    const box = turnBox(s.box as Box, turn);
    // The patch, and the comparison with the version before, tell the same story once.
    const same = signs.find((o) => overlap(o.box, box) > 0.5);
    if (same) {
      same.why = inOrder([...same.why, s.kind]);
      same.strong ||= isStrong(s);
      same.before ||= s.before;
      same.after ||= s.after;
    } else signs.push({ box, why: [s.kind], strong: isStrong(s), ...(s.before ? { before: s.before } : {}), ...(s.after ? { after: s.after } : {}) });
  }
  return { level: signs.some((s) => s.strong) ? "likely_edited" : signs.length > 0 ? "look_closer" : "none", signs };
}

/** Of the smaller one. */
function overlap(a: Box, b: Box): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1e-9, Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])));
}

/** Saving takes a moment: only what is minutes later was opened again. */
const LATER = 120_000;

export function ofPdfFile(t: PdfTraces): FileNote[] {
  const [from, to] = [t.created, t.modified];
  return [
    ...(t.editor ? [{ code: "editor" as const, name: t.editor }] : []),
    ...(to && (!from || Date.parse(to) - Date.parse(from) > LATER) && from ? [{ code: "changed_later" as const, from, to }] : []),
    ...(t.additions > 0 ? [{ code: "additions" as const, count: t.additions }] : []),
    ...(t.pagesBefore ? [{ code: "pages_before" as const, count: t.pagesBefore }] : []),
    ...(t.signed ? [{ code: "signed" as const }] : []),
  ];
}

// The whole document ------------------------------------------------------------------------------

/** Numbers through all pages, from top to bottom on each. */
export function numbered(reports: readonly PageReport[], keys: readonly string[]): Spot[] {
  const at = new Map(reports.map((r) => [r.key, r]));
  let n = 0;
  return keys.flatMap((key, i) =>
    [...(at.get(key)?.signs ?? [])].sort((a, b) => (Math.abs(a.box[1] - b.box[1]) > 0.012 ? a.box[1] - b.box[1] : a.box[0] - b.box[0])).map((s) => ({ ...s, n: ++n, key, page: i + 1 })),
  );
}

/** Every note once: the pages of one file all carry the same. */
export function notesOf(reports: readonly PageReport[]): FileNote[] {
  const seen = new Map<string, FileNote>();
  for (const n of reports.flatMap((r) => r.notes)) seen.set(JSON.stringify(n), n);
  return [...seen.values()];
}

/** The nearest place to a tap; a finger is wide. */
export function spotAt(spots: readonly Spot[], x: number, y: number, aspect: number): Spot | null {
  const reach = 0.035;
  const far = (b: Box) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]) / Math.max(0.1, aspect));
  const away = (s: Spot) => Math.min(far(s.box), s.twin ? far(s.twin) : 1);
  const best = spots.reduce<Spot | null>((a, s) => (a && away(a) <= away(s) ? a : s), null);
  return best && away(best) <= reach ? best : null;
}

// For the AI --------------------------------------------------------------------------------------

const said = (s: Sign): string => [s.before && `before: "${s.before}"`, s.after && `now: "${s.after}"`].filter(Boolean).join(", ");

export function findingsOf(spots: readonly Spot[], notes: readonly FileNote[]): TamperFinding[] {
  return [
    ...spots.map((s) => ({ code: s.why.join("+"), page: s.page, box: s.box, ...(s.score !== undefined ? { score: s.score } : {}), ...(said(s) ? { note: said(s) } : {}) })),
    ...notes.map((n) => {
      const note = n.code === "editor" ? n.name : n.code === "changed_later" ? [n.from, n.to].filter(Boolean).join(" → ") : n.code === "additions" || n.code === "pages_before" ? String(n.count) : "";
      return { code: n.code, ...(note ? { note } : {}) };
    }),
  ];
}

/** Changes when the findings do: an explanation belongs to what it was given. */
export const markOf = (findings: readonly TamperFinding[]): string => JSON.stringify(findings.map((f) => [f.code, f.page, f.box?.map((v) => Math.round(v * 1000)), f.note]));
