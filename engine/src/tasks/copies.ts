/**
 * Copies of cards and booklets at their real size on a page to print (證件複印件), with what the
 * copy is for written across them. Layout: `src/lib/pictures/copy-layout.ts`.
 */
import { orderCardSides } from "@freedomscan/imaging";
import { layoutCopyPage, type CopyArrange, type CopyBox, type SizeMm } from "../../../src/lib/pictures/copy-layout.ts";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import { saveWithThumb, shrunk } from "../pictures.ts";
import { checkpoint, ctx2d, decodeBitmap, imageDataOf, makeCanvas, pixelsOf, type Ctx2d, type Task, type TaskContext } from "../runtime.ts";

/** `copy`: like a photocopier, paper white and letters black. */
export type CopyLook = "color" | "gray" | "copy";

export interface CopySide extends SizeMm {
  uri: string;
  /** Rounded corners, mm. */
  radius?: number;
}

export interface CopyPagesCall {
  sides: CopySide[];
  paper: SizeMm;
  arrange?: CopyArrange;
  copies?: number;
  look?: CopyLook;
  /** Written across every side, or across the whole page. */
  mark?: { text: string; density?: 1 | 2 | 3; over?: "sides" | "page" };
  /** Two sides of a card, in the order they were taken: the front goes first. */
  sort?: boolean;
  dpi?: number;
  quality?: number;
}

export interface CopyPages {
  pages: (EnginePicture & { widthMm: number; heightMm: number })[];
  dpi: number;
  /** 1 = real size. */
  scale: number;
  /** Copies that fit on one page. */
  most: number;
  arrange: CopyArrange;
  /** The sides were taken back first. */
  swapped: boolean;
  /** Pixels per inch of each side at its printed size. */
  density: number[];
}

const IN = 25.4;
const FONT = '"PingFang TC", "Noto Sans CJK TC", "Noto Sans TC", "Noto Sans CJK SC", system-ui, sans-serif';

async function pages(p: CopyPagesCall, ctx: TaskContext): Promise<CopyPages> {
  const dpi = p.dpi ?? 300;
  const px = dpi / IN;
  const bitmaps: ImageBitmap[] = [];
  try {
    for (const s of p.sides) {
      bitmaps.push(await decodeBitmap(s.uri));
      await checkpoint(ctx);
    }
    let swapped = false;
    let sides: { s: CopySide; bmp: ImageBitmap }[] = p.sides.map((s, i) => ({ s, bmp: bitmaps[i] as ImageBitmap }));
    if (p.sort && sides.length === 2) {
      const [a, b] = sides.map(({ bmp }) => pixelsOf(bmp, 480, Math.round((480 * bmp.height) / bmp.width)));
      const order = orderCardSides(a!, b!);
      if (order.swapped && order.confidence >= 0.5) {
        swapped = true;
        sides = [sides[1]!, sides[0]!];
      }
    }
    const layout = layoutCopyPage({ sides: sides.map(({ s }) => s), paper: p.paper, arrange: p.arrange, copies: p.copies });
    // Every side once at print size, with its writing: the copies on the page are the same picture.
    const printed = sides.map(({ s, bmp }, i) => {
      const at = layout.pages.flat().find((b) => b.side === i) as CopyBox;
      const c = printedSide(bmp, at.w * px, at.h * px, p.look ?? "color");
      if (p.mark?.text.trim() && p.mark.over !== "page") writeAcross(ctx2d(c), c.width, c.height, px, p.mark.text.trim(), p.mark.density ?? 2, p.look ?? "color");
      return { c, radius: (s.radius ?? 0) * layout.scale * px };
    });
    await checkpoint(ctx);
    const out: CopyPages["pages"] = [];
    for (const boxes of layout.pages) {
      const page = makeCanvas(p.paper.w * px, p.paper.h * px);
      const g = ctx2d(page);
      g.fillStyle = "#fff";
      g.fillRect(0, 0, page.width, page.height);
      for (const b of boxes) {
        const { c, radius } = printed[b.side]!;
        const [x, y] = [Math.round(b.x * px), Math.round(b.y * px)];
        const outline = () => {
          g.beginPath();
          g.roundRect(x, y, c.width, c.height, radius);
        };
        g.save();
        outline();
        g.clip();
        g.drawImage(c, x, y);
        g.restore();
        // A fine line to cut along: white cards have no edge of their own on white paper.
        g.strokeStyle = "rgba(70,80,102,0.45)";
        g.lineWidth = Math.max(0.6, 0.14 * px);
        outline();
        g.stroke();
      }
      if (p.mark?.text.trim() && p.mark.over === "page") writeAcross(g, page.width, page.height, px, p.mark.text.trim(), p.mark.density ?? 2, p.look ?? "color");
      out.push({ ...(await saveWithThumb(page, "copies", p.quality ?? 0.92)), widthMm: p.paper.w, heightMm: p.paper.h });
      ctx.progress(out.length / layout.pages.length);
      await checkpoint(ctx);
    }
    for (const { c } of printed) c.width = c.height = 0;
    return {
      pages: out,
      dpi,
      scale: layout.scale,
      most: layout.most,
      arrange: layout.arrange,
      swapped,
      density: sides.map(({ s, bmp }) => Math.round(Math.min(bmp.width / s.w, bmp.height / s.h) * IN)),
    };
  } finally {
    for (const b of bitmaps) b.close();
  }
}

