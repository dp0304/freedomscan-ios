/**
 * The questions of a worksheet, from the text lines of its page: where each one begins (its number),
 * and how far it goes. Works for one and two columns, and for sheets with several sums in a row.
 */
import type { Box } from "@freedomscan/schema";

export interface QuestionBlock {
  box: Box;
  /** As printed: "3", "(2)", "二". */
  number?: string;
  text: string;
}
export interface TextLine {
  text: string;
  box: Box;
}

type Level = "main" | "section" | "sub" | "part";
interface Start {
  level: Level;
  n: number;
  label: string;
}

const HAN = "一二三四五六七八九十";
function han(s: string): number {
  const ten = s.indexOf("十");
  if (ten < 0) return HAN.indexOf(s) + 1;
  return (ten === 0 ? 1 : HAN.indexOf(s[0]!) + 1) * 10 + (ten === s.length - 1 ? 0 : HAN.indexOf(s[s.length - 1]!) + 1);
}
const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : han(s));

/** Exams of Taiwan leave the place for the answer before the number: "(　) 3. …". */
const BLANK = String.raw`^(?:[(\[]\s*[A-Ea-eOoXx○×✓✗]?\s*[)\]]\s*)?`;
const MAIN = new RegExp(`${BLANK}(?:第\\s*(\\d{1,3}|[${HAN}]{1,3})\\s*[題题]|(?:question|problem|exercise|q)\\s*\\.?\\s*(\\d{1,3})(?!\\d)|[[【]?(\\d{1,3})(?:\\s*[\\]】]|\\s*[.、)](?!\\d)))`, "i");
const SUB = new RegExp(`^\\(\\s*(\\d{1,2}|[${HAN}]{1,3})\\s*\\)`);
const SECTION = new RegExp(`^([${HAN}]{1,3})\\s*[、.]`);

/** The number a line begins with, if it begins a question. */
export function startOf(raw: string): Start | null {
  const s = raw.trim();
  const ring = /^[\u2460-\u2473]/.exec(s);
  if (ring) return { level: "part", n: s.charCodeAt(0) - 0x245f, label: ring[0] };
  const t = s.normalize("NFKC");
  const main = MAIN.exec(t);
  if (main) {
    const n = (main[1] ?? main[2] ?? main[3])!;
    return { level: "main", n: num(n), label: n };
  }
  const sub = SUB.exec(t);
  if (sub) return { level: "sub", n: num(sub[1]!), label: `(${sub[1]})` };
  const section = SECTION.exec(t);
  if (section) return { level: "section", n: num(section[1]!), label: section[1]! };
  return null;
}

const median = (v: number[]): number => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1]! : 0);
const heightOf = (l: TextLine) => l.box[3] - l.box[1];

/** Two columns when hardly a line crosses some place near the middle, and both sides stand next to each other. */
export function splitColumns<T extends { box: Box }>(lines: readonly T[]): T[][] {
  if (lines.length < 6) return [[...lines]];
  let best = { cross: Infinity, x: 0, run: 0 };
  let from = 0;
  for (let i = 34; i <= 66; i++) {
    const x = i / 100;
    const cross = lines.filter((l) => l.box[0] < x - 0.005 && l.box[2] > x + 0.005).length;
    if (cross < best.cross) best = { cross, x, run: 1 };
    else if (cross === best.cross && from === i - 1) best = { cross, x: best.x, run: best.run + 1 };
    if (cross === best.cross) from = i;
  }
  const x = best.x + (best.run - 1) / 200;
  const left = lines.filter((l) => (l.box[0] + l.box[2]) / 2 < x);
  const right = lines.filter((l) => (l.box[0] + l.box[2]) / 2 >= x);
  if (best.cross > lines.length * 0.12 || left.length < 3 || right.length < 3) return [[...lines]];
  // Answers in the margin and drawings beside the text are not a second column.
  if (Math.min(left.length, right.length) < 0.35 * Math.max(left.length, right.length)) return [[...lines]];
  const span = (v: readonly T[]) => [Math.min(...v.map((l) => l.box[1])), Math.max(...v.map((l) => l.box[3]))] as const;
  const [a, b] = [span(left), span(right)];
  const shared = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
  return shared > 0.4 * Math.min(a[1] - a[0], b[1] - b[0]) ? [left, right] : [[...lines]];
}

