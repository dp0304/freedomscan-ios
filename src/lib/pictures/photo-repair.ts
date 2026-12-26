/**
 * Old prints: faded and yellowed colours brought back, thin scratches and dust found so that they can
 * be filled. Everything is measured first; a photo that is fine comes back as it was.
 */
export interface Pixels {
  width: number;
  height: number;
  /** RGBA, 8 bit. */
  data: Uint8ClampedArray;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const luma = (d: ArrayLike<number>, i: number): number => 0.299 * (d[i] as number) + 0.587 * (d[i + 1] as number) + 0.114 * (d[i + 2] as number);

export interface Fade {
  /** 0 = full range from black to white, 1 = next to nothing left. */
  loss: number;
  /** How far the light parts lean to a colour, 0…1. */
  cast: number;
  /** Black-and-white or sepia: there are no colours to bring back. */
  mono: boolean;
  /** Darkest and lightest value of red, green, blue. */
  low: [number, number, number];
  high: [number, number, number];
}

/** What the years did to the colours. The outermost parts don't count: white borders, the table below. */
export function measureFade(img: Pixels): Fade {
  const { width: w, height: h, data } = img;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;
  const [mx, my] = [Math.round(w * 0.05), Math.round(h * 0.05)];
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 250_000)));
  let n = 0;
  let own = 0;
  // Tint of the picture by brightness: in a sepia print all pixels of one brightness have one colour.
  const tint = Array.from({ length: 16 }, () => [0, 0, 0, 0, 0]);
  for (let y = my; y < h - my; y += step)
    for (let x = mx; x < w - mx; x += step) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) hist[c as 0][data[i + c] as number]!++;
      const l = luma(data, i);
      const [u, v] = [(data[i] as number) - l, (data[i + 2] as number) - l];
      const t = tint[Math.min(15, Math.floor(l / 16))] as number[];
      t[0]!++;
      t[1]! += u;
      t[2]! += v;
      t[3]! += u * u;
      t[4]! += v * v;
      n++;
    }
  if (n === 0) return { loss: 0, cast: 0, mono: false, low: [0, 0, 0], high: [255, 255, 255] };
  for (const [k, u, v, uu, vv] of tint as [number, number, number, number, number][]) if (k > 0) own += uu - (u * u) / k + vv - (v * v) / k;
  const at = (c: 0 | 1 | 2, share: number): number => {
    let sum = 0;
    for (let v = 0; v < 256; v++) if ((sum += hist[c][v] as number) >= n * share) return v;
    return 255;
  };
  const low: Fade["low"] = [at(0, 0.004), at(1, 0.004), at(2, 0.004)];
  const high: Fade["high"] = [at(0, 0.996), at(1, 0.996), at(2, 0.996)];
  const range = (0.3 * (high[0] - low[0]) + 0.59 * (high[1] - low[1]) + 0.11 * (high[2] - low[2])) / 235;
  return {
    loss: clamp(1 - range, 0, 1),
    cast: clamp((Math.max(...high) - Math.min(...high) + (Math.max(...low) - Math.min(...low))) / 120, 0, 1),
    mono: Math.sqrt(own / n) < 7,
    low,
    high,
  };
}

/** Faded prints have no black left in any colour; a bright flower or a sunset has. */
export const isFaded = (f: Fade): boolean => Math.min(...f.low) > 25 && (f.loss > 0.26 || (f.loss > 0.12 && f.cast > 0.3));

