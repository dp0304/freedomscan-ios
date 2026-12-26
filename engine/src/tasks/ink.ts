/** Signatures and stamps as see-through pictures: drawn with a finger, taken off paper, or made from words. */
import { applyFilter, removeSignatureBackground, trimTransparent, warpPerspective, type Quad, type RgbaImage } from "@freedomscan/imaging";
import { fontStack, paintLayers, strokeBounds, type InkStroke } from "@freedomscan/studio";
import type { Rotation } from "../../../src/lib/pipeline/plan.ts";
import { ctx2d, decodeBitmap, encodeCanvas, EngineFailure, loadPixels, makeCanvas, savePng, writeOut, type Ctx2d, type OutImage, type Task } from "../runtime.ts";

/** Longest side of the pictures kept: a signature is at most a third of a page wide. */
const SIDE = 1100;

/** What was drawn, cut to its size. `turn`: the phone was held sideways. */
async function picture(p: { strokes: InkStroke[]; turn?: Rotation }): Promise<OutImage> {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of p.strokes) {
    const b = s.tool === "eraser" ? null : strokeBounds(s);
    if (!b) continue;
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  if (!(x1 > x0) || !(y1 > y0)) throw new EngineFailure("empty", "nothing was drawn");
  const pad = 4;
  const w = x1 - x0 + 2 * pad;
  const h = y1 - y0 + 2 * pad;
  const k = SIDE / Math.max(w, h);
  const aside = (p.turn ?? 0) % 180 !== 0;
  const c = makeCanvas(Math.ceil((aside ? h : w) * k), Math.ceil((aside ? w : h) * k));
  const g = ctx2d(c);
  g.translate(c.width / 2, c.height / 2);
  g.rotate(((p.turn ?? 0) * Math.PI) / 180);
  g.translate(-(x0 - pad + w / 2) * k, -(y0 - pad + h / 2) * k);
  paintLayers(g, [{ id: "ink", kind: "ink", strokes: p.strokes }], { width: 1000 * k, height: (y1 + pad) * k });
  return savePng(c, "sign");
}

/** Hue in sixths of the circle, 0..6. */
function hueOf(r: number, g: number, b: number, max: number, chroma: number): number {
  const h = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
  return h < 0 ? h + 6 : h;
}

/**
 * A stamp without the paper, the print and the signature it lies on: only its own colour, as the
 * inverse of that ink having been laid over white. The page is cleaned first, so the paper is white.
 */
function stampInk(page: RgbaImage): RgbaImage | null {
  const img = applyFilter(page, "color");
  const { width, height } = img;
  const s = img.data;
  const BINS = 36;
  const hues = new Float64Array(BINS);
  for (let i = 0; i < s.length; i += 4) {
    const r = s[i]!, g = s[i + 1]!, b = s[i + 2]!;
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (chroma > 40) hues[Math.min(BINS - 1, Math.floor((hueOf(r, g, b, max, chroma) / 6) * BINS))]! += chroma;
  }
  // The colour there is most of; a pen has less ink than a stamp.
  const near = (i: number) => hues[(i + BINS - 1) % BINS]! + hues[i]! + hues[(i + 1) % BINS]!;
  let main = 0;
  for (let i = 1; i < BINS; i++) if (near(i) > near(main)) main = i;
  const hue = ((main + 0.5) / BINS) * 6;
  const out = new Uint8ClampedArray(s.length);
  let n = 0;
  for (let i = 0; i < s.length; i += 4) {
    const r = s[i]!, g = s[i + 1]!, b = s[i + 2]!;
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (chroma <= 26) continue;
    const off = Math.abs(hueOf(r, g, b, max, chroma) - hue);
    const a = Math.min(1, (chroma - 26) / 84) * Math.min(1, Math.max(0, (1 - Math.min(off, 6 - off)) / 0.3));
    if (a === 0) continue;
    if (a > 0.5) n++;
    // How much ink it takes: the channel the ink swallows most says how covered the paper is.
    const cover = Math.max(a, 1 - Math.min(r, g, b) / 255);
    out[i] = 255 - (255 - r) / cover;
    out[i + 1] = 255 - (255 - g) / cover;
    out[i + 2] = 255 - (255 - b) / cover;
    out[i + 3] = 255 * a * cover;
  }
  if (n < Math.max(150, width * height * 0.002)) return null;
  return trimTransparent({ width, height, data: out }, 6);
}

