/**
 * What a page will look like in Word or on a slide: the recognised text set in real type at its
 * place, tables with their lines and shades, and the pictures cut from the page. A misread word or a
 * missing table shows here, before the file is saved.
 */
import { columnsAcross, cropBlock, lineChars, runsFromTheRight, type Bounds, type DocPage, type Rgb, type RgbaImage, type TableBlock, type TextLine, type TextStyle } from "@freedomscan/ocr";
import type { RasterImage } from "@freedomscan/pdf";
import { pageBackground } from "@freedomscan/pdf/office";
import { canvasOf, ctx2d, makeCanvas, type Ctx2d } from "../runtime.ts";

const css = (c: Rgb): string => `rgb(${c.map((v) => Math.round(v)).join(",")})`;
const INK = "#14171f";
const FAMILY: Record<TextStyle["family"], string> = { serif: '"Noto Serif CJK TC","Noto Serif CJK SC","Noto Serif",serif', sans: "sans-serif", mono: "monospace" };

function draw(g: Ctx2d, image: RasterImage | RgbaImage, x: number, y: number, w: number, h: number): void {
  const c = canvasOf(image as RgbaImage);
  g.drawImage(c, x, y, w, h);
  c.width = c.height = 0;
}

/** One printed line in its box: the letters are made as wide as they stood on the page. `rtl`: the page is read from the right. */
function setLine(g: Ctx2d, line: TextLine, style: TextStyle, k: number, rtl: boolean): void {
  const [x0, y0, x1, y1] = line.bounds.map((v) => v * k) as Bounds;
  const tall = line.vertical ? x1 - x0 : y1 - y0;
  const size = Math.max(3, Math.min(style.size * k || tall * 0.8, tall * 1.25));
  g.font = `${style.italic ? "italic " : ""}${style.bold ? "700" : "400"} ${size.toFixed(1)}px ${FAMILY[style.family]}`;
  g.fillStyle = style.color ? css(style.color) : INK;
  g.textBaseline = "alphabetic";
  if (line.vertical) {
    g.textAlign = "center";
    for (const c of lineChars(line)) {
      const xs = c.quad.map((p) => p.x * k);
      const ys = c.quad.map((p) => p.y * k);
      // Commas and full stops stand in the upper right corner of their square.
      const aside = /[，。、．]/.test(c.text) ? size * 0.55 : 0;
      g.fillText(c.text, (Math.min(...xs) + Math.max(...xs)) / 2 + aside, (Math.min(...ys) + Math.max(...ys)) / 2 + size * 0.36 - aside);
    }
    return;
  }
  g.textAlign = "left";
  // Otherwise the full stop of an Arabic sentence stands in front of it, and the day of a date behind its year.
  g.direction = rtl || runsFromTheRight(line.text) ? "rtl" : "ltr";
  const wide = g.measureText(line.text).width;
  if (wide <= 0) return;
  const squeeze = Math.min(1.3, Math.max(0.5, (x1 - x0) / wide));
  const base = (y0 + y1) / 2 + size * 0.36;
  g.save();
  g.translate(x0, base);
  g.scale(squeeze, 1);
  g.fillText(line.text, 0, 0);
  if (style.underline) g.fillRect(0, size * 0.1, wide, Math.max(1, size * 0.05));
  g.restore();
}

function setTable(g: Ctx2d, page: DocPage, t: TableBlock, k: number): void {
  const across = columnsAcross(page, t);
  const boxOf = (c: TableBlock["cells"][number]): Bounds => {
    const [a, b] = [across[c.column]! * k, across[Math.min(t.columns, c.column + c.columnSpan)]! * k];
    return [Math.min(a, b), t.rowEdges[c.row]! * k, Math.max(a, b), t.rowEdges[Math.min(t.rows, c.row + c.rowSpan)]! * k];
  };
  for (const c of t.cells) {
    if (!c.fill) continue;
    const [x0, y0, x1, y1] = boxOf(c);
    g.fillStyle = css(c.fill);
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  g.strokeStyle = t.lineColor ? css(t.lineColor) : "#30343d";
  g.lineWidth = Math.max(1, k);
  g.setLineDash(t.lineDashed ? [4, 3] : []);
  g.beginPath();
  for (const c of t.cells) {
    const [x0, y0, x1, y1] = boxOf(c);
    const side = (on: boolean, ax: number, ay: number, bx: number, by: number) => {
      if (!on) return;
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
    };
    side(c.borders.top, x0, y0, x1, y0);
    side(c.borders.right, x1, y0, x1, y1);
    side(c.borders.bottom, x0, y1, x1, y1);
    side(c.borders.left, x0, y0, x0, y1);
  }
  g.stroke();
  g.setLineDash([]);
}

export interface PaintOptions {
  /** Width of the picture, px. */
  width: number;
  /** The page's own picture, turned as it was read. Only asked for when something is taken from it. */
  picture: () => Promise<RasterImage>;
  /** Slides keep what lies behind the text. */
  slide: boolean;
}

export async function paintPage(page: DocPage, o: PaintOptions): Promise<OffscreenCanvas> {
  const k = o.width / page.width;
  const canvas = makeCanvas(o.width, page.height * k);
  const g = ctx2d(canvas);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  let source: RasterImage | null = null;
  const picture = async () => (source ??= await o.picture());

  // Slides: the page without its words, as the writer makes it. Its lines and pictures are in there.
  let painted = false;
  if (o.slide && page.lines.length > 0) {
    const upright = cropBlock((await picture()) as RgbaImage, page, { type: "figure", box: [0, 0, page.width, page.height] });
    const ground = await pageBackground(upright as RasterImage, page);
    if (ground.image) {
      draw(g, ground.image, 0, 0, canvas.width, canvas.height);
      painted = true;
    } else if (ground.color) {
      g.fillStyle = css(ground.color);
      g.fillRect(0, 0, canvas.width, canvas.height);
    }
  }
  const styles = new Map<number, TextStyle>();
  for (const b of page.blocks) {
    if (b.type === "figure" || b.type === "stamp") {
      if (painted) continue;
      const [x0, y0, x1, y1] = b.box;
      draw(g, cropBlock((await picture()) as RgbaImage, page, b), x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k);
    } else if (b.type === "table") {
      setTable(g, page, b, k);
      for (const c of b.cells) for (const i of c.lines) styles.set(i, c.style);
    } else {
      if (b.fill) {
        const [x0, y0, x1, y1] = b.box;
        g.fillStyle = css(b.fill);
        g.fillRect(x0 * k - 4, y0 * k - 2, (x1 - x0) * k + 8, (y1 - y0) * k + 4);
      }
      for (const i of b.lines) styles.set(i, b.style);
    }
  }
  if (!painted)
    for (const r of page.rules ?? []) {
      g.strokeStyle = r.color ? css(r.color) : INK;
      g.lineWidth = Math.max(1, r.width * k);
      g.setLineDash(r.dashed ? [5, 4] : []);
      g.beginPath();
      g.moveTo(r.x0 * k, r.y0 * k);
      g.lineTo(r.x1 * k, r.y1 * k);
      g.stroke();
    }
  g.setLineDash([]);
  for (const [i, style] of styles) {
    const line = page.lines[i];
    if (line) setLine(g, line, { ...style, ...line.style }, k, page.rtl === true);
  }
  return canvas;
}
