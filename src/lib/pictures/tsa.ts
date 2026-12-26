/**
 * RFC 3161 time stamps: a public server signs "this fingerprint existed at this time". Only the
 * fingerprint of a file is sent, never the file. Asking and reading; the signature itself stays in
 * the token and can be checked with any tool (`openssl ts -verify`).
 */
export interface TimeStamp {
  /** UTC, "2026-12-22T17:13:25.137Z". */
  time: string;
  serial: string;
  policy: string;
  /** Hex, what the server signed. */
  hash: string;
  nonce: string | null;
  /** Name in the server's certificate. */
  signer: string | null;
}
export type StampFault = "refused" | "unreadable" | "other_file";
export class StampError extends Error {
  constructor(readonly fault: StampFault) {
    super(`time stamp: ${fault}`);
  }
}

/** Free servers that answer over https. The first one is run for the public. */
export const STAMP_SERVERS = [
  { url: "https://freetsa.org/tsr", name: "freeTSA.org" },
  { url: "https://timestamp.sectigo.com", name: "Sectigo" },
] as const;

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (s: string): Uint8Array => Uint8Array.from({ length: s.length >> 1 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));

// Writing ------------------------------------------------------------------------------------------

function der(tag: number, ...parts: (Uint8Array | number[])[]): Uint8Array {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  const out = new Uint8Array(1 + size.length + n);
  out.set([tag, ...size]);
  let o = 1 + size.length;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
/** id-sha256 with NULL parameters */
const SHA256 = [0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00];

/** `nonce`: up to 8 random bytes; the answer has to repeat them. */
export function timeStampRequest(sha256: string, nonce: Uint8Array): Uint8Array {
  if (!/^[0-9a-f]{64}$/i.test(sha256)) throw new RangeError("not a SHA-256");
  // Positive and without leading zeros, as DER wants numbers.
  const n = [...nonce];
  while (n.length > 1 && n[0] === 0 && (n[1] as number) < 128) n.shift();
  if ((n[0] as number) >= 128) n.unshift(0);
  return der(0x30, [0x02, 0x01, 0x01], der(0x30, SHA256, der(0x04, fromHex(sha256))), der(0x02, n), [0x01, 0x01, 0xff]);
}

// Reading ------------------------------------------------------------------------------------------

interface Item {
  tag: number;
  /** Contents. */
  body: Uint8Array;
}
function items(b: Uint8Array): Item[] {
  const out: Item[] = [];
  let p = 0;
  while (p < b.length) {
    const tag = b[p] as number;
    let n = b[p + 1] as number;
    let from = p + 2;
    if (n === undefined || n === 0x80) throw new StampError("unreadable");
    if (n > 128) {
      const k = n & 127;
      if (k > 4) throw new StampError("unreadable");
      n = 0;
      for (let i = 0; i < k; i++) n = n * 256 + (b[from + i] as number);
      from += k;
    }
    if (!(from + n <= b.length)) throw new StampError("unreadable");
    out.push({ tag, body: b.subarray(from, from + n) });
    p = from + n;
  }
  return out;
}
const inside = (i: Item | undefined): Item[] => {
  if (!i) throw new StampError("unreadable");
  return items(i.body);
};
function oid(b: Uint8Array): string {
  const out: number[] = [];
  let v = 0;
  for (const x of b) {
    v = v * 128 + (x & 127);
    if (x < 128) {
      out.push(v);
      v = 0;
    }
  }
  const first = out.shift() ?? 0;
  const a = Math.min(2, Math.floor(first / 40));
  return [a, first - a * 40, ...out].join(".");
}
const text = (b: Uint8Array): string => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  try {
    return decodeURIComponent(escape(s));
  } catch {
    return s;
  }
};

const SIGNED_DATA = "1.2.840.113549.1.7.2";
const TST_INFO = "1.2.840.113549.1.9.16.1.4";

/** `response`: what the server sent back. Throws `StampError`. */
export function readTimeStamp(response: Uint8Array): TimeStamp {
  try {
    const [status, token] = inside(items(response)[0]);
    const code = inside(status)[0]?.body;
    // 0 granted, 1 granted with changes; the rest are refusals.
    if (!code || code.length !== 1 || (code[0] as number) > 1 || !token) throw new StampError("refused");
    const [kind, wrap] = inside(token);
    if (!kind || oid(kind.body) !== SIGNED_DATA) throw new StampError("unreadable");
    const signed = inside(inside(wrap)[0]);
    const content = signed.find((x) => x.tag === 0x30);
    const [type, holder] = inside(content);
    if (!type || oid(type.body) !== TST_INFO) throw new StampError("unreadable");
    let bytes = inside(holder)[0];
    // Some servers cut the text into pieces.
    if (bytes?.tag === 0x24) {
      const pieces = items(bytes.body).map((x) => x.body);
      const all = new Uint8Array(pieces.reduce((a, x) => a + x.length, 0));
      pieces.reduce((o, x) => (all.set(x, o), o + x.length), 0);
      bytes = { tag: 4, body: all };
    }
    const [, policy, imprint, serial, time, ...rest] = inside(items((bytes as Item).body)[0]);
    const hash = inside(imprint)[1]?.body;
    if (!policy || !serial || !hash || time?.tag !== 0x18) throw new StampError("unreadable");
    const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(\.\d+)?Z$/.exec(text(time.body));
    if (!m) throw new StampError("unreadable");
    const nonce = rest.find((x) => x.tag === 0x02)?.body;
    return {
      time: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? "00"}${m[7] ?? ""}Z`,
      serial: hex(serial.body).replace(/^00(?=.)/, ""),
      policy: oid(policy.body),
      hash: hex(hash),
      nonce: nonce ? hex(nonce).replace(/^00(?=.)/, "") : null,
      signer: signerName(signed),
    };
  } catch (e) {
    if (e instanceof StampError) throw e;
    throw new StampError("unreadable");
  }
}

/** Common name of the certificate the signature names. */
function signerName(signed: Item[]): string | null {
  try {
    const infos = signed[signed.length - 1];
    const sid = inside(inside(infos)[0])[1];
    const number = sid?.tag === 0x30 ? inside(sid)[1] : undefined;
    const list = signed.find((x) => x.tag === 0xa0);
    if (!list) return null;
    for (const cert of items(list.body)) {
      const parts = inside(inside(cert)[0]).filter((x) => x.tag !== 0xa0);
      if (number && hex((parts[0] as Item).body) !== hex(number.body)) continue;
      for (const set of inside(parts[4])) {
        const [name, value] = inside(inside(set)[0]);
        if (name && value && oid(name.body) === "2.5.4.3") return text(value.body);
      }
    }
  } catch {
    // The time counts, the name is only for reading.
  }
  return null;
}

/** The answer belongs to this file and to this question. */
export function checkTimeStamp(s: TimeStamp, sha256: string, nonce?: Uint8Array): void {
  if (s.hash !== sha256.toLowerCase()) throw new StampError("other_file");
  if (nonce && s.nonce !== null) {
    const sent = hex(nonce).replace(/^(00)+(?=..)/, "");
    if (s.nonce.replace(/^(00)+(?=..)/, "") !== sent) throw new StampError("unreadable");
  }
}
