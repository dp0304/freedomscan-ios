/**
 * Handwriting off stored pages (去除手寫): what is written on the page, sorted by kind, and the page
 * without the kinds the user wants gone. Scans in exam mode go through `capture.*` instead.
 */
import { classifyInk, cleanExamPaper, INK_CLASS, type HandwritingSegmentation, type Rgb, type RgbaImage } from "@freedomscan/imaging";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import { goneMask, INK_KINDS, keptMask, sortInk, STAYS, type InkChoice, type InkKind, type InkMap } from "../../../src/lib/pictures/ink-kinds.ts";
import { blackAnswersLeft, withStrokes } from "../../../src/lib/pipeline/chain.ts";
import { COLORLESS_SHARE, colorShare, type NormStroke } from "../../../src/lib/pipeline/plan.ts";
import { saveWithThumb } from "../pictures.ts";
import { canvasOf, checkpoint, loadPixels, saveJpeg, type OutImage, type Task, type TaskContext } from "../runtime.ts";
import { findWriting } from "../writing.ts";

export interface CleanCall {
  uri: string;
  /** `black: null`: black pen goes when the network tells it from print, else it stays. */
  remove: Omit<InkChoice, "black"> & { black: boolean | null };
  /** Touch-ups by hand, in shares of the page. */
  strokes?: NormStroke[];
  /** Long side of a preview; left out: full size, with a thumbnail. */
  maxSide?: number;
}
export interface CleanedPage extends OutImage {
  thumbUri?: string;
  /** The page with the same white paper and everything on it, for comparing. */
  before: string;
  found: Record<InkKind, boolean>;
  /** Scanned in black and white: ink cannot be told apart by colour. */
  colorless: boolean;
  /** The network told writing from print: black pen is no guess. */
  network: boolean;
  /** What was taken off. */
  removed: InkChoice;
}

interface Sorted {
  key: string;
  base: RgbaImage;
  /** Everything taken off. */
  bare: RgbaImage;
  paper: Rgb;
  classes: Uint8Array;
  map: InkMap;
  colorless: boolean;
  network: boolean;
  before: string;
}
/** What the network said about the last picture: its preview and its full size lose the same strokes. */
let opinion: { uri: string; found: HandwritingSegmentation | null } | null = null;
/** The last page looked at: switching a kind on and off or a stroke of the brush does not start over. */
let last: Sorted | null = null;

/**
 * Long side at which pencil and print are told apart without the network. On larger pictures thin
 * print turns pale enough to pass for pencil, so there the smaller picture decides; it is also what
 * the preview shows.
 */
export const DECIDES = 1600;

async function sorted(p: CleanCall, ctx: TaskContext): Promise<Sorted> {
  const same = `${p.uri}|${p.maxSide ?? 0}|`;
  const key = `${same}${p.remove.black ?? false}`;
  if (last?.key === key || (last?.network && last.key.startsWith(same))) return last;
  if (opinion?.uri !== p.uri) {
    const { image } = await loadPixels(p.uri, DECIDES);
    opinion = { uri: p.uri, found: await findWriting(image) };
    await checkpoint(ctx);
  }
  if (opinion.found) return byNetwork(p, key, opinion.found, ctx);
  const small = p.maxSide ? null : await sorted({ ...p, maxSide: DECIDES }, ctx);
  last = null;
  const { image } = await loadPixels(p.uri, p.maxSide ?? 4096);
  await checkpoint(ctx);
  const colorless = colorShare(image.data as Uint8ClampedArray, image.width, image.height) < COLORLESS_SHARE;
  const all = cleanExamPaper(image, { keepRed: false, blackInk: p.remove.black ? "remove" : "keep", base: true });
  await checkpoint(ctx);
  const base = all.base ?? image;
  const { classes } = classifyInk(image);
  const map = sortInk(classes, base.data as Uint8ClampedArray, image.width, image.height);
  await checkpoint(ctx);
  map.found.black = p.remove.black || blackAnswersLeft(image, false);
  await checkpoint(ctx);
  const before = (await saveJpeg(base, "before", 0.86)).uri;
  const s: Sorted = { key, base, bare: all.image, paper: all.paperColor, classes, map, colorless, network: false, before };
  if (small && small.base.width < base.width) {
    follow(s, small);
    s.map.found = small.map.found;
  }
  // Full-size pages come one after the other: keeping one would only cost memory.
  if (p.maxSide) last = s;
  return s;
}

/** All writing off, whatever its ink; the kinds that somebody keeps are put back later. */
async function byNetwork(p: CleanCall, key: string, segmentation: HandwritingSegmentation, ctx: TaskContext): Promise<Sorted> {
  last = null;
  const { image } = await loadPixels(p.uri, p.maxSide ?? 4096);
  await checkpoint(ctx);
  const all = cleanExamPaper(image, { segmentation, base: true });
  await checkpoint(ctx);
  const base = all.base ?? image;
  const map = sortInk(all.classes, base.data as Uint8ClampedArray, image.width, image.height, true);
  await checkpoint(ctx);
  const before = (await saveJpeg(base, "before", 0.86)).uri;
  const s: Sorted = { key, base, bare: all.image, paper: all.paperColor, classes: all.classes, map, colorless: false, network: true, before };
  if (p.maxSide) last = s;
  return s;
}