/** A signature or stamp on a photo of paper. `quad`: the part of the photo it is in, 0..1. Null: there is none. */
async function extract(p: { uri: string; kind: "signature" | "stamp"; quad?: Quad }): Promise<OutImage | null> {
  const { image } = await loadPixels(p.uri, 2600);
  let part: RgbaImage = image;
  if (p.quad) {
    const q = p.quad.map((c) => ({ x: c.x * image.width, y: c.y * image.height })) as unknown as Quad;
    const wide = Math.max(Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y), Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y));
    const high = Math.max(Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y), Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y));
    const k = Math.min(1, SIDE / Math.max(wide, high));
    part = warpPerspective(image, q, { width: Math.max(16, Math.round(wide * k)), height: Math.max(16, Math.round(high * k)) });
  }
  const ink = p.kind === "stamp" ? stampInk(part) : removeSignatureBackground(part, { trim: true, padding: 6 });
  if (!ink || ink.width < 12 || ink.height < 8) return null;
  return savePng(ink, p.kind === "stamp" ? "stamp" : "sign");
}

/** A picture in strips from left to right: one stamp across the edges of all pages. */
async function slices(p: { uri: string; parts: number }): Promise<OutImage[]> {
  const bmp = await decodeBitmap(p.uri);
  const out: OutImage[] = [];
  try {
    for (let i = 0; i < p.parts; i++) {
      const x0 = Math.round((bmp.width * i) / p.parts);
      const x1 = Math.round((bmp.width * (i + 1)) / p.parts);
      const c = makeCanvas(Math.max(1, x1 - x0), bmp.height);
      ctx2d(c).drawImage(bmp, -x0, 0);
      out.push(await savePng(c, "slice"));
    }
    return out;
  } finally {
    bmp.close();
  }
}

export interface WordStamp {
  /** `box`: words in a frame; `date`: round, the date in the middle; `name`: square seal of a name. */
  look: "box" | "date" | "name";
  text: string;
  /** `date`: already formatted. */
  date?: string;
  color: string;
  /** `name`: light characters on colour instead of colour on paper. */
  solid?: boolean;
}

const isHan = (s: string) => /[\u2e80-\u9fff\uf900-\ufaff]/.test(s);

/** The font size at which `text` is `width` wide, at most `max`. */
function fitted(g: Ctx2d, text: string, font: (px: number) => string, width: number, max: number): number {
  g.font = font(100);
  return Math.min(max, (width / Math.max(1, g.measureText(text).width)) * 100);
}

