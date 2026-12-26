/**
 * The look of printed words, found by holding letters of the phone's typefaces against the paper: which
 * family, how heavy, how large, how far apart. A measured stroke width alone is misled by scans that
 * were made black and white, where thin strokes are gone and thick ones have grown.
 */
import type { RgbaImage, TextStyle } from "@freedomscan/imaging";
import type { FontKey } from "@freedomscan/studio";
import { detectLang, fontStack } from "@freedomscan/studio/paint";
import { at, inkOf, isWide, type Frame } from "@freedomscan/studio/words";
import { ctx2d, makeCanvas, type Ctx2d } from "../runtime.ts";

export interface Letter {
  text: string;
  u0: number;
  u1: number;
}
export const isBlank = (s: string): boolean => /^\s*$/.test(s);

export interface FaceLook {
  family: FontKey;
  size: number;
  weight: number;
  italic: boolean;
  color: readonly [number, number, number];
  /** Decides between Traditional, Simplified and Japanese shapes. */
  sample: string;
  /** Strokes that are thicker than the face's: an outline of this width, in pixels. Below 0 they are thinner. */
  fat: number;
  /** Width against the face's own. */
  wide: number;
  /** Extra space between letters, and between Chinese and Latin ones, in pixels. */
  gap: number;
  mix: number;
}

export class Face {
  readonly font: string;
  readonly g: Ctx2d;
  readonly look: FaceLook;
  constructor(g: Ctx2d, look: FaceLook) {
    this.g = g;
    this.look = look;
    this.font = `${look.italic ? "italic " : ""}${look.weight} ${look.size.toFixed(2)}px ${fontStack(look.family, "latin", detectLang(look.sample))}`;
  }
  with(p: Partial<FaceLook>): Face {
    return new Face(this.g, { ...this.look, ...p });
  }
  /** Pieces that are drawn at one go, with the pen's place before each. */
  private runs(text: string): { text: string; pen: number; go: number }[] {
    const { gap, mix, wide } = this.look;
    this.g.font = this.font;
    const single = Math.abs(gap) >= 0.05;
    const out: { text: string; pen: number; go: number }[] = [];
    let pen = 0;
    let before = "";
    for (const ch of Array.from(text)) {
      const last = out[out.length - 1];
      const other = before !== "" && !isBlank(ch) && !isBlank(before) && isWide(ch) !== isWide(before) && /[\p{L}\p{N}]/u.test(ch) && /[\p{L}\p{N}]/u.test(before);
      if (last && !single && !other) last.text += ch;
      else {
        if (last) {
          last.go = this.g.measureText(last.text).width * wide;
          pen = last.pen + last.go + gap + (other ? mix : 0);
        }
        out.push({ text: ch, pen, go: 0 });
      }
      before = ch;
    }
    const last = out[out.length - 1];
    if (last) last.go = this.g.measureText(last.text).width * wide;
    return out;
  }
  /** First and last ink from the pen, and how far the pen goes. */
  measure(text: string): { left: number; right: number; go: number } {
    const runs = this.runs(text);
    const a = runs[0], b = runs[runs.length - 1];
    if (!a || !b) return { left: 0, right: 0, go: 0 };
    const { wide } = this.look;
    return { left: -this.g.measureText(a.text).actualBoundingBoxLeft * wide, right: b.pen + this.g.measureText(b.text).actualBoundingBoxRight * wide, go: b.pen + b.go };
  }
  /** The pen's place before each letter, and after the last one. */
  pens(text: string): number[] {
    const out: number[] = [];
    let end = 0;
    for (const r of this.runs(text)) {
      const letters = Array.from(r.text);
      letters.forEach((_, i) => out.push(r.pen + this.g.measureText(letters.slice(0, i).join("")).width * this.look.wide));
      end = r.pen + r.go;
    }
    return [...out, end];
  }
  draw(g: Ctx2d, f: Frame, pen: number, text: string): void {
    const { wide, fat, color } = this.look;
    const runs = this.runs(text);
    g.save();
    g.font = this.font;
    g.fillStyle = g.strokeStyle = `rgb(${color.join(",")})`;
    g.textBaseline = "alphabetic";
    g.lineWidth = Math.abs(fat);
    g.lineJoin = "round";
    g.setTransform(f.cos, f.sin, -f.sin, f.cos, f.x, f.y);
    g.translate(pen, 0);
    g.scale(wide, 1);
    for (const r of runs) {
      g.fillText(r.text, r.pen / wide, 0);
      if (fat > 0) g.strokeText(r.text, r.pen / wide, 0);
    }
    if (fat < 0) {
      // The outline is taken away again: few typefaces of a phone come in a light weight.
      g.globalCompositeOperation = "destination-out";
      for (const r of runs) g.strokeText(r.text, r.pen / wide, 0);
    }
    g.restore();
  }
}

