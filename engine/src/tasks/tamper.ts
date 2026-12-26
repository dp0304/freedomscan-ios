/**
 * P 圖檢測 for pictures: the file is read as it came, because every new encoding wipes the traces
 * out. And the picture people pass on: the page with numbered frames, and below it what they mean.
 */
import { inspectTampering, type TamperNote, type TamperReason } from "@freedomscan/imaging";
import type { Box } from "@freedomscan/schema";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import { turnBox, type Turn } from "../../../src/lib/tamper/report.ts";
import { saveWithThumb, shrunk } from "../pictures.ts";
import { bitmapOf, checkpoint, canvasOf, ctx2d, decodeBitmap, makeCanvas, pixelsOf, readBytes, savePng, type Ctx2d, type Task, type TaskContext } from "../runtime.ts";

export interface TamperCall {
  uri: string;
  /** The picture lies in a PDF: as it is stored there, turned clockwise by this for people to see. Otherwise the file says how it is held. */
  turn?: Turn;
}
export interface TamperSpot {
  /** Fractions of the picture. */
  box: Box;
  why: TamperReason[];
  /** 0..1 */
  score: number;
  /** For "copied": the place with the same content. */
  twin?: Box;
}
export interface TamperFound {
  width: number;
  height: number;
  level: "none" | "look_closer" | "likely_edited";
  spots: TamperSpot[];
  notes: TamperNote[];
  /** Where the signs are and how strong, to lay over the picture; null: there are none. */
  heat: string | null;
}

/** From amber to red. */
const WEAK = [255, 176, 32] as const;
const STRONG = [240, 40, 60] as const;

async function heatOf(map: { width: number; height: number; data: Uint8Array }, turn: Turn): Promise<string | null> {
  if (!map.data.some((v) => v > 0)) return null;
  const data = new Uint8ClampedArray(map.data.length * 4);
  map.data.forEach((v, i) => {
    const k = v / 255;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = WEAK[c]! + (STRONG[c]! - WEAK[c]!) * k;
    data[i * 4 + 3] = v === 0 ? 0 : 60 + 150 * k;
  });
  // Drawn over itself, a little larger: cells of eight pixels become soft spots.
  const cells = canvasOf({ width: map.width, height: map.height, data });
  const [w, h] = [map.width * 2, map.height * 2];
  const soft = turn % 180 === 0 ? makeCanvas(w, h) : makeCanvas(h, w);
  const g = ctx2d(soft);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.translate(soft.width / 2, soft.height / 2);
  g.rotate((turn * Math.PI) / 180);
  g.drawImage(cells, -w / 2, -h / 2, w, h);
  return (await savePng(soft, "heat")).uri;
}

/** Pixel by pixel as they were saved: the traces sit in the grid of the first encoding, and colour management would blur them. */
async function asStored(bytes: Uint8Array, uri: string, turn: Turn | undefined): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(new Blob([bytes as BlobPart]), { imageOrientation: turn === undefined ? "from-image" : "none", colorSpaceConversion: "none" });
  } catch {
    return bitmapOf(bytes, uri);
  }
}

async function check(p: TamperCall, ctx: TaskContext): Promise<TamperFound> {
  const bytes = await readBytes(p.uri);
  const bmp = await asStored(bytes, p.uri, p.turn);
  const { width, height } = bmp;
  const image = pixelsOf(bmp, width, height);
  bmp.close();
  await checkpoint(ctx);
  const r = inspectTampering(image, { fileBytes: bytes });
  const turn = p.turn ?? 0;
  const part = (b: { x: number; y: number; width: number; height: number }): Box => turnBox([b.x / width, b.y / height, (b.x + b.width) / width, (b.y + b.height) / height], turn);
  return {
    ...(turn % 180 === 0 ? { width, height } : { width: height, height: width }),
    level: r.level,
    spots: r.regions.map((s) => ({ box: part(s.box), why: s.reasons, score: s.score, ...(s.twin ? { twin: part(s.twin) } : {}) })),
    notes: r.notes,
    heat: await heatOf(r.map, turn),
  };
}

// The picture to pass on ------------------------------------------------------------------------

export interface TamperPictureCall {
  uri: string;
  spots: { n: number; box: Box; twin?: Box; strong: boolean }[];
  /** Below the page: the verdict, a row for every number, and the small print. */
  title: string;
  rows: { n?: number; strong?: boolean; text: string; more?: string }[];
  foot: string[];
  maxSide?: number;
  quality?: number;
}

const FONT = '"Noto Sans TC", "Noto Sans SC", "PingFang TC", system-ui, sans-serif';
const INK = "#101828";
const DIM = "#475467";
/** Red and amber of the app, dark enough for white figures. */
const TONE = { strong: "#D92D20", weak: "#B54708" } as const;
const tone = (strong: boolean | undefined) => (strong ? TONE.strong : TONE.weak);