/** The side at print size. It fills its place: what differs from the card's proportions is cut off evenly. */
function printedSide(bmp: ImageBitmap, w: number, h: number, look: CopyLook): OffscreenCanvas {
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  const k = Math.max(c.width / bmp.width, c.height / bmp.height);
  const small = k < 0.5 ? shrunk(bmp, Math.max(bmp.width, bmp.height) * k * 1.6) : null;
  const src = small ?? bmp;
  const r = Math.max(c.width / src.width, c.height / src.height);
  const [dw, dh] = [src.width * r, src.height * r];
  g.drawImage(src, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
  if (small) small.width = 0;
  if (look !== "color") {
    const img = imageDataOf(c);
    tone(img.data, look);
    g.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  }
  return c;
}

/**
 * Grey, or the way a copier shows it: the card's coloured ground turns to paper, letters to black and
 * the portrait keeps its half tones. The levels come from the picture, so dim photos end up the same.
 */
export function tone(d: Uint8ClampedArray, look: Exclude<CopyLook, "color">): void {
  const n = d.length / 4;
  const grey = new Uint8Array(n);
  const count = new Uint32Array(256);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const v = (0.299 * (d[p] as number) + 0.587 * (d[p + 1] as number) + 0.114 * (d[p + 2] as number)) | 0;
    grey[i] = v;
    count[v] = (count[v] as number) + 1;
  }
  const at = (share: number) => {
    let left = share * n;
    for (let v = 0; v < 256; v++) if ((left -= count[v] as number) <= 0) return v;
    return 255;
  };
  const dark = Math.min(at(0.015), 90);
  const light = look === "copy" ? Math.max(dark + 60, at(0.6) * 0.97) : Math.max(dark + 90, at(0.98));
  const table = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const k = Math.min(1, Math.max(0, (v - dark) / (light - dark)));
    table[v] = 255 * (look === "copy" ? k ** 1.25 : k);
  }
  for (let i = 0, p = 0; i < n; i++, p += 4) d[p] = d[p + 1] = d[p + 2] = table[grey[i] as number] as number;
}

/**
 * The purpose in rows across the picture. Multiplied, it leaves dark print readable; screened, it
 * also shows on dark places, so that it cannot be cropped or painted away in one spot.
 */
function writeAcross(g: Ctx2d, w: number, h: number, px: number, text: string, density: 1 | 2 | 3, look: CopyLook): void {
  const size = Math.min(4.2, Math.max(2.9, (w / px) * 0.042)) * px;
  const [gapX, gapY] = ({ 1: [5.4, 5.6], 2: [3.2, 3.7], 3: [1.9, 2.5] } as const)[density];
  g.save();
  g.beginPath();
  g.rect(0, 0, w, h);
  g.clip();
  g.translate(w / 2, h / 2);
  g.rotate((-24 * Math.PI) / 180);
  g.font = `500 ${size}px ${FONT}`;
  g.textBaseline = "middle";
  g.textAlign = "center";
  const dx = g.measureText(text).width + size * gapX;
  const dy = size * gapY;
  const reach = Math.hypot(w, h) / 2 + size;
  const passes = look === "color" ? (["multiply", "rgba(118,150,212,0.85)", "screen", "rgba(52,72,118,0.6)"] as const) : (["multiply", "rgba(150,154,164,0.9)", "screen", "rgba(74,78,88,0.6)"] as const);
  for (let i = 0; i < 4; i += 2) {
    g.globalCompositeOperation = passes[i] as GlobalCompositeOperation;
    g.fillStyle = passes[i + 1] as string;
    const rows = Math.ceil(reach / dy);
    for (let r = -rows; r <= rows; r++) {
      const shift = r % 2 === 0 ? 0 : dx / 2;
      const cols = Math.ceil(reach / dx) + 1;
      for (let c = -cols; c <= cols; c++) g.fillText(text, c * dx + shift, r * dy);
    }
  }
  g.restore();
}

export const copyTasks = { "copies.pages": pages } satisfies Record<string, Task<never, unknown>>;