// Holding letters against the paper ---------------------------------------------------------------

/** Letters are compared at this many pixels per em. */
const EM = 28;
const CELL = 2 * EM;
const TOP = Math.round(1.12 * EM);
const HIGH = Math.round(1.5 * EM);

interface Sample {
  index: number;
  text: string;
  /** Ink of the paper around the letter, and where its cell begins along the line. */
  ink: Float32Array;
  u: number;
}

/** The ink around a letter, brought to the common size. */
function sampleOf(px: RgbaImage, f: Frame, em: number, l: Letter, index: number, ink: ReturnType<typeof inkOf>): Sample {
  const k = em / EM;
  const u = (l.u0 + l.u1) / 2 - (CELL / 2) * k;
  const out = new Float32Array(CELL * HIGH);
  const sub = k > 1.4 ? 2 : 1;
  for (let j = 0; j < HIGH; j++) {
    for (let i = 0; i < CELL; i++) {
      let sum = 0;
      for (let b = 0; b < sub; b++) {
        for (let a = 0; a < sub; a++) {
          const p = at(f, u + (i + (a + 0.5) / sub) * k, (j - TOP + (b + 0.5) / sub) * k);
          const x = Math.floor(p.x), y = Math.floor(p.y);
          if (x >= 0 && y >= 0 && x < px.width && y < px.height) sum += ink(px.data, (y * px.width + x) * 4);
        }
      }
      out[j * CELL + i] = Math.min(1, sum / (sub * sub));
    }
  }
  return { index, text: l.text, ink: out, u };
}

interface Shape {
  ink: Float32Array;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Sum of the ink, and of its squares. */
  sum: number;
  own: number;
}

/** The sample letters in a face, one per cell, at the common size. */
function shapesOf(samples: readonly Sample[], face: Face, em: number): Shape[] {
  const c = makeCanvas(CELL * samples.length, HIGH);
  const g = ctx2d(c);
  const k = EM / em;
  const small = new Face(g, { ...face.look, size: face.look.size * k, fat: face.look.fat * k, gap: 0, mix: 0, color: [0, 0, 0] });
  samples.forEach((s, i) => {
    const m = small.measure(s.text);
    small.draw(g, { x: i * CELL + CELL / 2 - (m.left + m.right) / 2, y: TOP, cos: 1, sin: 0 }, 0, s.text);
  });
  const { data } = g.getImageData(0, 0, c.width, c.height);
  return samples.map((_, i) => {
    const ink = new Float32Array(CELL * HIGH);
    let x0 = CELL, x1 = -1, y0 = HIGH, y1 = -1, own = 0, sum = 0;
    for (let y = 0; y < HIGH; y++) {
      for (let x = 0; x < CELL; x++) {
        const v = data[(y * c.width + i * CELL + x) * 4 + 3]! / 255;
        if (v < 0.1) continue;
        ink[y * CELL + x] = v;
        sum += v;
        own += v * v;
        x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
      }
    }
    return { ink, x0: Math.max(0, x0 - 1), x1: Math.min(CELL - 1, x1 + 1), y0: Math.max(0, y0 - 1), y1: Math.min(HIGH - 1, y1 + 1), sum, own };
  });
}

interface Fit {
  score: number;
  dx: number;
  dy: number;
  /** Ink of the drawn letter against what the paper has in the same place. */
  mass: number;
}

/** Best place of a drawn letter on the paper: 1 = the same picture. */
function fit(s: Sample, t: Shape, around: { dx: number; dy: number; rx: number; ry: number }): Fit {
  let best: Fit = { score: 0, dx: 0, dy: 0, mass: 1 };
  if (t.own === 0) return best;
  for (let dy = around.dy - around.ry; dy <= around.dy + around.ry; dy++) {
    for (let dx = around.dx - around.rx; dx <= around.dx + around.rx; dx++) {
      let both = 0, page = 0, sum = 0;
      for (let y = Math.max(0, t.y0, -dy); y <= t.y1 && y + dy < HIGH; y++) {
        const row = y * CELL, to = (y + dy) * CELL;
        for (let x = Math.max(t.x0, -dx); x <= t.x1 && x + dx < CELL; x++) {
          const v = s.ink[to + x + dx]!;
          if (v === 0) continue;
          sum += v;
          page += v * v;
          both += v * t.ink[row + x]!;
        }
      }
      const score = page > 0 ? both / Math.sqrt(page * t.own) : 0;
      if (score > best.score) best = { score, dx, dy, mass: t.sum / Math.max(1, sum) };
    }
  }
  return best;
}