/** Lines that fit; words of Latin script stay whole. */
function wrapped(g: Ctx2d, text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const piece of text.match(/[\p{Script=Latin}\p{N}.,:;!?'’%$/()+-]+\s*|\s+|[^\s]/gu) ?? []) {
    if (line && g.measureText(line + piece.trimEnd()).width > width) {
      out.push(line.trimEnd());
      line = piece.trimStart();
    } else line += piece;
  }
  if (line.trim()) out.push(line.trimEnd());
  return out;
}

function badge(g: Ctx2d, n: number, x: number, y: number, r: number, color: string): void {
  g.beginPath();
  g.arc(x, y, r * 1.16, 0, 7);
  g.fillStyle = "#fff";
  g.fill();
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = color;
  g.fill();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `700 ${r * (n > 99 ? 0.85 : n > 9 ? 1.05 : 1.25)}px ${FONT}`;
  g.fillText(String(n), x, y + r * 0.06);
  g.textAlign = "left";
}

async function picture(p: TamperPictureCall, ctx: TaskContext): Promise<EnginePicture> {
  const bmp = await decodeBitmap(p.uri);
  const img = shrunk(bmp, p.maxSide ?? 2600) ?? bmp;
  await checkpoint(ctx);
  const { width: W, height: H } = img;
  const u = Math.min(W, H) / 100;
  const pad = u * 4.5;
  const [big, text, small] = [u * 4.6, u * 2.9, u * 2.4];
  const m = ctx2d(makeCanvas(8, 8));
  const indent = p.rows.some((r) => r.n !== undefined) ? text * 2 : 0;
  m.font = `700 ${big}px ${FONT}`;
  const title = wrapped(m, p.title, W - 2 * pad);
  const rows = p.rows.map((r) => {
    m.font = `600 ${text}px ${FONT}`;
    const head = wrapped(m, r.text, W - 2 * pad - indent);
    m.font = `400 ${small}px ${FONT}`;
    return { ...r, head, body: r.more ? wrapped(m, r.more, W - 2 * pad - indent) : [] };
  });
  m.font = `400 ${small}px ${FONT}`;
  const foot = p.foot.flatMap((f) => wrapped(m, f, W - 2 * pad));
  const height = (r: (typeof rows)[number]) => r.head.length * text * 1.4 + r.body.length * small * 1.45 + text * 0.75;
  const legend = Math.ceil(pad + title.length * big * 1.3 + text * 0.6 + rows.reduce((s, r) => s + height(r), 0) + (foot.length > 0 ? small * 0.6 + foot.length * small * 1.45 : 0) + pad * 0.9);

  const c = makeCanvas(W, H + legend);
  const g = ctx2d(c);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, W, H + legend);
  g.drawImage(img, 0, 0);
  if ("close" in img) (img as ImageBitmap).close();
  g.fillStyle = "#E4E7EC";
  g.fillRect(0, H, W, Math.max(1, u * 0.15));

  const gap = u * 0.7;
  const frame = (b: Box, color: string, dashed: boolean) => {
    const [x, y, w, h] = [b[0] * W - gap, b[1] * H - gap, (b[2] - b[0]) * W + 2 * gap, (b[3] - b[1]) * H + 2 * gap];
    g.beginPath();
    g.roundRect(x, y, w, h, u * 0.8);
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = u * 0.95;
    g.stroke();
    g.setLineDash(dashed ? [u * 1.3, u * 0.9] : []);
    g.strokeStyle = color;
    g.lineWidth = u * 0.42;
    g.stroke();
    g.setLineDash([]);
    return { x, y };
  };
  const r = u * 1.75;
  const placed = p.spots.map((s) => {
    if (s.twin) frame(s.twin, tone(s.strong), true);
    return { ...s, at: frame(s.box, tone(s.strong), false) };
  });
  // Figures last, so that no frame crosses them: beside the corner, where they hide nothing, and always within the page.
  for (const s of placed) badge(g, s.n, Math.min(W - r * 1.3, Math.max(r * 1.3, s.at.x - r * 0.62)), Math.min(H - r * 1.3, Math.max(r * 1.3, s.at.y - r * 0.62)), r, tone(s.strong));

  let y = H + pad;
  g.textBaseline = "alphabetic";
  const write = (lines: readonly string[], size: number, step: number, weight: number, color: string, x: number) => {
    g.font = `${weight} ${size}px ${FONT}`;
    g.fillStyle = color;
    for (const l of lines) {
      g.fillText(l, x, y + size * 0.98, W - pad - x);
      y += size * step;
    }
  };
  write(title, big, 1.3, 700, INK, pad);
  y += text * 0.6;
  for (const q of rows) {
    if (q.n !== undefined) {
      badge(g, q.n, pad + text * 0.62, y + text * 0.66, text * 0.62, tone(q.strong));
      g.textBaseline = "alphabetic";
    }
    write(q.head, text, 1.4, 600, INK, pad + indent);
    write(q.body, small, 1.45, 400, DIM, pad + indent);
    y += text * 0.75;
  }
  if (foot.length > 0) {
    y += small * 0.6;
    write(foot, small, 1.45, 400, DIM, pad);
  }
  await checkpoint(ctx);
  return saveWithThumb(c, "checked", p.quality ?? 0.9);
}

export const tamperTasks = {
  "tamper.check": check,
  "tamper.picture": picture,
} satisfies Record<string, Task<never, unknown>>;
