/**
 * JPEG headers: size and orientation, and turning a picture without decoding it.
 *
 * A quarter turn only rewrites the Exif orientation, so a page can be turned any number of times
 * without losing quality, in the time it takes to copy the file. Everything that reads page pictures
 * honours it: the image views of both systems, the engine (`decodeBitmap`) and the PDF writer.
 */
import { onlyPicture } from "@freedomscan/pdf/photos";
import type { Rotation } from "../pipeline/plan.ts";

export interface JpegInfo {
  /** Pixels as stored. */
  width: number;
  height: number;
  /** Exif orientation 1..8 (1 when there is none). */
  orientation: number;
  /** 1 gray, 3 colour, 4 CMYK. */
  components: number;
}

interface Scan extends JpegInfo {
  /** Offset of the orientation value and its byte order, when the file has the tag. */
  tag: { at: number; little: boolean } | null;
  /** Where a new Exif segment may go. */
  insertAt: number;
}

const u16 = (b: Uint8Array, i: number, little = false): number => (little ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!);
const u32 = (b: Uint8Array, i: number, little: boolean): number =>
  little ? (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0 : ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;

function orientationTag(b: Uint8Array, from: number, to: number): { at: number; little: boolean } | null {
  // "Exif\0\0", then a TIFF header.
  if (to - from < 14 || b[from] !== 0x45 || b[from + 1] !== 0x78 || b[from + 2] !== 0x69 || b[from + 3] !== 0x66) return null;
  const tiff = from + 6;
  const little = b[tiff] === 0x49;
  if (u16(b, tiff + 2, little) !== 42) return null;
  const ifd = tiff + u32(b, tiff + 4, little);
  if (ifd + 2 > to) return null;
  const n = u16(b, ifd, little);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > to) return null;
    if (u16(b, e, little) === 0x0112) return { at: e + 8, little };
  }
  return null;
}

function scan(b: Uint8Array): Scan | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  let tag: Scan["tag"] = null;
  let insertAt = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    if (m === 0xff) {
      i++;
      continue;
    }
    const len = u16(b, i + 2);
    if (len < 2) return null;
    // JFIF wants to be first; Exif comes right after it.
    if (m === 0xe0 && i === 2) insertAt = i + 2 + len;
    if (m === 0xe1 && !tag) tag = orientationTag(b, i + 4, Math.min(b.length, i + 2 + len));
    const sof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (sof) {
      if (i + 10 > b.length) return null;
      const o = tag ? u16(b, tag.at, tag.little) : 1;
      return { width: u16(b, i + 7), height: u16(b, i + 5), components: b[i + 9]!, orientation: o >= 1 && o <= 8 ? o : 1, tag, insertAt };
    }
    if (m === 0xda) return null;
    i += 2 + len;
  }
  return null;
}

/** Size and orientation from the start of a JPEG file (64 KB are enough for camera files). */
export function jpegInfo(head: Uint8Array): JpegInfo | null {
  const s = scan(head);
  return s ? { width: s.width, height: s.height, orientation: s.orientation, components: s.components } : null;
}

/** Width and height as shown (orientation applied). */
export function uprightSize(i: JpegInfo): { width: number; height: number } {
  return i.orientation >= 5 ? { width: i.height, height: i.width } : { width: i.width, height: i.height };
}

/** Orientations reached by a quarter turn clockwise: plain and mirrored pictures. */
const TURNS = [
  [1, 6, 3, 8],
  [2, 7, 4, 5],
];

export function turnOrientation(orientation: number, degrees: Rotation): number {
  const ring = TURNS.find((r) => r.includes(orientation)) ?? TURNS[0]!;
  return ring[(ring.indexOf(orientation) + degrees / 90) % 4] ?? 1;
}

/** Exif segment with nothing but the orientation. */
function exifSegment(orientation: number): Uint8Array {
  // prettier-ignore
  return new Uint8Array([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ]);
}

/** The same JPEG turned clockwise; null when the file can't be turned this way. */
export function turnJpeg(jpeg: Uint8Array, degrees: Rotation): Uint8Array | null {
  const s = scan(jpeg);
  if (!s) return null;
  const next = turnOrientation(s.orientation, degrees);
  if (s.tag) {
    const out = jpeg.slice();
    out[s.tag.at] = s.tag.little ? next : 0;
    out[s.tag.at + 1] = s.tag.little ? 0 : next;
    return out;
  }
  return withTurn(jpeg, s.insertAt, next);
}

function withTurn(jpeg: Uint8Array, at: number, orientation: number): Uint8Array {
  const seg = exifSegment(orientation);
  const out = new Uint8Array(jpeg.length + seg.length);
  out.set(jpeg.subarray(0, at), 0);
  out.set(seg, at);
  out.set(jpeg.subarray(at), at + seg.length);
  return out;
}

/**
 * A page's picture as a file for others: nothing but the picture and which way up it is. An imported
 * photo also says where and when it was taken and with whose phone, and may have a film behind it.
 */
export function sharedJpeg(jpeg: Uint8Array): Uint8Array {
  const { orientation } = scan(jpeg) ?? { orientation: 1 };
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const plain = onlyPicture(jpeg);
  const at = orientation === 1 ? null : scan(plain)?.insertAt;
  return at ? withTurn(plain, at, orientation) : plain;
}
