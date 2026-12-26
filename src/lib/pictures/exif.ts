/** What the camera wrote into a JPEG: when it was taken, where, with what. Only the beginning of the file is read. */
export interface PhotoFacts {
  /** Local time without a zone, "2026-12-22T17:08:05"; null when the file doesn't say. */
  takenAt: string | null;
  /** "+08:00" */
  offset: string | null;
  make: string | null;
  model: string | null;
  coords: { lat: number; lon: number } | null;
  altitude: number | null;
}

const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

export function readExif(b: Uint8Array): PhotoFacts | null {
  if (b.length < 20 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p + 10 < b.length && b[p] === 0xff) {
    const kind = b[p + 1] as number;
    const size = ((b[p + 2] as number) << 8) | (b[p + 3] as number);
    // The picture itself starts: no more notes behind it.
    if (kind === 0xda || size < 2) return null;
    if (kind === 0xe1 && String.fromCharCode(...b.subarray(p + 4, p + 8)) === "Exif") return read(b.subarray(p + 10, Math.min(b.length, p + 2 + size)));
    p += 2 + size;
  }
  return null;
}

type Values = Map<number, string | number[]>;

function read(t: Uint8Array): PhotoFacts | null {
  if (t.length < 8) return null;
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const le = t[0] === 0x49;
  const table = (at: number): Values => {
    const out: Values = new Map();
    if (at <= 0 || at + 2 > t.length) return out;
    const n = v.getUint16(at, le);
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > t.length) break;
      const type = v.getUint16(e + 2, le);
      const count = v.getUint32(e + 4, le);
      const size = (SIZES[type] ?? 0) * count;
      const from = size <= 4 ? e + 8 : v.getUint32(e + 8, le);
      if (size === 0 || size > 4096 || from + size > t.length) continue;
      if (type === 2) {
        let s = "";
        for (let k = 0; k < count && t[from + k]; k++) s += String.fromCharCode(t[from + k] as number);
        out.set(v.getUint16(e, le), s.trim());
        continue;
      }
      const list: number[] = [];
      for (let k = 0; k < count; k++) {
        if (type === 3) list.push(v.getUint16(from + k * 2, le));
        else if (type === 4) list.push(v.getUint32(from + k * 4, le));
        else if (type === 5) list.push(v.getUint32(from + k * 8, le) / (v.getUint32(from + k * 8 + 4, le) || 1));
        else list.push(t[from + k] as number);
      }
      out.set(v.getUint16(e, le), list);
    }
    return out;
  };
  const text = (m: Values, id: number): string | null => {
    const x = m.get(id);
    return typeof x === "string" && x !== "" ? x : null;
  };
  const numbers = (m: Values, id: number): number[] | null => {
    const x = m.get(id);
    return Array.isArray(x) ? x : null;
  };
  const main = table(v.getUint32(4, le));
  const more = table(numbers(main, 0x8769)?.[0] ?? 0);
  const gps = table(numbers(main, 0x8825)?.[0] ?? 0);
  const when = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text(more, 0x9003) ?? text(main, 0x0132) ?? "");
  const at = (id: number, ref: number, minus: string): number | null => {
    const d = numbers(gps, id);
    if (!d || d.length < 3 || d.some((x) => !Number.isFinite(x))) return null;
    return ((d[0] as number) + (d[1] as number) / 60 + (d[2] as number) / 3600) * (text(gps, ref) === minus ? -1 : 1);
  };
  const lat = at(2, 1, "S");
  const lon = at(4, 3, "W");
  const high = numbers(gps, 6)?.[0];
  return {
    takenAt: when && Number(when[1]) > 1980 ? `${when[1]}-${when[2]}-${when[3]}T${when[4]}:${when[5]}:${when[6]}` : null,
    offset: /^[+-]\d\d:\d\d$/.exec(text(more, 0x9011) ?? "")?.[0] ?? null,
    make: text(main, 0x010f),
    model: text(main, 0x0110),
    // 0, 0 is what phones write when they had no position.
    coords: lat !== null && lon !== null && (lat !== 0 || lon !== 0) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null,
    altitude: high !== undefined && Number.isFinite(high) && lat !== null && lat !== 0 ? high * (numbers(gps, 5)?.[0] === 1 ? -1 : 1) : null,
  };
}
