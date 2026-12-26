/**
 * Where the head is, from the outline of a person alone: the top of the hair, the narrow place of the
 * neck, the middle. Good enough to start an ID photo in the right place; people correct it by hand.
 * A face detector, when there is one, gives the same values more exactly.
 */
export interface HeadLines {
  /** Top of the head with hair, chin, eyes and middle, as shares of the picture's height and width. */
  crown: number;
  chin: number;
  eyes: number;
  x: number;
  /** Width of the head, share of the picture's width. */
  width: number;
  /** 0–1: how clearly the outline shows a head. Below `SURE` the chin is only a guess. */
  sure: number;
}
export const SURE = 0.6;

type Point = { x: number; y: number };
/** What a face finder sees, in shares of the picture's width and height. */
export interface FacePoints {
  eyes: readonly [Point, Point];
  /** Middle of the mouth. */
  mouth: Point;
  chin?: Point;
  /** Other people that could be meant just as well. */
  others?: number;
  /** The part that an ID photo can need, where the person is small in the picture. */
  area?: { x: number; y: number; width: number; height: number } | null;
}

/** From the eyes to the chin, compared with from the eyes to the mouth: where nobody saw the chin itself. */
const CHIN = 1.55;

/**
 * The lines of a face that was found, as they lie when the picture is turned by `level` degrees
 * (clockwise) around the middle of the head: then the eyes are level. The top of the hair comes from
 * the outline. `aspect`: width of the picture by its height.
 */
export function headFromFace({ eyes, mouth, chin }: FacePoints, outline: HeadLines | null, aspect: number): { head: HeadLines; level: number } {
  const [a, b] = eyes[0].x <= eyes[1].x ? eyes : [eyes[1], eyes[0]];
  const eye = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const turn = Math.atan2(b.y - a.y, (b.x - a.x) * aspect);
  const to = (p: Point) => Math.hypot((p.x - eye.x) * aspect, p.y - eye.y);
  const down = chin ? to(chin) : CHIN * to(mouth);
  const hair = outline ? eye.y - outline.crown : 0;
  const up = hair > down * 0.75 && hair < down * 1.7 ? hair : down * 1.12;
  // The middle of the head lies on the line from the eyes to the chin.
  const off = (down - up) / 2;
  const x = eye.x - (Math.sin(turn) * off) / aspect;
  const y = eye.y + Math.cos(turn) * off;
  const crown = y - (up + down) / 2;
  const level = (-turn * 180) / Math.PI;
  return {
    head: { crown, chin: crown + up + down, eyes: crown + up, x, width: outline?.width ?? 2.4 * Math.hypot(b.x - a.x, (b.y - a.y) / aspect), sure: 0.95 },
    level: Math.abs(level) < 0.5 ? 0 : Math.round(level * 2) / 2,
  };
}

/** `mask`: 0–255, person = 255. */
export function headFromMask(mask: Uint8Array, w: number, h: number): HeadLines | null {
  // Work on about 200 rows.
  const step = Math.max(1, Math.floor(h / 200));
  const rows: { y: number; left: number; right: number; width: number }[] = [];
  for (let y = 0; y < h; y += step) {
    // The longest run: single hairs and shadows beside the person don't count.
    let best = 0;
    let left = 0;
    let run = 0;
    for (let x = 0; x <= w; x++) {
      if (x < w && (mask[y * w + x] as number) > 127) {
        run++;
        if (run > best) {
          best = run;
          left = x - run + 1;
        }
      } else run = 0;
    }
    rows.push({ y, left, right: left + best, width: best });
  }
  const min = w * 0.05;
  let from = rows.findIndex((r, i) => r.width > min && rows.slice(i, i + 3).every((q) => q.width > min));
  if (from < 0) return null;
  const smooth = rows.map((_, i) => {
    const part = rows.slice(Math.max(0, i - 2), i + 3);
    return part.reduce((a, r) => a + r.width, 0) / part.length;
  });
  // The head widens, narrows to the neck, then widens to the shoulders.
  const crownRow = from;
  let widest = from;
  let neck = -1;
  for (let i = from; i < rows.length; i++) {
    if ((smooth[i] as number) > (smooth[widest] as number)) {
      // Shoulders: much wider again after a narrow place.
      if (neck > 0 && (smooth[i] as number) > (smooth[neck] as number) * 1.3) break;
      widest = i;
      neck = -1;
    } else if ((smooth[i] as number) < (smooth[widest] as number) * 0.86 && (neck < 0 || (smooth[i] as number) < (smooth[neck] as number))) neck = i;
    if (neck > 0 && (smooth[i] as number) > (smooth[neck] as number) * 1.3) break;
  }
  const head = rows.slice(crownRow, (neck > 0 ? neck : widest) + 1);
  if (head.length < 4) return null;
  const tall = (rows[neck > 0 ? neck : widest] as (typeof rows)[number]).y - (rows[crownRow] as (typeof rows)[number]).y;
  let width = smooth[widest] as number;
  // Long hair or a scarf hides the neck: the width of the upper half tells the size.
  const hidden = neck < 0 || tall < width * 0.95 || tall > width * 2.1;
  if (hidden) {
    const at = rows.findIndex((r) => r.y >= (rows[crownRow] as (typeof rows)[number]).y + h * 0.1);
    width = Math.min(width, Math.max(min, smooth[Math.max(crownRow, at)] as number) * 1.12);
  }
  const crown = (rows[crownRow] as (typeof rows)[number]).y;
  const jawLine = () => {
    const thin = (smooth[neck] as number) * 1.08;
    let i = widest;
    while (i < neck && (smooth[i] as number) > thin) i++;
    return (rows[i] as (typeof rows)[number]).y - crown;
  };
  const oval = () => 2 / (1 + Math.sqrt(1 - Math.min(0.8, (smooth[neck] as number) / (smooth[widest] as number)) ** 2));
  // The jaw runs into the neck above the chin, the higher the thicker the neck: take the head for an oval
  // that the neck cuts off. Heads are 1.2 to 1.55 times as tall as wide (with ears).
  const chin = hidden ? crown + width * 1.34 : crown + Math.min(width * 1.55, Math.max(width * 1.16, jawLine() * oval()));
  const middle = rows.filter((r) => r.y >= crown + (chin - crown) * 0.25 && r.y <= crown + (chin - crown) * 0.8 && r.width > 0);
  const x = middle.reduce((a, r) => a + (r.left + r.right) / 2, 0) / Math.max(1, middle.length);
  if (!(chin < h * 1.02) || middle.length === 0) return null;
  return {
    crown: crown / h,
    chin: Math.min(1, chin / h),
    // Eyes stand in the middle of the head; hair adds a little above it.
    eyes: (crown + (chin - crown) * 0.52) / h,
    x: x / w,
    width: width / w,
    sure: hidden ? 0.4 : 0.8,
  };
}
