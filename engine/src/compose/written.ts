/**
 * What a template wrote, and where. Its pages are pictures; with this they get a text layer, so a
 * résumé can be searched, copied and read by the machine of an employer, and a tap on the page finds
 * the field behind the word.
 */
import type { PageOcr } from "../../../src/lib/library/pages.ts";

/** One call of `fillText`, in pixels; `y` is the baseline. */
interface Piece {
  s: string;
  x: number;
  y: number;
  w: number;
  size: number;
}
type Ctx = OffscreenCanvasRenderingContext2D;

const HAN = /[\u2e80-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
/** A run ends behind these: marks are set tighter than letters, so a long run would drift. */
const MARK = /[，。；：、！？」』）》〉]$/;
const LETTER = /^[\p{L}\p{N}]$/u;

/** Runs `make`, which draws and returns at once, and keeps every text it writes. */
export function written<T>(make: () => T): { made: T; on: (canvas: OffscreenCanvas) => PageOcr } {
  const pieces = new Map<unknown, Piece[]>();
  const proto = OffscreenCanvasRenderingContext2D.prototype;
  const draw = proto.fillText;
  proto.fillText = function (this: Ctx, s: string, x: number, y: number, ...rest: [number?]) {
    draw.call(this, s, x, y, ...rest);
    const m = this.getTransform();
    // Turned text (a watermark) is no part of the page's text.
    if (Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3 || !s.trim()) return;
    const size = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 0) * m.d;
    const w = this.measureText(s).width * m.a;
    const left = this.textAlign === "center" ? w / 2 : this.textAlign === "right" ? w : 0;
    const list = pieces.get(this.canvas) ?? [];
    list.push({ s, x: m.a * x + m.e - left, y: m.d * y + m.f, w, size });
    pieces.set(this.canvas, list);
  };
  try {
    const made = make();
    return { made, on: (canvas) => pageText(pieces.get(canvas) ?? [], canvas.width, canvas.height) };
  } finally {
    proto.fillText = draw;
  }
}

/** Letters put together so far; `pitch` is the space between them in em: titles are set wide, lines are justified. */
interface Run extends Piece {
  pitch: number | null;
}

/** Pieces in the order they were drawn, which is the order they are read in, column by column. */
function pageText(pieces: readonly Piece[], width: number, height: number): PageOcr {
  const words: PageOcr["words"] = [];
  let text = "";
  let run: Run | null = null;
  const close = () => {
    if (!run) return;
    const round = (v: number, of: number) => Math.round((Math.min(Math.max(v, 0), of) / of) * 1e5) / 1e5;
    words.push({ text: run.s, box: [round(run.x, width), round(run.y - run.size * 0.9, height), round(run.x + run.w, width), round(run.y + run.size * 0.24, height)] });
    run = null;
  };
  for (const p of pieces) {
    const last: Run | null = run;
    if (!last) {
      run = { ...p, pitch: null };
      text += p.s;
      continue;
    }
    const em: number = Math.min(last.size, p.size);
    const gap: number = (p.x - (last.x + last.w)) / em;
    const line = Math.abs(p.y - last.y) < em * 0.3 && gap > -0.6 && gap < 1.8;
    const han = HAN.test(last.s.slice(-1));
    const alike = han === HAN.test(p.s.slice(0, 1));
    // Drawn letter by letter: the first space says how wide the others are.
    const letters = han || p.s.length === 1;
    const first = last.pitch === null && LETTER.test(last.s) && LETTER.test(p.s);
    const pitch = last.pitch ?? 0;
    const wide = first ? (han ? 1.2 : 0.45) : han ? pitch + 0.17 : Math.max(pitch + 0.06, pitch / 2 + 0.13);
    const space = line && gap >= wide;
    if (line && alike && !space && !MARK.test(last.s)) {
      run = { ...last, s: last.s + p.s, w: p.x + p.w - last.x, size: Math.max(last.size, p.size), pitch: last.pitch ?? (letters ? Math.max(gap, 0) : null) };
      text += p.s;
      continue;
    }
    close();
    // Between Chinese and Latin there is always a little air: only more than that is a space.
    text += (!line ? "\n" : (alike && !MARK.test(last.s) && space) || gap >= (/[–—-]$/.test(last.s) ? 0.15 : 0.6) ? " " : "") + p.s;
    run = { ...p, pitch: null };
  }
  close();
  return { from: "ocr", text, words, confidence: 1 };
}
