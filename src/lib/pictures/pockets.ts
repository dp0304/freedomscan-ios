/**
 * An outline found by colour keeps a block of wall under the hair and beside the neck, because the
 * area around a face is protected. On an even wall those pockets are easy to tell: they have the
 * wall's colour and join the wall without an edge.
 */
import type { HeadLines } from "./head.ts";

/** Opens the pockets in `mask` (255 = person), in place. Returns how many pixels went. */
export function openPockets(rgba: Uint8ClampedArray, w: number, h: number, mask: Uint8Array, head: HeadLines | null): number {
  const G = Math.max(6, Math.round(Math.max(w, h) / 48));
  const gw = Math.ceil(w / G);
  const gh = Math.ceil(h / G);
  const wall: ([number, number, number] | null)[] = new Array(gw * gh).fill(null);
  const spread: number[] = [];
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      const s = [0, 0, 0];
      let q = 0;
      let n = 0;
      for (let y = gy * G; y < Math.min(h, (gy + 1) * G); y += 2)
        for (let x = gx * G; x < Math.min(w, (gx + 1) * G); x += 2) {
          const i = y * w + x;
          if ((mask[i] as number) > 5) continue;
          for (let c = 0; c < 3; c++) s[c] = (s[c] as number) + (rgba[i * 4 + c] as number);
          q += (rgba[i * 4 + 1] as number) ** 2;
          n++;
        }
      if (n < 6) continue;
      const mean = s.map((v) => v / n) as [number, number, number];
      wall[gy * gw + gx] = mean;
      spread.push(Math.sqrt(Math.max(0, q / n - mean[1] ** 2)));
    }
  if (spread.length < 8) return 0;
  // The wall behind the person is as bright as the wall beside: take it from the nearest known place.
  for (let round = 0; round < gw + gh; round++) {
    const add: [number, [number, number, number]][] = [];
    for (let k = 0; k < wall.length; k++) {
      if (wall[k]) continue;
      const gx = k % gw;
      const near = [gx > 0 ? wall[k - 1] : null, gx < gw - 1 ? wall[k + 1] : null, wall[k - gw], wall[k + gw]].filter((v): v is [number, number, number] => !!v);
      if (near.length) add.push([k, [0, 1, 2].map((c) => near.reduce((a, v) => a + (v[c] as number), 0) / near.length) as [number, number, number]]);
    }
    if (add.length === 0) break;
    for (const [k, v] of add) wall[k] = v;
  }
  const noise = spread.sort((a, b) => a - b)[Math.floor(spread.length / 2)] as number;
  const near = Math.min(24, Math.max(10, noise * 3.2));
  const off = (i: number) => {
    const x = i % w;
    const v = wall[Math.floor((i - x) / w / G) * gw + Math.floor(x / G)] as [number, number, number];
    return Math.max(Math.abs((rgba[i * 4] as number) - v[0]), Math.abs((rgba[i * 4 + 1] as number) - v[1]), Math.abs((rgba[i * 4 + 2] as number) - v[2]));
  };
  // Only around head and neck: a white shirt in front of a white wall must stay whole.
  const top = head ? Math.max(0, Math.floor((head.crown - 0.02) * h)) : 0;
  const bottom = head ? Math.min(h, Math.ceil((head.chin + (head.chin - head.crown) * 0.3) * h)) : Math.round(h * 0.6);
  const inFace = (x: number, y: number) => {
    if (!head) return false;
    const [ry, cy] = [((head.chin - head.crown) * h) / 2, ((head.chin + head.crown) / 2) * h];
    return ((x - head.x * w) / (head.width * w * 0.36)) ** 2 + ((y - cy) / (ry * 0.94)) ** 2 < 1;
  };
  const queue: number[] = [];
  const gone = new Uint8Array(w * h);
  const visit = (x: number, y: number) => {
    if (x < 0 || x >= w || y < top || y >= bottom) return;
    const i = y * w + x;
    if (gone[i] || (mask[i] as number) < 40 || inFace(x, y) || off(i) >= near) return;
    gone[i] = 1;
    queue.push(i);
  };
  for (let y = top; y < bottom; y++) for (let x = 0; x < w; x++) if ((mask[y * w + x] as number) < 40) {
    visit(x + 1, y);
    visit(x - 1, y);
    visit(x, y + 1);
    visit(x, y - 1);
  }
  for (let at = 0; at < queue.length; at++) {
    const i = queue[at] as number;
    const x = i % w;
    const y = (i - x) / w;
    visit(x + 1, y);
    visit(x - 1, y);
    visit(x, y + 1);
    visit(x, y - 1);
  }
  for (const i of queue) mask[i] = 0;
  // Hair and skin at the new edge are a mixture with the wall: the less wall, the more of them stays.
  const soft = Math.max(1, Math.round(Math.max(w, h) / 700));
  for (const i of queue) {
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -soft; dy <= soft; dy++)
      for (let dx = -soft; dx <= soft; dx++) {
        const [nx, ny] = [x + dx, y + dy];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (gone[q] || !mask[q]) continue;
        mask[q] = Math.min(mask[q] as number, Math.max(0, Math.min(255, Math.round(((off(q) - near * 0.5) / (near * 2.5)) * 255))));
      }
  }
  return queue.length;
}