/** Which kind of number counts the questions on this page; the others are headings or parts of them. */
function levelOf(starts: readonly Start[]): Level | null {
  const count = (l: Level) => starts.filter((s) => s.level === l).length;
  if (count("main") > 0) return "main";
  if (count("section") > 0) return count("sub") >= 2 * count("section") ? "sub" : "section";
  if (count("sub") > 0) return "sub";
  return count("part") > 0 ? "part" : null;
}

const ABOVE: Record<Level, readonly Level[]> = { main: ["section"], section: [], sub: ["section", "main"], part: ["section", "main", "sub"] };

export function questionBlocks(all: readonly TextLine[]): QuestionBlock[] {
  const lines = all.filter((l) => l.text.trim() !== "" && l.box[2] > l.box[0] && l.box[3] > l.box[1]);
  if (lines.length === 0) return [];
  const level = levelOf(lines.flatMap((l) => startOf(l.text) ?? []));
  const tall = median(lines.map(heightOf));
  return splitColumns(lines).flatMap((column) => (level ? numbered(column, level, tall) : paragraphs(column, tall)));
}

function numbered(column: readonly TextLine[], level: Level, tall: number): QuestionBlock[] {
  const lines = [...column].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  const left = Math.min(...lines.map((l) => l.box[0]));
  const right = Math.max(...lines.map((l) => l.box[2]));
  const starts: { line: TextLine; label: string }[] = [];
  const ends: number[] = [];
  let before: number | null = null;
  for (const line of lines) {
    const s = startOf(line.text);
    if (!s) continue;
    if (ABOVE[level].includes(s.level)) {
      ends.push(line.box[1]);
      if (level !== "main") before = null;
    } else if (s.level === level && (before === null || s.n === 1 || (s.n > before && s.n <= before + 5))) {
      // "12." in the middle of a calculation is not question 12.
      starts.push({ line, label: s.label });
      before = s.n;
    }
  }
  return starts.map(({ line, label }) => {
    const [x0, y0, , y1] = line.box;
    const beside = starts.filter((o) => o.line !== line && o.line.box[0] > x0 + 0.02 && Math.min(o.line.box[3], y1) - Math.max(o.line.box[1], y0) > 0.5 * Math.min(heightOf(o.line), y1 - y0));
    const edge = beside.length ? Math.min(...beside.map((o) => o.line.box[0])) - 0.012 : right;
    const below = [...starts.filter((o) => o.line.box[1] > y0 + 0.5 * tall && o.line.box[0] < edge - 0.01 && (beside.length === 0 || o.line.box[0] > x0 - 0.05)).map((o) => o.line.box[1]), ...ends.filter((y) => y > y0)];
    const floor = below.length ? Math.min(...below) : Infinity;
    const own = lines.filter((l) => {
      const cx = (l.box[0] + Math.min(l.box[2], 1)) / 2;
      const cy = (l.box[1] + l.box[3]) / 2;
      return l === line || (cy > y0 && cy < floor && cx < edge && (beside.length === 0 || cx > x0 - 0.02));
    });
    const bottom = floor === Infinity ? Math.max(...own.map((l) => l.box[3])) + tall * 0.4 : floor - tall * 0.15;
    // Room to the right belongs to the question too: drawings stand there.
    const start = beside.length || own.length === 0 ? x0 : Math.min(left + 0.03, ...own.map((l) => l.box[0]));
    return { box: padded([start, y0 - tall * 0.35, edge, bottom]), number: label, text: own.map((l) => l.text.trim()).join("\n") };
  });
}

/** Without numbers: what stands together is one question. */
function paragraphs(column: readonly TextLine[], tall: number): QuestionBlock[] {
  const lines = [...column].sort((a, b) => a.box[1] - b.box[1]);
  const groups: TextLine[][] = [];
  let bottom = -1;
  for (const l of lines) {
    if (groups.length === 0 || l.box[1] - bottom > tall * 1.1) groups.push([l]);
    else groups[groups.length - 1]!.push(l);
    bottom = Math.max(bottom, l.box[3]);
  }
  return groups.map((g) => ({
    box: padded([Math.min(...g.map((l) => l.box[0])), Math.min(...g.map((l) => l.box[1])) - tall * 0.35, Math.max(...g.map((l) => l.box[2])), Math.max(...g.map((l) => l.box[3])) + tall * 0.35]),
    text: g.map((l) => l.text.trim()).join("\n"),
  }));
}

const padded = (b: Box): Box => [Math.max(0, b[0] - 0.012), Math.max(0, b[1]), Math.min(1, b[2] + 0.012), Math.min(1, Math.max(b[3], b[1] + 0.01))];
