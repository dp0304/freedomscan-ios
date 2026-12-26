/**
 * What `packages/imaging` and `packages/ocr` make of a few pictures, as hashes of the exact numbers.
 * The native side has to get the same (android/src/test/…/SamplingTest.kt), and test/golden.test.ts
 * notices when the TypeScript side changes.
 *
 *   node modules/fs-inference/scripts/golden.ts     writes android/src/test/resources/golden.txt
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { detectionInput, lineBatch, lineCrop, lineWidth, Pyramid, type RgbaImage, type TextQuad } from "@freedomscan/ocr";
import { resampleRect } from "../../../freedomscan/packages/imaging/src/internal/resample.ts";

export const GOLDEN = path.join(import.meta.dirname, "../android/src/test/resources/golden.txt");

/** Every pixel different, so that no mistake can hide. `Golden.kt` makes the same one. */
function noise(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 1;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    data[i] = i % 4 === 3 ? 255 : (seed >> 16) & 255;
  }
  return { width, height, data };
}

const hash = (data: ArrayBufferView) => createHash("sha256").update(new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)).digest("hex");
const rgb = ({ data }: RgbaImage) => Uint8Array.from({ length: (data.length / 4) * 3 }, (_, i) => data[Math.floor(i / 3) * 4 + (i % 3)]!);

/** Picture, part of it (x, y, width, height), new size. */
const RESIZE: [number, number, [number, number, number, number], number, number][] = [
  [424, 600, [0, 0, 424, 600], 224, 320], // an A4 page for the detector, at a quarter of the size
  [97, 61, [0, 0, 97, 61], 48, 30],
  [64, 64, [0, 0, 64, 64], 32, 32], // averages of four bytes: every fourth one is a tie
  [90, 60, [0, 0, 90, 60], 30, 20],
  [61, 97, [0, 0, 61, 97], 61, 40],
  [900, 40, [0, 0, 900, 40], 3, 2], // hundreds of pixels in one
  [97, 61, [10.25, 5.5, 60.5, 40.25], 32, 24],
  [97, 61, [37, 1, 60, 60], 60, 60], // cut out, not scaled
  [20, 15, [0, 0, 20, 15], 37, 41],
  [50, 40, [0, 0, 50, 40], 80, 20],
  [97, 61, [-8, -4, 60, 60], 32, 32], // sticks out
  [97, 61, [80.5, 40, 40, 40], 64, 64],
];

/** Picture and longest side. */
const DETECTOR: [number, number, number][] = [
  [300, 200, 1280],
  [500, 707, 320],
  [40, 900, 640],
];

const box = (x: number, y: number, w: number, h: number): TextQuad => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

/** Lines on a picture of 400 × 300. */
const LINES: TextQuad[] = [
  box(20, 30, 300, 30),
  [{ x: 30, y: 200 }, { x: 350.5, y: 150.25 }, { x: 356, y: 188 }, { x: 35.5, y: 237.75 }], // skewed
  lineCrop(box(200, 20, 24, 250)).sample, // vertical text
  lineCrop(box(20, 230, 200, 40), true).sample, // upside down
  box(-10, -5, 130, 30), // over the edge of the page
  box(0, 0, 400, 300), // large print, read from a smaller copy
  box(50, 50, 8, 6),
  box(0, 100, 399, 3), // too long, gets squeezed
];

export function golden(): string {
  const out = ["# Written by scripts/golden.ts. See there."];
  for (const [w, h, [x, y, aw, ah], ow, oh] of RESIZE) out.push(["resize", w, h, x, y, aw, ah, ow, oh, hash(rgb(resampleRect(noise(w, h), x, y, aw, ah, ow, oh)))].join(" "));
  for (const [w, h, side] of DETECTOR) {
    const { data, dims } = detectionInput(noise(w, h), side);
    out.push(["detector", w, h, side, dims[3], dims[2], hash(data)].join(" "));
  }
  const page = new Pyramid(noise(400, 300));
  for (const sample of LINES) {
    const width = lineWidth(sample);
    const padded = Math.ceil(width / 8) * 8;
    out.push(["line", 400, 300, ...sample.flatMap((p) => [p.x, p.y]), width, padded, hash(lineBatch(page, [{ sample, width }], padded).data)].join(" "));
  }
  return `${out.join("\n")}\n`;
}

if (import.meta.main) {
  fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
  fs.writeFileSync(GOLDEN, golden());
  console.log(`${GOLDEN}: ${golden().split("\n").length - 2} cases`);
}
