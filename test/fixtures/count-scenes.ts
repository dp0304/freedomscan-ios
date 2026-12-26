/** Drawn photos of things to count, with the truth: bundles of pipes and bars, logs, pills, coins, boxes. */
export interface Scene {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  truth: { x: number; y: number; r: number }[];
}
export type SceneKind = "pipes" | "bars" | "logs" | "pills" | "coins" | "boxes";
export const SCENES: readonly SceneKind[] = ["pipes", "bars", "logs", "pills", "coins", "boxes"];

export function randomOf(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    s ^= s >>> 13;
    return ((Math.imul(s, 3266489917) >>> 0) % 1_000_000) / 1_000_000;
  };
}

type Rgb = readonly [number, number, number];

export function countScene(kind: SceneKind, seed = 1, width = 1200, height = 900): Scene {
  const rnd = randomOf(seed * 7919 + SCENES.indexOf(kind) * 101);
  const f = new Float32Array(width * height * 3);
  const base: Rgb = { pipes: [92, 84, 74], bars: [64, 58, 52], logs: [52, 60, 44], pills: [96, 128, 168], coins: [148, 112, 78], boxes: [120, 122, 126] }[kind] as unknown as Rgb;
  // Ground with coarse and fine grain.
  const cells = Array.from({ length: 64 * 48 }, () => rnd() - 0.5);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [gx, gy] = [(x / width) * 62, (y / height) * 46];
      const [ix, iy] = [Math.floor(gx), Math.floor(gy)];
      const [u, v] = [gx - ix, gy - iy];
      const g = (cells[iy * 64 + ix]! * (1 - u) + cells[iy * 64 + ix + 1]! * u) * (1 - v) + (cells[(iy + 1) * 64 + ix]! * (1 - u) + cells[(iy + 1) * 64 + ix + 1]! * u) * v;
      for (let c = 0; c < 3; c++) f[(y * width + x) * 3 + c] = base[c]! * (1 + g * 0.42);
    }
  const put = (x: number, y: number, c: Rgb, a: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
    const i = (y * width + x) * 3;
    for (let k = 0; k < 3; k++) f[i + k] = f[i + k]! * (1 - a) + c[k]! * a;
  };
  /** `paint` gets the place inside the thing (−1…1 in both directions). */
  const shape = (x: number, y: number, rx: number, ry: number, turn: number, inside: (u: number, v: number) => number, paint: (u: number, v: number) => Rgb) => {
    const R = Math.ceil(Math.max(rx, ry) * 1.45) + 1;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    for (let py = Math.floor(y - R); py <= y + R; py++)
      for (let px = Math.floor(x - R); px <= x + R; px++) {
        const [dx, dy] = [px - x, py - y];
        const [u, v] = [(dx * c + dy * s) / rx, (-dx * s + dy * c) / ry];
        put(px, py, paint(u, v), Math.min(1, Math.max(0, -inside(u, v) * Math.min(rx, ry) + 0.5)));
      }
  };
  const disc = (u: number, v: number) => Math.hypot(u, v) - 1;
  const grey = (v: number, warm = 0): Rgb => [v + warm, v, v - warm];
  const truth: Scene["truth"] = [];
  const free = (x: number, y: number, d: number) => truth.every((t) => Math.hypot(t.x - x, t.y - y) >= d);
  /** Rows shifted by half, like round things that were stacked. */
  const stack = (r: number, gap: number, jitter: number, missing: number, one: (x: number, y: number, r: number) => void) => {
    const step = r * 2 * gap;
    const rows = Math.floor((height * 0.8) / (step * 0.87));
    for (let j = 0; j < rows; j++)
      for (let x = width * 0.08 + (j % 2) * step * 0.5; x < width * 0.92; x += step) {
        if (rnd() < missing) continue;
        const [px, py, pr] = [x + (rnd() - 0.5) * jitter * r, height * 0.1 + r + j * step * 0.87 + (rnd() - 0.5) * jitter * r, r * (1 + (rnd() - 0.5) * jitter)];
        one(px, py, pr);
        truth.push({ x: px, y: py, r: pr });
      }
  };
  if (kind === "pipes")
    stack(width / 46, 1.05, 0.12, 0.06, (x, y, r) => {
      const light = 150 + rnd() * 60;
      const deep = 18 + rnd() * 22;
      shape(x, y, r, r, 0, disc, (u, v) => (Math.hypot(u, v) > 0.8 ? grey(light + (u - v) * 18) : grey(deep + (0.8 - Math.hypot(u, v)) * 26 + (u + v) * 12)));
    });
  else if (kind === "bars")
    stack(width / 66, 1.08, 0.2, 0.03, (x, y, r) => {
      const [light, turn] = [130 + rnd() * 80, rnd() * 6];
      shape(x, y, r, r, 0, disc, (u, v) => grey(light + 16 * Math.sin(u * 5 + turn) + 14 * Math.cos(v * 6 - turn) - 26 * Math.hypot(u, v) ** 4, 9));
    });
  else if (kind === "logs")
    for (let k = 0; k < 6000 && truth.length < 90; k++) {
      const r = (width / 34) * (0.75 + rnd() * 0.5);
      const [x, y] = [r + rnd() * (width - 2 * r), r + rnd() * (height - 2 * r)];
      if (!truth.every((t) => Math.hypot(t.x - x, t.y - y) >= (t.r + r) * 1.02)) continue;
      const [light, a] = [0.8 + rnd() * 0.35, rnd() * 6];
      shape(x, y, r, r * (0.92 + rnd() * 0.08), a, disc, (u, v) => {
        const q = Math.hypot(u, v);
        const wood = q > 0.9 ? 0.42 : 1 + 0.1 * Math.sin(q * 26 + a) - 0.12 * q;
        return [206 * light * wood, 164 * light * wood, 112 * light * wood];
      });
      truth.push({ x, y, r });
    }
  else if (kind === "pills")
    for (let k = 0; k < 9000 && truth.length < 70; k++) {
      const r = width / 52;
      const [x, y] = [3 * r + rnd() * (width - 6 * r), 3 * r + rnd() * (height - 6 * r)];
      if (!free(x, y, r * 3.5)) continue;
      const [turn, light] = [rnd() * Math.PI, 0.9 + rnd() * 0.12];
      const long = (u: number, v: number) => Math.hypot(Math.max(0, Math.abs(u) - 0.5) * 2, v) - 1;
      shape(x + r * 0.2, y + r * 0.3, r * 1.75, r * 0.95, turn, long, () => [50, 66, 92]);
      shape(x, y, r * 1.7, r * 0.9, turn, long, (u, v) => ((s: number) => [250 * s, 244 * s, 232 * s] as const)(light * (1 - 0.22 * v * v - (v > 0.3 ? 0.06 : 0))));
      truth.push({ x, y, r: r * 1.2 });
    }
  else if (kind === "coins")
    for (let k = 0; k < 9000 && truth.length < 60; k++) {
      const r = width / 36;
      const [x, y] = [r + rnd() * (width - 2 * r), r + rnd() * (height - 2 * r)];
      if (!free(x, y, r * 2.02)) continue;
      const [a, light] = [rnd() * 6, 0.85 + rnd() * 0.25];
      shape(x + 3, y + 4, r, r, 0, disc, () => [70, 52, 36]);
      shape(x, y, r, r, a, disc, (u, v) => {
        const q = Math.hypot(u, v);
        const m = light * (q > 0.86 ? 1.1 : 0.88 + 0.12 * Math.sin(u * 9) * Math.cos(v * 8)) + 0.12 * u;
        return [196 * m, 190 * m, 176 * m];
      });
      truth.push({ x, y, r });
    }
  else {
    const [cols, rows] = [12, 8];
    const at = (u: number, v: number) => ({ x: width * (0.1 + 0.8 * u) + (v - 0.5) * width * 0.05 * (u - 0.5), y: height * (0.1 + 0.8 * v) * (1 - 0.06 * u) + height * 0.03 });
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        if (rnd() < 0.04) continue;
        const [a, b, d] = [at(i / cols, j / rows), at((i + 1) / cols, j / rows), at(i / cols, (j + 1) / rows)];
        const [rx, ry] = [(b.x - a.x) / 2, (d.y - a.y) / 2];
        const light = 0.86 + rnd() * 0.24;
        const box = (u: number, v: number) => Math.max(Math.abs(u), Math.abs(v)) - 0.96;
        shape(a.x + rx, a.y + ry, rx, ry, 0, box, (u, v) => {
          const m = light * (Math.max(Math.abs(u), Math.abs(v)) > 0.88 ? 0.62 : Math.abs(v) < 0.13 ? 1.16 : 1);
          return [188 * m, 148 * m, 98 * m];
        });
        truth.push({ x: a.x + rx, y: a.y + ry, r: Math.min(rx, ry) });
      }
  }
  // Light from one side, a soft shadow, the noise of the sensor.
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const light = 0.78 + 0.34 * (x / width) - 0.14 * (y / height) - (x + y < (width + height) * 0.3 ? 0.1 : 0);
      const noise = (rnd() + rnd() + rnd() - 1.5) * 13;
      for (let c = 0; c < 3; c++) data[i * 4 + c] = f[i * 3 + c]! * light + noise;
      data[i * 4 + 3] = 255;
    }
  return { width, height, data, truth };
}

/** Right finds, wrong ones and missed ones. */
export function judged(found: readonly { x: number; y: number }[], truth: Scene["truth"]): { right: number; wrong: number; missed: number } {
  const left = new Set(truth);
  let right = 0;
  for (const s of found) {
    const hit = [...left].find((t) => Math.hypot(t.x - s.x, t.y - s.y) < t.r * 0.6);
    if (!hit) continue;
    left.delete(hit);
    right++;
  }
  return { right, wrong: found.length - right, missed: left.size };
}