/** Black, white and the colours back to where they were. `strength` 0…1. */
export function bringBack(img: Pixels, fade: Fade = measureFade(img), strength = 1): Pixels {
  const { data } = img;
  const n = data.length;
  const out = new Uint8ClampedArray(n);
  // Every colour gets its own black and white, which takes the yellow away too. A single colour is
  // not stretched much further than the others: that would only bring up its noise.
  const gains = [0, 1, 2].map((c) => 238 / Math.max(40, (fade.high[c] as number) - (fade.low[c] as number)));
  const most = Math.min(3.2, Math.min(...gains) * 1.9);
  const tables = [0, 1, 2].map((c) => {
    const g = Math.min(gains[c] as number, most);
    const mid = ((fade.high[c] as number) + (fade.low[c] as number)) / 2;
    return Float32Array.from({ length: 256 }, (_, v) => clamp(127 + (v - mid) * g, 0, 255));
  }) as [Float32Array, Float32Array, Float32Array];
  // The middle: old prints are too light or too dark there after stretching.
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i += 4 * 37) {
    sum += 0.299 * (tables[0][data[i] as number] as number) + 0.587 * (tables[1][data[i + 1] as number] as number) + 0.114 * (tables[2][data[i + 2] as number] as number);
    count++;
  }
  const mean = clamp(sum / Math.max(1, count) / 255, 0.05, 0.95);
  const gamma = clamp(Math.log(0.46) / Math.log(mean), 0.8, 1.3);
  const curve = Float32Array.from({ length: 256 }, (_, v) => {
    const x = Math.pow(v / 255, 1 + (gamma - 1) * 0.6);
    // A soft S: deep blacks and clean whites without clipping.
    return 255 * (x + 0.1 * (x - 0.5) * (1 - Math.pow(2 * x - 1, 2)));
  });
  const colour = fade.mono ? 0.35 : 1 + clamp(fade.loss * 0.55, 0, 0.4);
  for (let i = 0; i < n; i += 4) {
    const r = curve[Math.round(tables[0][data[i] as number] as number)] as number;
    const g = curve[Math.round(tables[1][data[i + 1] as number] as number)] as number;
    const b = curve[Math.round(tables[2][data[i + 2] as number] as number)] as number;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    out[i] = (data[i] as number) + (l + (r - l) * colour - (data[i] as number)) * strength;
    out[i + 1] = (data[i + 1] as number) + (l + (g - l) * colour - (data[i + 1] as number)) * strength;
    out[i + 2] = (data[i + 2] as number) + (l + (b - l) * colour - (data[i + 2] as number)) * strength;
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

export interface Scratches {
  /** 255 where the picture is damaged. */
  mask: Uint8Array;
  lines: number;
  dots: number;
}

const DIRECTIONS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
] as const;

/**
 * Scratches and dust: thin and straight, or tiny and alone, and clearly lighter or darker than both
 * sides. Best at about 1200 pixels on the long side. Hair, branches and letters come in bundles or
 * bend; they are left alone.
 */
export function findScratches(img: Pixels): Scratches {
  const { width: w, height: h, data } = img;
  const side = Math.max(w, h);
  const reach = Math.max(3, Math.round(side / 260));
  const n = w * h;
  const Y = new Float32Array(n);
  for (let i = 0; i < n; i++) Y[i] = luma(data, i * 4);
  const hit = new Uint8Array(n);
  const speck = new Uint8Array(n);
  const force = new Float32Array(n);
  const wide = Math.max(4, Math.round(reach * 1.8));
  // How busy the picture is around each point: in fur and grass thin lines are everywhere.
  const steps = Float32Array.from({ length: n }, (_, i) => (i % w === 0 || i < w ? 0 : Math.abs((Y[i] as number) - (Y[i - 1] as number)) + Math.abs((Y[i] as number) - (Y[i - w] as number))));
  const busy = boxMean(steps, w, h, reach * 5);
  // The same without counting the edge of the speck itself.
  const grain = boxMean(steps.map((v) => Math.min(v, 14)), w, h, reach * 5);
  for (let y = reach; y < h - reach; y++)
    for (let x = reach; x < w - reach; x++) {
      const i = y * w + x;
      const v = Y[i] as number;
      let best = 0;
      for (const [dx, dy] of DIRECTIONS) {
        const r = dx !== 0 && dy !== 0 ? Math.max(2, Math.round(reach * 0.7)) : reach;
        const a = Y[i - (dy * w + dx) * r] as number;
        const b = Y[i + (dy * w + dx) * r] as number;
        const up = Math.min(v - a, v - b);
        const down = Math.min(a - v, b - v);
        const d = Math.max(up, down);
        // Both sides look alike: it lies on the picture and is not the edge of something in it.
        if (d > best && Math.abs(a - b) < d * 0.8) best = d;
      }
      force[i] = best;
      const least = 13 + 1.9 * (busy[i] as number);
      if (best > least * 2) hit[i] = 2;
      else if (best > least) hit[i] = 1;
      // A speck stands out against every side.
      if ((grain[i] as number) < 8.5 && x >= wide && y >= wide && x < w - wide && y < h - wide) {
        const sides = [-wide, wide, -wide * w, wide * w, -wide * w - wide, wide * w + wide, wide * w - wide, -wide * w + wide].map((d) => v - (Y[i + d] as number));
        const most = 22 + 3.5 * (grain[i] as number);
        if (sides.every((d) => d > most) || sides.every((d) => d < -most)) speck[i] = 1;
      }
    }
  const mask = new Uint8Array(n);
  let lines = 0;
  let dots = 0;
  const long = side * 0.045;
  for (const b of clusters(hit, 2, w, h)) {
    if (b.length <= long || b.thick >= Math.max(reach * 1.6, b.length * 0.05) || b.pixels.length >= b.length * reach * 1.4) continue;
    lines++;
    for (const p of b.pixels) mask[p] = 255;
    // It goes on where it is hard to see: along the same line all of it is taken, past the ends what is left of it.
    for (let t = -b.length * 0.75; t <= b.length * 0.75; t += 0.5) {
      const inside = Math.abs(t) < b.length / 2;
      for (let k = -2; k <= 2; k++) {
        const x = Math.round(b.x + b.ux * t - b.uy * k);
        const y = Math.round(b.y + b.uy * t + b.ux * k);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const q = y * w + x;
        if ((inside && b.thick < 4 && Math.abs(k) <= 1) || (force[q] as number) > 7 + (busy[q] as number)) mask[q] = 255;
      }
    }
  }
  const small = Math.max(4, side * 0.012);
  for (const b of clusters(speck, 1, w, h)) {
    if (b.length > small || b.pixels.length < 2) continue;
    if (b.pixels.some((p) => mask[p])) continue;
    const r = Math.max(b.length, b.thick) / 2 + reach * 0.7;
    if (inEye(Y, w, h, b.x, b.y, r)) continue;
    dots++;
    for (let y = Math.max(0, Math.floor(b.y - r)); y <= Math.min(h - 1, Math.ceil(b.y + r)); y++) for (let x = Math.max(0, Math.floor(b.x - r)); x <= Math.min(w - 1, Math.ceil(b.x + r)); x++) if ((x - b.x) ** 2 + (y - b.y) ** 2 <= r * r) mask[y * w + x] = 255;
  }
  return { mask: grown(mask, w, h, 1 + Math.max(1, Math.round(side / 700))), lines, dots };
}