/** Pencil or print: the full-size page takes over what the smaller picture decided. Coloured ink is left as it is. */
export function follow(full: Pick<Sorted, "base" | "bare" | "classes" | "map">, small: Pick<Sorted, "bare" | "classes" | "map">): void {
  const { width: w, height: h } = full.base;
  const { width: sw, height: sh } = small.bare;
  const pencil = INK_KINDS.indexOf("pencil") + 1;
  // Where print and where pencil is, one pixel wider: edges fall between the pixels of the smaller picture.
  const near = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const q = y * sw + x;
      const k = small.map.kind[q] as number;
      const mark = k === pencil ? 2 : k === STAYS || (k === 0 && (small.bare.data[q * 4 + 1] as number) < 190) ? 1 : 0;
      if (mark) for (let v = Math.max(0, y - 1); v <= Math.min(sh - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(sw - 1, x + 1); u++) near[v * sw + u] = (near[v * sw + u] as number) | mark;
    }
  for (let y = 0; y < h; y++) {
    const row = Math.min(sh - 1, Math.floor((y * sh) / h)) * sw;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = full.classes[i] as number;
      if ((full.base.data[i * 4 + 1] as number) > 247) continue;
      const q = row + Math.min(sw - 1, Math.floor((x * sw) / w));
      // Noise can make a printed sign look blue at full size; where the smaller picture sees plain print, it is print.
      const plain = small.classes[q] === INK_CLASS.dark && small.map.kind[q] === 0 && (small.bare.data[q * 4 + 1] as number) < 190;
      if (c !== 0 && c !== INK_CLASS.dark && c !== INK_CLASS.pencil && !(c === INK_CLASS.pen && plain)) continue;
      const mark = plain ? 1 : near[q];
      if (mark === 1) {
        full.map.kind[i] = 0;
        for (let k = 0; k < 3; k++) full.bare.data[i * 4 + k] = full.base.data[i * 4 + k] as number;
      } else if (mark === 2) {
        full.map.kind[i] = pencil;
        for (let k = 0; k < 3; k++) full.bare.data[i * 4 + k] = 255;
      }
    }
  }
}

/** The bare page with the kept ink put back. */
export function withKept(s: Pick<Sorted, "base" | "bare" | "classes" | "map" | "network">, remove: InkChoice): RgbaImage {
  const { width: w, height: h } = s.bare;
  const keep = keptMask(s.map, remove, w, h);
  const gone = goneMask(s.map, s.classes, remove, w, h);
  const out = new Uint8ClampedArray(s.bare.data);
  // Faint strokes that the cleaning left behind. The page is white by now, whatever its paper was; only the network's
  // pages may have a tinted box under the writing. There the stroke has its colour already, and its soft edge takes it.
  for (let i = 0; i < gone.length; i++) {
    if (!gone[i] || keep[i]) continue;
    if (!s.network) out.fill(255, i * 4, i * 4 + 3);
    else if (!s.map.kind[i]) {
      let from = -1;
      for (const q of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1, i - 2, i + 2, i - 2 * w, i + 2 * w])
        if (gone[q] && s.map.kind[q] && (from < 0 || (s.bare.data[q * 4 + 1] as number) > (s.bare.data[from * 4 + 1] as number))) from = q;
      if (from >= 0) for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.max(out[i * 4 + c] as number, s.bare.data[from * 4 + c] as number);
    }
  }
  for (let i = 0; i < keep.length; i++) if (keep[i]) for (let c = 0; c < 3; c++) out[i * 4 + c] = s.base.data[i * 4 + c] as number;
  return { width: w, height: h, data: out };
}

async function page(p: CleanCall, ctx: TaskContext): Promise<CleanedPage> {
  const s = await sorted(p, ctx);
  const removed: InkChoice = { ...p.remove, black: p.remove.black ?? s.network };
  let image = withKept(s, removed);
  if (p.strokes?.length) image = withStrokes({ main: s.base, blank: image, brush: { base: s.base, cleaned: image, paperColor: s.paper } }, p.strokes).blank ?? image;
  await checkpoint(ctx);
  const saved: OutImage | EnginePicture = p.maxSide ? await saveJpeg(image, "clean", 0.86) : await saveWithThumb(canvasOf(image), "clean", 0.9);
  return { ...saved, before: s.before, found: s.map.found, colorless: s.colorless, network: s.network, removed };
}

export const cleanTasks = {
  "clean.page": page,
  "clean.forget": () => {
    last = null;
    opinion = null;
    return null;
  },
} satisfies Record<string, Task<never, unknown>>;
