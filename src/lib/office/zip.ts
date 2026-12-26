/** A zip archive without compression: all a Word file needs, and small enough for the app itself. */
const TABLE = /* @__PURE__ */ Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStored(files: readonly (readonly [name: string, data: Uint8Array | string])[]): Uint8Array {
  const text = new TextEncoder();
  const parts = files.map(([name, data]) => {
    const bytes = typeof data === "string" ? text.encode(data) : data;
    return { name: text.encode(name), bytes, crc: crc32(bytes) };
  });
  const size = parts.reduce((n, p) => n + 30 + 46 + 2 * p.name.length + p.bytes.length, 22);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;
  const u16 = (v: number) => (view.setUint16(at, v, true), (at += 2));
  const u32 = (v: number) => (view.setUint32(at, v, true), (at += 4));
  const raw = (b: Uint8Array) => (out.set(b, at), (at += b.length));
  // 1 January 1980: the same content gives the same file.
  const head = (p: (typeof parts)[number]) => {
    u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(p.crc), u32(p.bytes.length), u32(p.bytes.length), u16(p.name.length), u16(0);
  };
  const starts: number[] = [];
  for (const p of parts) {
    starts.push(at);
    u32(0x04034b50), head(p), raw(p.name), raw(p.bytes);
  }
  const directory = at;
  parts.forEach((p, i) => {
    u32(0x02014b50), u16(20), head(p), u16(0), u16(0), u16(0), u32(0), u32(starts[i]!), raw(p.name);
  });
  const length = at - directory;
  u32(0x06054b50), u16(0), u16(0), u16(parts.length), u16(parts.length), u32(length), u32(directory), u16(0);
  return out;
}
