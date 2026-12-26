/**
 * Formulas on a page that has been read, so that a tap takes them: the parts of its lines that are
 * mathematics and not words, with what stands above and below them. This only says where they are;
 * what they say is read from the picture.
 */
import type { DocPage } from "@freedomscan/ocr";
import type { Box } from "@freedomscan/schema";
import { around, corners } from "../read/page-text.ts";

const MOST = 40;

const RELATION = "=≠≈≡≅≃∼<>≤≥≪≫∝→←↔⇒⇐⇔⟶⟵⟷⟹⟺↦∈∉⊂⊃⊆⊇∥⊥";
const OPERATOR = "+-−–×÷·⋅∙*/^±∓∩∪∧∨⊕⊗∘";
const STRONG = /[∫∬∭∮∑∏√∛∂∇∞±∓]/u;
const SCRIPT = /[\^⁰¹²³⁴-⁹⁺⁻ⁿⁱ₀-₉₊₋ₐ-ₜ\u0370-\u03ff]/u;
const OPEN = "([{（⟨";
const CLOSE = ")]}）⟩";
/** Part of a formula when formulas are around, nothing by itself. */
const LOOSE = /[\d.,;%°'′″|!…_~∠△▱⊙∴∵∃∀½⅓⅔¼¾⅛\s]/u;
const LATIN = /\p{Script=Latin}/u;
const LETTER = /[\p{Script=Latin}\u0370-\u03ff]/u;

const NAMES = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln lg exp lim max min sup inf det dim ker deg gcd lcm mod arg rank diag sign sgn sinc rect erf var cov tr div rot grad curl const".split(" "));
/** Two letters that are words in the languages we read; everything else that short may be a product. */
const WORDS = new Set("is in it if of on or at as an am be by do go he hi me my no so to up us we de la le el en es et un il di da du au se si te tu ne je ce su lo al mi os um do na no ao am zu im wo er es da so ob".split(" "));

const has = (set: string, c: string | undefined): boolean => c !== undefined && c !== "" && set.includes(c);

/** Which letters of a line can be part of a formula. */
function mathy(own: readonly string[]): boolean[] {
  const out = own.map((c) => has(RELATION, c) || has(OPERATOR, c) || has(OPEN, c) || has(CLOSE, c) || STRONG.test(c) || SCRIPT.test(c) || LOOSE.test(c) || LETTER.test(c));
  for (let i = 0; i < own.length; i++) {
    // "2:3", but not "Example: x = 3".
    if (own[i] === ":" && /[\d\p{L})]/u.test(own[i - 1] ?? "") && /[\d\p{L}(]/u.test(own[i + 1] ?? "") && out[i - 1] && !/\s/.test(own[i + 1]!)) out[i] = true;
    if (!LATIN.test(own[i]!)) continue;
    let end = i;
    while (end < own.length && LATIN.test(own[end]!)) end++;
    const word = own.slice(i, end).join("");
    const [before, after] = [own[i - 1], own[end]];
    const tied = has(OPERATOR, before) || has(OPERATOR, after) || has(RELATION, before) || has(RELATION, after) || has(OPEN, before) || has(CLOSE, after) || has("∠△▱⊙", before);
    const fine =
      word.length === 1 ||
      NAMES.has(word.toLowerCase()) ||
      (word.length === 2 && (!WORDS.has(word) || near(own, i, end))) ||
      (word.length <= 4 && (tied || ((word === word.toUpperCase() || /\p{Ll}\p{Lu}/u.test(word)) && near(own, i, end)))) ||
      // f_max, rect(t).
      (word.length <= 6 && after === "(" && !/^s?\)/.test(own.slice(end + 1, end + 3).join("")));
    if (!fine) out.fill(false, i, end);
    i = end - 1;
  }
  return out;
}

/** Names of functions with what stands next to them, run together by the reader: 2abcosC, logyi, softmax, vdu. */
const GLUED = /^(?:\p{L}{0,4}(?:sin|cos|tan|cot|sec|csc|l?og|ln|exp|lim|max|min)\p{L}{0,3}|\p{L}{0,2}d\p{L})$/u;
/** A line with nothing but mathematics on it, however its names were read. */
function onlyMath(own: readonly string[], ok: readonly boolean[]): boolean {
  const line = own.join("");
  const rest = own.map((c, i) => (ok[i] ? " " : c)).join("").split(/\s+/).filter(Boolean);
  return rest.length > 0 && rest.every((w) => GLUED.test(w)) && (own.some((c) => has(RELATION, c)) || STRONG.test(line) || rest.join("") === line.trim());
}