/** The light in an eye looks like a speck, but it sits in a small dark disc. Without it a face looks lifeless, so it stays. */
function inEye(Y: Float32Array, w: number, h: number, x: number, y: number, r: number): boolean {
  const ring = (R: number): number[] =>
    Array.from({ length: 16 }, (_, k) => {
      const [u, v] = [Math.round(x + R * Math.cos((k * Math.PI) / 8)), Math.round(y + R * Math.sin((k * Math.PI) / 8))];
      return u < 0 || v < 0 || u >= w || v >= h ? NaN : (Y[v * w + u] as number);
    });
  const near = ring(r).reduce((a, v) => a + v, 0) / 16;
  return [1.8, 2.6, 3.6, 5, 7, 9.5].some((f) => ring(r * f).filter((v) => v > near + 24).length >= 13);
}

interface Cluster {
  pixels: number[];
  x: number;
  y: number;
  /** Direction of its longer axis. */
  ux: number;
  uy: number;
  length: number;
  thick: number;
}

/** Marked pixels that hang together, each group with at least one of `least`; how long and thick they are comes from their spread. */
function* clusters(hit: Uint8Array, least: number, w: number, h: number): Generator<Cluster> {
  const seen = new Uint8Array(hit.length);
  for (let start = 0; start < hit.length; start++) {
    if (seen[start] || (hit[start] as number) < least) continue;
    const pixels = [start];
    seen[start] = 1;
    let [sx, sy, sxx, syy, sxy] = [0, 0, 0, 0, 0];
    for (let k = 0; k < pixels.length; k++) {
      const p = pixels[k] as number;
      const x = p % w;
      const y = (p - x) / w;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          const [nx, ny] = [x + u, y + v];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (!seen[q] && hit[q]) {
            seen[q] = 1;
            pixels.push(q);
          }
        }
    }
    const m = pixels.length;
    const [x, y] = [sx / m, sy / m];
    const [vx, vy, vxy] = [sxx / m - x * x, syy / m - y * y, sxy / m - x * y];
    const root = Math.sqrt(Math.max(0, ((vx - vy) / 2) ** 2 + vxy * vxy));
    const angle = 0.5 * Math.atan2(2 * vxy, vx - vy);
    yield { pixels, x, y, ux: Math.cos(angle), uy: Math.sin(angle), length: Math.sqrt(12 * Math.max(0, (vx + vy) / 2 + root)), thick: Math.sqrt(12 * Math.max(0, (vx + vy) / 2 - root)) + 1 };
  }
}