const middleOf = (list: readonly number[]): number => {
  const s = [...list].sort((a, b) => a - b);
  return s.length === 0 ? 0 : (s[s.length >> 1]! + s[(s.length - 1) >> 1]!) / 2;
};

export interface Match {
  face: Face;
  /** How far the letters stand below the baseline that was assumed. */
  drop: number;
  /** Likeness of the letters, 0 to 1. */
  score: number;
  /** Where the pen stood for the letters that were looked at (by index), and how far it went. */
  pens: ReadonlyMap<number, { pen: number; go: number }>;
}

/** Anywhere around the place where a letter was read. */
const LOOSE = { dx: 0, dy: 0, rx: Math.round(0.34 * EM), ry: 3 };

const lookOf = (style: TextStyle, sample: string): FaceLook => ({ family: style.family === "handwriting" ? "hand" : style.family, size: style.size, weight: style.weight, italic: style.italic, color: style.color, sample, fat: 0, wide: 1, gap: 0, mix: 0 });

/** A few figures fit any typeface. The Chinese beside them tells: Songti and Kaiti go with Times, Heiti with plain ones. */
export function companyOf(px: RgbaImage, f: Frame, style: TextStyle, letters: readonly Letter[], near: readonly number[], sample: string, g: Ctx2d): "serif" | "sans" | null {
  const ink = inkOf(style);
  const samples = near.map((i) => sampleOf(px, f, style.size, letters[i]!, i, ink)).filter((s) => s.ink.some((v) => v > 0.3));
  if (samples.length < 2) return null;
  const score = (family: FontKey): number => {
    const shapes = shapesOf(samples, new Face(g, { ...lookOf(style, sample), family, weight: 400 }), style.size);
    return samples.reduce((n, s, i) => n + fit(s, shapes[i]!, LOOSE).score, 0) / samples.length;
  };
  const serif = score("serif"), sans = score("sans");
  return Math.max(serif, sans) < 0.7 || serif > sans + 0.01 ? "serif" : sans > serif + 0.01 ? "sans" : null;
}

/**
 * The typeface that comes closest to the print. `letters` are positions along the line, `near` the
 * indexes of those worth looking at (the ones around the place that changes); `run` are Latin words and
 * how wide they stand on the paper, `beside` the family of the Chinese next to them, `known` the look
 * that was found for other words of the line.
 */