async function words(p: WordStamp): Promise<OutImage> {
  const text = p.text.trim();
  if (!text) throw new EngineFailure("empty", "no text");
  const sans = (px: number) => `700 ${px}px ${fontStack("sans", isHan(text) ? "han" : "latin")}`;
  const serif = (px: number) => `700 ${px}px ${fontStack("serif", isHan(text) ? "han" : "latin")}`;
  if (p.look === "box") {
    const probe = ctx2d(makeCanvas(8, 8));
    probe.font = sans(200);
    const spacing = isHan(text) ? 24 : 10;
    const wide = probe.measureText(text).width + spacing * (Array.from(text).length - 1);
    const c = makeCanvas(wide + 170, 330);
    const g = ctx2d(c);
    g.strokeStyle = g.fillStyle = p.color;
    g.lineWidth = 15;
    g.beginPath();
    g.roundRect(12, 12, c.width - 24, c.height - 24, 34);
    g.stroke();
    g.lineWidth = 5;
    g.beginPath();
    g.roundRect(33, 33, c.width - 66, c.height - 66, 20);
    g.stroke();
    g.font = sans(200);
    g.textBaseline = "middle";
    let x = 85;
    for (const ch of Array.from(text)) {
      g.fillText(ch, x, c.height / 2 + 8);
      x += g.measureText(ch).width + spacing;
    }
    return savePng(c, "stamp");
  }
  const S = 800;
  const c = makeCanvas(S, S);
  const g = ctx2d(c);
  g.strokeStyle = g.fillStyle = p.color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  if (p.look === "date") {
    const r = S / 2 - 22;
    g.lineWidth = 20;
    g.beginPath();
    g.arc(S / 2, S / 2, r, 0, 2 * Math.PI);
    g.stroke();
    const half = 92;
    const reach = Math.sqrt(r * r - half * half);
    g.lineWidth = 12;
    for (const y of [S / 2 - half, S / 2 + half]) {
      g.beginPath();
      g.moveTo(S / 2 - reach, y);
      g.lineTo(S / 2 + reach, y);
      g.stroke();
    }
    const date = p.date ?? "";
    const dateFont = (px: number) => `700 ${px}px ${fontStack("sans", isHan(date) ? "han" : "latin")}`;
    g.font = dateFont(fitted(g, date, dateFont, 2 * reach - 70, 128));
    g.fillText(date, S / 2, S / 2 + 6);
    // Words above the date, and below it when there are two of them ("收訖 財務部").
    const [top = "", bottom = ""] = text.includes(" ") ? [text.slice(0, text.indexOf(" ")), text.slice(text.indexOf(" ") + 1)] : [text];
    for (const [s, y] of [[top, S / 2 - half - 118], [bottom, S / 2 + half + 118]] as const) {
      if (!s) continue;
      g.font = sans(fitted(g, s, sans, 400, 150));
      g.fillText(s, S / 2, y);
    }
    return savePng(c, "stamp");
  }
  // A name seal: one to four characters, columns from right to left; other names in rows.
  const inset = 26;
  g.lineWidth = 26;
  g.beginPath();
  g.roundRect(inset, inset, S - 2 * inset, S - 2 * inset, 44);
  if (p.solid) {
    g.fill();
    g.globalCompositeOperation = "destination-out";
  } else g.stroke();
  const inner = S - 2 * inset - 90;
  const chars = Array.from(text.replace(/\s+/g, ""));
  if (isHan(text) && chars.length <= 9) {
    const cols = chars.length <= 1 ? 1 : chars.length <= 4 ? 2 : 3;
    const rows = Math.ceil(chars.length / cols);
    const cellW = inner / cols;
    // Three characters: the family name stands alone on the right, tall as the other two.
    const three = chars.length === 3;
    const columns = three ? [[chars[0]!], [chars[1]!, chars[2]!]] : Array.from({ length: cols }, (_, k) => chars.slice(k * rows, (k + 1) * rows));
    columns.forEach((column, k) => {
      const x = S / 2 + inner / 2 - cellW * (k + 0.5);
      const cellH = inner / column.length;
      column.forEach((ch, i) => {
        g.save();
        g.translate(x, S / 2 - inner / 2 + cellH * (i + 0.5));
        const px = 400;
        g.font = serif(px);
        // Seal characters fill their field.
        g.scale((cellW * 0.94) / px, (cellH * 0.94) / px);
        g.fillText(ch, 0, px * 0.03);
        g.restore();
      });
    });
  } else {
    const lines = text.split(/\s+/).filter(Boolean).slice(0, 3);
    const pitch = Math.min(210, inner / lines.length);
    lines.forEach((l, i) => {
      g.font = serif(fitted(g, l, serif, inner, pitch * 0.86));
      g.fillText(l, S / 2, S / 2 + (i - (lines.length - 1) / 2) * pitch);
    });
  }
  return savePng(c, "stamp");
}

/** A white sheet of these proportions, for the signature pad. */
async function paper(p: { width: number; height: number }): Promise<OutImage> {
  const c = makeCanvas(400, Math.max(1, Math.round((400 * p.height) / Math.max(1, p.width))));
  const g = ctx2d(c);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  return { uri: await writeOut("paper", "png", await encodeCanvas(c, "image/png")), width: c.width, height: c.height };
}

export const inkTasks = {
  "ink.paper": paper,
  "ink.picture": picture,
  "ink.extract": extract,
  "ink.slices": slices,
  "ink.words": words,
} satisfies Record<string, Task<never, unknown>>;
