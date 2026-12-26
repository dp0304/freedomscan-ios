// Runs the TypeScript detector (packages/imaging) on the pictures of the C++ runner.
//
//   fs_test dump <dir> frames.rgb              pictures of a truth.csv folder, same size and pixels
//   node compare.mjs <…/packages/imaging/src/detect.ts> frames.rgb results.csv [longest side]
//   fs_test list <dir> --results results.csv   judged exactly like the C++ finder's own outlines
import { closeSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [detector, frames, out, side = "320"] = process.argv.slice(2);
if (!out) {
  console.error("usage: node compare.mjs <detect.ts> <frames.rgb> <results.csv> [longest side]");
  process.exit(2);
}
const { detectDocument } = await import(pathToFileURL(resolve(detector)).href);
const index = readFileSync(`${frames}.csv`, "utf8").trim().split("\n");
const file = openSync(frames, "r");
const rows = [];
for (const line of index) {
  const [name, w, h] = line.split(",");
  const width = Number(w);
  const height = Number(h);
  const rgb = Buffer.alloc(width * height * 3);
  readSync(file, rgb, 0, rgb.length, null);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < rgb.length; i += 3, p += 4) {
    data[p] = rgb[i];
    data[p + 1] = rgb[i + 1];
    data[p + 2] = rgb[i + 2];
    data[p + 3] = 255;
  }
  const expect = /^(id)?card/.test(name) ? "card" : "page";
  // the first call is compilation, not work
  if (rows.length === 0) for (let i = 0; i < 20; i++) detectDocument({ width, height, data }, { maxSide: Number(side), expect });
  const t0 = performance.now();
  const found = detectDocument({ width, height, data }, { maxSide: Number(side), expect });
  const ms = performance.now() - t0;
  const quad = found ? found.quad.flatMap((p) => [p.x.toFixed(2), p.y.toFixed(2)]) : Array(8).fill("0");
  rows.push([name, found ? found.confidence : 0, ms.toFixed(3), ...quad].join(","));
}
closeSync(file);
writeFileSync(out, `${rows.join("\n")}\n`);