export function closest(px: RgbaImage, f: Frame, style: TextStyle, letters: readonly Letter[], near: readonly number[], sample: string, g: Ctx2d, o: { run?: { text: string; width: number } | null; beside?: "serif" | "sans" | null; known?: FaceLook } = {}): Match {
  const { known, run, beside } = o;
  const em = style.size;
  const base = lookOf(style, sample);
  const ink = inkOf(style);
  const samples = near.map((i) => sampleOf(px, f, em, letters[i]!, i, ink)).filter((s) => s.ink.some((v) => v > 0.3));
  if (samples.length === 0) return { face: new Face(g, base), drop: 0, score: 0, pens: new Map() };

  let best = { look: base, fits: [] as Fit[], score: -1 };
  const attempt = (look: FaceLook, bonus: number, last?: Fit[]) => {
    const shapes = shapesOf(samples, new Face(g, look), em);
    const fits = samples.map((s, i) => fit(s, shapes[i]!, last ? { dx: last[i]!.dx, dy: last[i]!.dy, rx: 2, ry: 1 } : LOOSE));
    // Fat letters cover more of what they are held against: how much ink there is tells the weight.
    const off = last ? 0.3 * Math.abs(Math.log(Math.max(0.2, middleOf(fits.map((x) => x.mass))))) : 0;
    const score = fits.reduce((n, x) => n + x.score, 0) / fits.length + bonus - off;
    if (score > best.score) best = { look, fits, score };
    return score;
  };
  // Figures are equally wide in most typefaces: only letters tell a typewriter's.
  const typed = style.family === "mono" && samples.some((s) => /[A-Za-z]/.test(s.text));
  const strokes = style.family === "mono" && !typed ? "sans" : style.family;
  const families: FontKey[] = known ? [known.family] : typed && !beside ? ["mono", "sans"] : ["sans", "serif"];
  for (const family of families) {
    if (known) {
      attempt({ ...base, family, size: known.size, weight: known.weight, fat: known.fat, wide: known.wide }, 0);
      break;
    }
    // Between two that fit equally well, the text beside it or the thick and thin of the strokes decides. For Latin
    // letters the latter is the better witness: Times and its like stand narrower than the phone's own serif.
    const own = beside ? (family === beside ? 0.03 : 0) : family === strokes ? (samples.some((s) => isWide(s.text)) ? 0.006 : 0.03) : 0;
    let top = { k: 1, score: -1 };
    // The measured size may be off where a stamp or a line gets in the way: on to where it fits best.
    const at = (k: number) => {
      const score = attempt({ ...base, family, size: em * k, weight: 400 }, own + (k === 1 ? 0.004 : 0));
      if (score > top.score) top = { k, score };
      return score;
    };
    let mid = at(1), low = at(0.93), high = at(1.07);
    for (let k = 0.87; low > mid && k > 0.7; k *= 0.935) [mid, low] = [low, at(k)];
    for (let k = 1.145; high > mid && k < 1.4; k *= 1.07) [mid, high] = [high, at(k)];
    const look = { ...base, family, size: em * top.k };
    attempt({ ...look, weight: 700 }, own);
    // Print that runs narrower or wider than the phone's typeface: its letters do, or only the space between them.
    const m = run ? new Face(g, { ...look, weight: 400 }).measure(run.text) : null;
    const wide = m && m.right > m.left ? Math.min(1.15, Math.max(0.85, run!.width / (m.right - m.left))) : 1;
    if (Math.abs(wide - 1) > 0.03) attempt({ ...look, weight: 400, wide }, own);
  }
  // Handwriting has no typeface to compare with; print that only looks like it has.
  if (!known && best.score < (style.family === "handwriting" ? 0.82 : 0.62)) return { face: new Face(g, { ...base, family: "hand" }), drop: 0, score: best.score, pens: new Map() };
  const { look, fits } = best;
  best = { look, fits, score: -1 };
  if (known) attempt(look, 0, fits);
  else for (const weight of [300, 400, 500, 600, 700, 800]) for (const fat of weight > 400 ? [0, 0.02, 0.04] : [-0.02, -0.01, 0, 0.02, 0.04]) attempt({ ...look, weight, fat: fat * em }, 0.004 - 0.1 * Math.abs(fat) - Math.abs(weight - 400) / 200_000 - (weight >= 600 ? 0.018 : 0), fits);
  const drawn = best;
  if (!known) for (const k of [0.965, 1.035]) attempt({ ...drawn.look, size: drawn.look.size * k }, 0, drawn.fits);

  // Where the letters really stand tells how they are spaced.
  const k = em / EM;
  const face = new Face(g, best.look);
  const spot = new Map(samples.map((s, i) => {
    const m = face.measure(s.text);
    return [s.index, { ok: best.fits[i]!.score > 0.6, text: s.text, pen: s.u + (CELL / 2 + best.fits[i]!.dx) * k - (m.left + m.right) / 2, go: m.go }] as const;
  }));
  const same: number[] = [], other: number[] = [];
  for (const [i, a] of spot) {
    const b = spot.get(i + 1);
    if (!b || !a.ok || !b.ok) continue;
    (isWide(a.text) === isWide(b.text) ? same : other).push(b.pen - a.pen - a.go);
  }
  const wide = samples.some((s) => isWide(s.text));
  const gap = wide && same.length > 0 ? Math.min(0.5 * em, Math.max(-0.06 * em, middleOf(same))) : 0;
  const mix = other.length > 0 ? Math.min(0.45 * em, Math.max(0, middleOf(other) - gap)) : 0;
  return { face: face.with({ gap: Math.abs(gap) < 0.015 * em ? 0 : gap, mix: mix < 0.03 * em ? 0 : mix }), drop: middleOf(best.fits.map((x) => x.dy)) * k, score: best.score, pens: new Map([...spot].filter(([, s]) => s.ok)) };
}