/**
 * Closes thin damage from its edges inwards and evens it out. A scratch is a few pixels wide: what is
 * on both sides of it says enough, and nothing is made up.
 */
export function fillThin(img: Pixels, mask: Uint8Array): Pixels {
  const { width: w, height: h } = img;
  const out = new Uint8ClampedArray(img.data);
  const left = new Uint8Array(mask.length);
  let edge: number[] = [];
  const inside: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) {
    left[i] = 1;
    inside.push(i);
  }
  const around = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
  const near = (i: number, d: number): boolean => {
    const x = i % w;
    const u = ((((d % w) + w + 1) % w) - 1) | 0;
    return x + u >= 0 && x + u < w && i + d >= 0 && i + d < w * h;
  };
  edge = inside.filter((i) => around.some((d) => near(i, d) && !left[i + d]));
  while (edge.length > 0) {
    const values = edge.map((i) => {
      let [r, g, b, n] = [0, 0, 0, 0];
      around.forEach((d, k) => {
        if (!near(i, d) || left[i + d]) return;
        const f = k < 4 ? 1 : 0.7;
        r += (out[(i + d) * 4] as number) * f;
        g += (out[(i + d) * 4 + 1] as number) * f;
        b += (out[(i + d) * 4 + 2] as number) * f;
        n += f;
      });
      return [r / n, g / n, b / n] as const;
    });
    edge.forEach((i, k) => {
      out.set(values[k]!, i * 4);
      left[i] = 0;
    });
    const next = new Set<number>();
    for (const i of edge) for (const d of around) if (near(i, d) && left[i + d]) next.add(i + d);
    edge = [...next];
  }
  for (let pass = 0; pass < 12; pass++)
    for (const i of inside)
      for (let c = 0; c < 3; c++) {
        let [sum, n] = [0, 0];
        for (let k = 0; k < 4; k++) {
          const d = around[k] as number;
          if (!near(i, d)) continue;
          sum += out[(i + d) * 4 + c] as number;
          n++;
        }
        out[i * 4 + c] = sum / n;
      }
  return { width: w, height: h, data: out };
}

function boxMean(v: Float32Array, w: number, h: number, r: number): Float32Array {
  const rows = new Float32Array(v.length);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w) sum += v[y * w + x + r] as number;
      if (x - r - 1 >= 0) sum -= v[y * w + x - r - 1] as number;
      if (x >= 0) rows[y * w + x] = sum / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1);
    }
  }
  const out = new Float32Array(v.length);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h) sum += rows[(y + r) * w + x] as number;
      if (y - r - 1 >= 0) sum -= rows[(y - r - 1) * w + x] as number;
      if (y >= 0) out[y * w + x] = sum / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1);
    }
  }
  return out;
}

/** The soft edge of a scratch belongs to it. */
function grown(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  let from = mask;
  for (let k = 0; k < r; k++) {
    const to = from.slice();
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!from[i] && (from[i - 1] || from[i + 1] || from[i - w] || from[i + w])) to[i] = 255;
      }
    from = to;
  }
  return from;
}

/** A mask made on a smaller copy, for the full picture. */
export function scaledMask(mask: Uint8Array, w: number, h: number, W: number, H: number): Uint8Array {
  if (w === W && h === H) return mask;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor((y * h) / H)) * w;
    for (let x = 0; x < W; x++) out[y * W + x] = mask[row + Math.min(w - 1, Math.floor((x * w) / W))] as number;
  }
  return out;
}

/** Strokes of a brush, in shares of the picture (radius: of its width), as a mask. */
export function strokeMask(strokes: readonly { points: readonly { x: number; y: number }[]; radius: number }[], w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (const s of strokes) {
    const r = Math.max(1.5, s.radius * w);
    const spots = s.points.map((p) => ({ x: p.x * w, y: p.y * h }));
    for (let k = 0; k < spots.length; k++) {
      const a = spots[Math.max(0, k - 1)]!;
      const b = spots[k]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (r / 2)));
      for (let j = 0; j <= steps; j++) {
        const [cx, cy] = [a.x + ((b.x - a.x) * j) / steps, a.y + ((b.y - a.y) * j) / steps];
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++)
          for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) out[y * w + x] = 255;
      }
    }
  }
  return out;
}
