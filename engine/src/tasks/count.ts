/** Counting in photos (拍照計數): find what looks like the thing that was tapped, and draw the picture with its dots. */
import type { RgbaImage } from "@freedomscan/imaging";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import { CUT, findAlike } from "../../../src/lib/pictures/count.ts";
import { KIND_COLORS, KIND_SHAPES, shapePath, type Find, type Mark, type Place } from "../../../src/lib/pictures/tally.ts";
import { saveWithThumb, shrunk } from "../pictures.ts";
import { checkpoint, ctx2d, decodeBitmap, loadPixels, makeCanvas, type Task, type TaskContext } from "../runtime.ts";

export interface FindCall {
  uri: string;
  /** The one that was tapped, in widths of the photo; with `r` when its size was set by hand. */
  example: Place & { r?: number };
}
export interface Finds {
  example: Mark;
  /** Best first; all that could be one. */
  found: Find[];
  /** Those from this score up probably are. */
  cut: number;
}

/** `countObjects` works with 1500 pixels at most. */
const SIDE = 1600;
/** The photo stays while people correct the size: reading it again takes time. */
let held: { uri: string; image: RgbaImage } | null = null;

async function find(p: FindCall, ctx: TaskContext): Promise<Finds> {
  if (held?.uri !== p.uri) held = { uri: p.uri, image: (await loadPixels(p.uri, SIDE)).image };
  const img = held.image;
  await checkpoint(ctx);
  const w = img.width;
  const { example, found } = findAlike(img, { x: p.example.x * w, y: p.example.y * w, ...(p.example.r ? { r: p.example.r * w } : {}) });
  const to = <T extends Mark>(m: T): T => ({ ...m, x: m.x / w, y: m.y / w, r: m.r / w });
  return { example: to(example), found: found.map(to), cut: CUT };
}

export interface CountPictureCall {
  uri: string;
  kinds: { name: string; look: number; marks: Mark[] }[];
  area?: readonly Place[] | null;
  /** Below the picture: "In all 60", and what was noted. */
  total: string;
  lines: string[];
  maxSide?: number;
  quality?: number;
}

const FONT = '"Noto Sans TC", "Noto Sans SC", "PingFang TC", system-ui, sans-serif';

async function picture(p: CountPictureCall, ctx: TaskContext): Promise<EnginePicture> {
  const bmp = await decodeBitmap(p.uri);
  const img = shrunk(bmp, p.maxSide ?? 2600) ?? bmp;
  await checkpoint(ctx);
  const { width: W, height: H } = img;
  const u = Math.min(W, H) / 100;
  const pad = u * 4;
  const [big, small] = [u * 5.4, u * 3.1];
  const measure = ctx2d(makeCanvas(8, 8));
  // The kinds side by side, in as many rows as they need.
  measure.font = `600 ${small}px ${FONT}`;
  const chips = p.kinds.map((k) => ({ ...k, text: `${k.name}  ${k.marks.length}`.trim() }));
  const rows: { x: number; row: number }[] = [];
  let [x, row] = [pad, 0];
  for (const k of chips) {
    const w = measure.measureText(k.text).width + small * 2.3;
    if (x > pad && x + w > W - pad) [x, row] = [pad, row + 1];
    rows.push({ x, row });
    x += w;
  }
  const chipH = small * 1.75;
  const [headH, chipsH] = [big * 1.45, chips.length > 1 || chips[0]?.name ? (row + 1) * chipH : 0];
  const foot = Math.ceil(pad * 0.9 + headH + chipsH + p.lines.length * small * 1.5 + pad * 0.7);
  const c = makeCanvas(W, H + foot);
  const g = ctx2d(c);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, W, H + foot);
  g.drawImage(img, 0, 0);
  if ("close" in img) (img as ImageBitmap).close();
  if (p.area) {
    const line = new Path2D(`M${p.area.map((q) => `${q.x * W} ${q.y * W}`).join("L")}z`);
    const rest = new Path2D(`M0 0H${W}V${H}H0z`);
    rest.addPath(line);
    g.fillStyle = "rgba(16,24,40,0.45)";
    g.fill(rest, "evenodd");
    g.setLineDash([u * 1.6, u * 1.2]);
    g.lineWidth = u * 0.4;
    g.strokeStyle = "#fff";
    g.stroke(line);
    g.setLineDash([]);
  }
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (const k of p.kinds) {
    const color = KIND_COLORS[k.look % KIND_COLORS.length] as string;
    const shape = KIND_SHAPES[k.look % KIND_SHAPES.length] as (typeof KIND_SHAPES)[number];
    k.marks.forEach((m, i) => {
      const [mx, my, r] = [m.x * W, m.y * W, m.r * W];
      const line = Math.max(1.5, Math.min(u * 0.4, r * 0.16));
      g.lineWidth = line;
      g.strokeStyle = color;
      g.stroke(new Path2D(shapePath(shape, mx, my, r * 0.94)));
      const text = String(i + 1);
      // Small enough to see the thing around it.
      const size = Math.min((r * 0.76) / (0.42 + 0.27 * text.length), u * 3);
      g.fillStyle = color;
      g.globalAlpha = 0.9;
      g.fill(new Path2D(shapePath("circle", mx, my, size * (0.42 + 0.27 * text.length))));
      g.globalAlpha = 1;
      if (size < 6) return;
      g.font = `700 ${size}px ${FONT}`;
      g.fillStyle = "#fff";
      g.fillText(text, mx, my + size * 0.05);
    });
    await checkpoint(ctx);
  }
  g.textAlign = "left";
  let y = H + pad * 0.9 + headH / 2;
  g.font = `700 ${big}px ${FONT}`;
  g.fillStyle = "#101828";
  g.fillText(p.total, pad, y, W - 2 * pad);
  y += headH / 2;
  if (chipsH > 0)
    chips.forEach((k, i) => {
      const at = rows[i] as { x: number; row: number };
      const cy = y + at.row * chipH + chipH / 2;
      g.fillStyle = KIND_COLORS[k.look % KIND_COLORS.length] as string;
      g.fill(new Path2D(shapePath(KIND_SHAPES[k.look % KIND_SHAPES.length] as "circle", at.x + small * 0.45, cy, small * 0.42)));
      g.font = `600 ${small}px ${FONT}`;
      g.fillStyle = "#101828";
      g.fillText(k.text, at.x + small * 1.15, cy, W - pad - at.x - small * 1.15);
    });
  y += chipsH;
  g.font = `400 ${small * 0.92}px ${FONT}`;
  g.fillStyle = "#475467";
  for (const l of p.lines) {
    g.fillText(l, pad, y + small * 0.75, W - 2 * pad);
    y += small * 1.5;
  }
  await checkpoint(ctx);
  return saveWithThumb(c, "count", p.quality ?? 0.9);
}

export const countTasks = {
  "count.find": find,
  "count.picture": picture,
  "count.forget": () => {
    held = null;
  },
} satisfies Record<string, Task<never, unknown>>;