/** A sign of equality or the like next to a word, blanks aside: "ABCD = 12". */
function near(own: readonly string[], start: number, end: number): boolean {
  let [a, b] = [start - 1, end];
  while (own[a] === " ") a--;
  while (own[b] === " ") b++;
  return has(RELATION, own[a]) || has(RELATION, own[b]);
}

/** Numbers of questions and options: "3.", "(2)", "B.", and signs that only lead in. */
const LEAD = /^(?:[\s,;.!%'′)\]}）]+|\(\d{1,2}\)\s*|（\d{1,2}）\s*|\d{1,2}[.)](?=\s*[^\d\s])\s*|[A-H][.)]\s*|[∴∵]\s*)/u;
const TAIL = /[\s,;.([{（∴∵]+$/u;
/** A short word at an end that no sign ties to the rest: "so x = 3"; and what is explained in brackets behind it. */
const WORD_FIRST = /^(?!d\p{L}\s)\p{Ll}{2,}\s+(?=[\p{L}\d(])/u;
const WORD_LAST = /(?:(?<=[\p{L}\d)²³°])\s+(?!d\p{L}$)\p{Ll}{2,}|\s*[（(][\p{L}\s]+)$/u;

interface Part {
  box: Box;
  /** Height of its line. */
  tall: number;
  text: string;
  /** Good enough to be shown. */
  whole: boolean;
  /** Nothing else stands on its line: it can be a part of a fraction. */
  alone: boolean;
  /** A comma or a full stop comes next. */
  stop: boolean;
}

const count = (s: string): number => Array.from(s).length;

/** The formula without what isn't part of it, as a range of letters. */
function trimmed(own: readonly string[], from: number, to: number): [number, number] {
  for (;;) {
    const s = own.slice(from, to).join("");
    const lead = LEAD.exec(s)?.[0] ?? (NAMES.has(/^\p{L}+/u.exec(s)?.[0].toLowerCase() ?? "") ? "" : (WORD_FIRST.exec(s)?.[0] ?? ""));
    if (lead) {
      from += count(lead);
      continue;
    }
    const tail = TAIL.exec(s)?.[0] ?? WORD_LAST.exec(s)?.[0] ?? "";
    if (tail) {
      to -= count(tail);
      continue;
    }
    // A bracket that isn't closed belongs to the sentence around.
    let depth = 0;
    let shut = -1;
    const open: number[] = [];
    for (let i = from; i < to; i++) {
      if (has(OPEN, own[i])) open.push(i);
      else if (has(CLOSE, own[i]) && open.pop() === undefined) shut = i;
    }
    depth = open.length;
    if (shut === to - 1) to--;
    else if (depth > 0 && open[0] === from) from++;
    else return [from, to];
    if (from >= to) return [from, to];
  }
}

const SIDE = /[\p{L}\d)\]²³°'′½¼¾∞|!%\u2070-\u209c]/u;
/** An equation, an integral, a sum of terms: not a date, a range or a code. */
function isFormula(s: string): boolean {
  if (STRONG.test(s) && /[\p{L}\d]/u.test(s)) return true;
  // X ~ N(0, 1)
  if (/\p{L}\s?~\s?\p{Lu}\(/u.test(s)) return true;
  const own = Array.from(s.replace(/\s+/g, ""));
  const letters = own.some((c) => LETTER.test(c));
  let [relation, operators, slashes] = [false, 0, 0];
  own.forEach((c, i) => {
    const between = SIDE.test(own[i - 1] ?? "") && /[\p{L}\d([{|√∫∑∠△½¼¾\-−+]/u.test(own[i + 1] ?? "");
    if (has(RELATION, c) && between) relation = true;
    if (has(OPERATOR, c) && between) c === "/" ? slashes++ : operators++;
  });
  if (relation) return letters || operators + slashes > 0;
  if (!letters || operators + slashes === 0) return false;
  // Not a unit: 80 g/m².
  if (operators > 0 && SCRIPT.test(s)) return true;
  // f(x + 1), O(n log n).
  if (/\p{L}\((?=[^)]*\p{L})[^)]*[+\-−×·/^\s][^)]*\)/u.test(s)) return true;
  return operators + slashes > 1 && /[+−×·*]|\s-\s/.test(s);
}

const starts = (s: string): boolean => has(RELATION, s[0]) || (has(OPERATOR, s[0]) && !/^[-−+±]\s?[\p{L}\d(]/u.test(s));
const ends = (s: string): boolean => has(RELATION, s[s.length - 1]) || has(OPERATOR, s[s.length - 1]);

function partsOf(page: DocPage): { parts: Part[]; words: Box[] } {
  const parts: Part[] = [];
  /** Everything else that was read: ink there isn't part of a formula. */
  const words: Box[] = [];
  for (const line of page.lines) {
    const own = Array.from(line.text);
    // A sign by itself that was taken for a character: + is 十, − is 一, ħ is 左. Its ink counts.
    if (/^\s*\p{Script=Han}\s*$/u.test(line.text)) continue;
    let ok = line.vertical ? own.map(() => false) : mathy(own);
    if (!line.vertical && onlyMath(own, ok)) ok = own.map(() => true);
    const [x0, y0, x1, y1] = line.bounds;
    const tall = line.vertical ? x1 - x0 : y1 - y0;
    const long = Math.max(1, x1 - x0);
    const place = (from: number, to: number): Box | null => (to > from ? around([corners(line, from, to - 1, page)]) : null);
    /** A gap as wide as this separates columns. */
    const wide = (i: number): boolean => i > 0 && ((line.spans[2 * i] ?? 0) - (line.spans[2 * i - 1] ?? 0)) * long > 3 * tall;
    let from = 0;
    const first = parts.length;
    const before = words.length;
    const word = (a: number, b: number) => {
      while (a < b && /\s/.test(own[a]!)) a++;
      while (b > a && /\s/.test(own[b - 1]!)) b--;
      const box = place(a, b);
      if (box) words.push(box);
    };
    for (let i = 0; i <= own.length; i++) {
      if (i < own.length && ok[i] === ok[from] && !(ok[i] && wide(i))) continue;
      if (!ok[from]) word(from, i);
      else {
        const [a, b] = trimmed(own, from, i);
        const box = place(a, b);
        const text = own.slice(a, b).join("");
        if (box && /[\p{L}\d]/u.test(text)) {
          parts.push({ box, tall: tall / (page.rotation % 180 === 0 ? page.height : page.width), text, whole: isFormula(text), alone: true, stop: /[,.;:，。；：、]/.test(own.slice(b, b + 2).join("")) });
          word(from, a);
          word(b, i);
          // ∂ or ∑ by itself is neither: its ink says more.
        } else if (text === "") word(from, i);
      }
      from = i;
    }
    if (words.length > before) for (const p of parts.slice(first)) p.alone = false;
  }
  return { parts, words };
}

const over = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);
const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** A fraction, a sum with its limits, an equation read in two pieces: put together again. `k`: height ÷ width of the page. */
function joined(parts: Part[], k: number): Part[] {
  const list = [...parts];
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < list.length && !again; i++) {
      for (let j = i + 1; j < list.length && !again; j++) {
        const [a, b] = [list[i]!, list[j]!];
        const [l, r] = a.box[0] <= b.box[0] ? [a, b] : [b, a];
        const open = ends(l.text) || starts(r.text);
        // Two equations below each other stay two.
        if (a.whole && b.whole && !open) continue;
        const small = Math.min(a.tall, b.tall);
        const across = over(a.box[0], a.box[2], b.box[0], b.box[2]);
        const down = over(a.box[1], a.box[3], b.box[1], b.box[3]);
        const stacked = across > 0.4 * Math.min(a.box[2] - a.box[0], b.box[2] - b.box[0]) && -down < 0.5 * small && a.alone && b.alone && !(a.whole && b.whole);
        const beside = down > 0.5 * Math.min(a.box[3] - a.box[1], b.box[3] - b.box[1]) && -across < 1.6 * Math.max(a.tall, b.tall) * k && (open || a.box[3] - a.box[1] > 1.8 * a.tall || b.box[3] - b.box[1] > 1.8 * b.tall);
        if (!stacked && !beside) continue;
        const text = `${l.text} ${r.text}`;
        list[i] = { box: join(a.box, b.box), tall: Math.max(a.tall, b.tall), text, whole: a.whole || b.whole || isFormula(text), alone: a.alone && b.alone, stop: r.stop };
        list.splice(j, 1);
        again = true;
      }
    }
  }
  return list;
}

const inside = (b: Box, x: number, y: number): boolean => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

/** Ink that wasn't read belongs to the formula it touches: limits, roots, bars. A line drawn below does not. */
function grown(p: Part, marks: readonly Box[], others: readonly Box[], k: number): Box {
  let box = p.box;
  const near = 0.3 * p.tall;
  const far: Box = [p.box[0] - 2 * p.tall * k, p.box[1] - 1.6 * p.tall, p.box[2] + 2 * p.tall * k, p.box[3] + 1.6 * p.tall];
  const free = marks.filter((m) => {
    const [x, y] = [(m[0] + m[2]) / 2, (m[1] + m[3]) / 2];
    if (p.stop && x > p.box[2] - 0.4 * p.tall * k && m[3] - m[1] < 0.4 * p.tall && y > (p.box[1] + p.box[3]) / 2) return false;
    if (!inside(far, x, y) || m[3] - m[1] > 3 * p.tall || m[2] - m[0] > Math.max(1.4 * p.tall, 7 * (m[3] - m[1])) * k) return false;
    return !others.some((o) => inside(o, x, y));
  });
  for (let again = true; again; ) {
    again = false;
    for (const m of free) {
      if (m[0] >= box[0] && m[1] >= box[1] && m[2] <= box[2] && m[3] <= box[3]) continue;
      const across = over(box[0], box[2], m[0], m[2]);
      const down = over(box[1], box[3], m[1], m[3]);
      if ((across > 0.5 * (m[2] - m[0]) && -down < near) || (down > 0.5 * (m[3] - m[1]) && -across < near * k)) {
        box = join(box, m);
        again = true;
      }
    }
  }
  return box;
}

/** More loose ink than this is a drawing or a photo. */
const LOOSE_INK = 2500;

/**
 * Formulas that stand by themselves, from their ink: whatever isn't words is put together by
 * distance, so that roots, limits, brackets and matrices are complete even where nothing was read.
 * `t`: height of a usual line, `k`: height ÷ width of the page.
 */
function blocks(parts: readonly Part[], words: readonly Box[], marks: readonly Box[], t: number, k: number): Box[] {
  const [w, h] = [(b: Box) => (b[2] - b[0]) / k, (b: Box) => b[3] - b[1]];
  // A letter that sticks out of its line belongs to it all the same.
  const read = words.map((b): Box => [b[0] - 0.1 * t * k, b[1] - 0.12 * t, b[2] + 0.1 * t * k, b[3] + 0.12 * t]);
  const free = marks.filter((m) => h(m) < 7 * t && !read.some((o) => inside(o, (m[0] + m[2]) / 2, (m[1] + m[3]) / 2)));
  if (free.length > LOOSE_INK) return [];
  const own = parts.filter((p) => p.alone);
  /** Letters that were read stand for themselves already; a tall bracket sticks out. */
  const known = (m: Box): boolean => own.some(({ box: b }) => inside([b[0], b[1] + 0.1 * h(b), b[2], b[3] - 0.1 * h(b)], (m[0] + m[2]) / 2, (m[1] + m[3]) / 2) && m[1] > b[1] - 0.2 * t && m[3] < b[3] + 0.2 * t);
  const items: { box: Box; part?: Part }[] = [...own.map((part) => ({ box: part.box, part })), ...free.filter((m) => Math.max(w(m), h(m)) > 0.12 * t && !known(m)).map((box) => ({ box }))];

  const group = items.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const [a, b] = [items[i]!, items[j]!];
      const beside = -over(a.box[0], a.box[2], b.box[0], b.box[2]) / k;
      const below = -over(a.box[1], a.box[3], b.box[1], b.box[3]);
      if (beside > 1.5 * t || below > 0.5 * t || (beside > 0.5 * t && below > 0.1 * t)) continue;
      // Two equations below each other stay two.
      if (a.part?.whole && b.part?.whole && below > 0) continue;
      group[root(i)] = root(j);
    }
  }
  const all = new Map<number, typeof items>();
  items.forEach((it, i) => all.set(root(i), [...(all.get(root(i)) ?? []), it]));

  return [...all.values()].flatMap((list) => {
    let box = list.map((i) => i.box).reduce(join);
    if (h(box) > 9 * t) return [];
    // A table, or lines of writing: words all over.
    const covered = words.filter((b) => inside(box, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2)).reduce((n, b) => n + w(b) * h(b), 0);
    if (covered > 0.2 * w(box) * h(box)) return [];
    const texts = list.flatMap((i) => (i.part ? [i.part] : [])).sort((a, b) => a.box[0] - b.box[0]);
    const text = texts.map((p) => p.text).join(" ");
    /** The bar of a fraction: something above, something below, and both about as wide as it at most. */
    const bar = list.some(({ box: m, part }) => {
      if (part || w(m) < 0.5 * t || w(m) < 3.5 * h(m)) return false;
      const near = list.filter((o) => o.box !== m && over(o.box[0], o.box[2], m[0], m[2]) > 0.6 * (o.box[2] - o.box[0]) && h(o.box) > 0.3 * t);
      return near.some((o) => m[1] - o.box[3] < 0.7 * t && o.box[3] < m[3] + 0.1 * t) && near.some((o) => o.box[1] - m[3] < 0.7 * t && o.box[1] > m[1] - 0.1 * t);
    });
    /** Numbers in rows between two tall brackets. */
    const tallest = list.filter(({ box: m, part }) => !part && h(m) > 1.7 * t && h(m) > 0.75 * h(box) && w(m) < 0.8 * t).map((i) => i.box);
    const between = texts.filter((p) => tallest.some((m) => m[0] < p.box[2] - 0.2 * t * k) && tallest.some((m) => m[2] > p.box[0] + 0.2 * t * k));
    const matrix = tallest.length > 1 && Math.max(...tallest.map((m) => m[0])) - Math.min(...tallest.map((m) => m[2])) > 0.8 * t * k && between.length > 2;
    // Amounts between the lines of a table are no fractions: nothing but numbers, and more than two of them.
    const sums = texts.length > 2 && !/[\p{L}=+−√-]/u.test(text);
    const fine = matrix || texts.some((p) => p.whole) || isFormula(text.replace(/×(?=\s?[=<>≤≥→])/gu, "x")) || (bar && !sums && /[\p{L}\d]/u.test(text));
    if (!fine) return [];
    // "if x > 0" in one of the cases, dots and commas.
    for (const o of [...words.filter((b) => w(b) < 8 * t && h(box) > 1.8 * t), ...free]) {
      const [beside, below] = [-over(box[0], box[2], o[0], o[2]) / k, -over(box[1], box[3], o[1], o[3])];
      if (beside < 0.6 * t && below < -0.7 * h(o)) box = join(box, o);
    }
    return [box];
  });
}

/** A pixel and a half of the picture that the pieces of ink were found in. */
const EDGE = 1.5 / 1800;

/** Some paper around a formula, but not so much that the feet of the line above come into the picture. */
function withPaper(b: Box, x: number, y: number, marks: readonly Box[]): Box {
  const all: Box = [Math.max(0, b[0] - x), Math.max(0, b[1] - y), Math.min(1, b[2] + x), Math.min(1, b[3] + y)];
  const out: Box = [...all];
  for (const m of marks) {
    if (m[2] <= all[0] || m[0] >= all[2] || m[3] <= all[1] || m[1] >= all[3]) continue;
    // What fits in as a whole may well be an index that wasn't counted; what is cut through belongs elsewhere.
    if (m[0] >= all[0] && m[1] >= all[1] && m[2] <= all[2] && m[3] <= all[3]) continue;
    const away = [b[0] - m[2], b[1] - m[3], m[0] - b[2], m[1] - b[3]];
    const side = away.indexOf(Math.max(...away));
    // Not beside it at all: a piece of the formula.
    if (away[side]! < 0) continue;
    if (side === 0) out[0] = Math.max(out[0], Math.min(b[0], m[2] + EDGE));
    else if (side === 1) out[1] = Math.max(out[1], Math.min(b[1], m[3] + EDGE));
    else if (side === 2) out[2] = Math.min(out[2], Math.max(b[2], m[0] - EDGE));
    else out[3] = Math.min(out[3], Math.max(b[3], m[1] - EDGE));
  }
  return out;
}

/**
 * Where the formulas of a page are, from top to bottom, as fractions of the page as it lies.
 * `marks`: its pieces of ink (`formula.ink`), so that nothing is cut off that the reader missed.
 */
export function findFormulas(page: DocPage | null | undefined, marks: readonly Box[] = []): Box[] {
  if (!page || page.vertical) return [];
  const aside = page.rotation % 180 !== 0;
  const k = aside ? page.width / page.height : page.height / page.width;
  const { parts, words } = partsOf(page);
  const list = joined(parts, k);
  const heights = parts.map((p) => p.tall).concat(page.lines.filter((l) => !l.vertical).map((l) => (l.bounds[3] - l.bounds[1]) / (aside ? page.width : page.height))).sort((a, b) => a - b);
  const usual = heights[heights.length >> 1] ?? 0;
  const apart = marks.length > 0 && usual > 0 ? blocks(parts, words, marks, usual, k) : [];
  const taken = (p: Part): boolean => apart.some((b) => inside(b, (p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2));
  const found = [
    ...list.filter((p) => p.whole && !taken(p)).map((p) => ({ tall: p.tall, box: grown(p, marks, [...words, ...list.filter((o) => o !== p).map((o) => o.box)], k) })),
    ...apart.map((box) => ({ tall: usual, box })),
  ];
  return found
    .map(({ tall, box: b }) => {
      const m = 0.14 * tall;
      return { tall, box: withPaper(b, 1.6 * m * k, m, marks) };
    })
    .sort((a, b) => (over(a.box[1], a.box[3], b.box[1], b.box[3]) > 0.5 * Math.min(a.box[3] - a.box[1], b.box[3] - b.box[1]) ? a.box[0] - b.box[0] : a.box[1] - b.box[1]))
    .slice(0, MOST)
    .map((p) => p.box);
}

/**
 * A frame drawn by hand, tightened (or widened a little) to the ink it was meant for. A stroke straight
 * through a formula means what it runs through. Without ink the frame stays.
 */
export function snapTo(frame: Box, marks: readonly Box[], k: number): Box {
  const [w, h] = [frame[2] - frame[0], frame[3] - frame[1]];
  const middle = (frame[1] + frame[3]) / 2;
  const across = (m: Box) => over(frame[0], frame[2], m[0], m[2]) > 0.55 * (m[2] - m[0]);
  const run = marks.filter((m) => m[1] < middle && m[3] > middle && across(m) && m[2] - m[0] < 0.7 * w);
  const line = run.length > 0 ? run.reduce(join) : null;
  // Exponents and indices are above and below the stroke.
  const struck = line && h < 0.5 * (line[3] - line[1]) ? marks.filter((m) => across(m) && m[3] - m[1] < 1.5 * (line[3] - line[1]) && over(line[1], line[3], m[1], m[3]) > 0.3 * (m[3] - m[1])) : null;
  const take = struck ?? marks.filter((m) => {
    const area = Math.max(1e-9, (m[2] - m[0]) * (m[3] - m[1]));
    const share = (Math.max(0, over(frame[0], frame[2], m[0], m[2])) * Math.max(0, over(frame[1], frame[3], m[1], m[3]))) / area;
    // A frame of a table or a long rule is not what was meant.
    return share > 0.55 || (share > 0.3 && m[2] - m[0] < 0.5 * w && m[3] - m[1] < 0.7 * h);
  });
  if (take.length === 0) return frame;
  const b = take.reduce(join);
  const pad = Math.min(0.006, Math.max(0.0025, 0.08 * (b[3] - b[1])));
  return withPaper(b, pad * k * 1.4, pad, marks);
}
