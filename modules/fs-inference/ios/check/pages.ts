/**
 * Reads pictures with the iPhone module, through `src/native/inference.ts` as the app does, and
 * leaves what `scripts/compare.ts` needs to hold it against `packages/ocr` on this computer.
 *
 *   node ios/check/pages.ts <program from run.sh> <new folder> [--threads 1,2,3,4] <picture ...>
 *
 * Takes PNG, JPEG and the raw pages of `packages/imaging/bench/out/gt` (.bimg). JPEG is turned into
 * PNG first: decoders round differently, and the comparison is about everything after them. The
 * lines are then read from the JPEG as well, which must give the same words.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";
import type { LineTokens } from "../../../../freedomscan/packages/ocr/src/index.ts";
import { startModule } from "./expo/host.ts";

const [program, folder, ...rest] = process.argv.slice(2);
if (!program || !folder) throw new Error("usage: node pages.ts <program> <folder> [--threads 1,2] <picture ...>");
const at = rest.indexOf("--threads");
const threads = at < 0 ? [undefined] : rest.splice(at, 2)[1]!.split(",").map(Number);

const app = path.resolve(import.meta.dirname, "../../../..");
const ocr = [process.env.OCR, path.join(app, "../haoscan/packages/ocr"), path.join(app, "../freedomscan/packages/ocr")].find((p) => p && fs.existsSync(path.join(p, "models/ppocrv6-rec.onnx")))!;
const load = (file: string) => import(pathToFileURL(path.join(ocr, file)).href);
const { regionsFromMap }: typeof import("../../../../freedomscan/packages/ocr/src/detect.ts") = await load("src/detect.ts");
const { decodeCtc, lineCrop, lineWidth }: typeof import("../../../../freedomscan/packages/ocr/src/recognize.ts") = await load("src/recognize.ts");
const { DICTIONARY }: typeof import("../../../../freedomscan/packages/ocr/src/dictionary.ts") = await load("src/dictionary.ts");
const charset = ["", ...Array.from(DICTIONARY), " "];
const require = createRequire(path.join(ocr, "package.json"));
const png = require("fast-png") as { encode(p: { width: number; height: number; data: Uint8Array; channels: number }): Uint8Array };
const jpeg = require("jpeg-js") as { decode(b: Uint8Array, o: object): { width: number; height: number; data: Uint8Array } };

/** RGB on white paper. */
function savePng(file: string, width: number, height: number, rgba: Uint8Array): void {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    for (let c = 0; c < 3; c++) data[i * 3 + c] = Math.round(rgba[i * 4 + c]! * a + 255 * (1 - a));
  }
  fs.writeFileSync(file, png.encode({ width, height, data, channels: 3 }));
}

fs.mkdirSync(folder, { recursive: true });
const pages = rest.map((from) => {
  const name = `${path.basename(path.dirname(from))}-${path.basename(from).replace(/\.\w+$/, "")}.png`;
  const to = path.join(folder, name);
  const bytes = fs.readFileSync(from);
  if (from.endsWith(".bimg")) savePng(to, bytes.readUInt32LE(4), bytes.readUInt32LE(8), inflateRawSync(bytes.subarray(13)));
  else if (from.endsWith(".png")) fs.copyFileSync(from, to);
  else {
    const p = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 2048 });
    savePng(to, p.width, p.height, p.data);
  }
  return { file: to, jpeg: /\.jpe?g$/.test(from) ? from : undefined };
});

const module = startModule(program, "FsInference");
const { detectText, recognizeText, inferenceStatus } = await import("../../../../src/native/inference.ts");
console.log(JSON.stringify(await inferenceStatus()));
const round = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v as number)]));
for (const { file: page, jpeg: original } of pages) {
  const uri = pathToFileURL(page).href;
  const texts = (lines: LineTokens[]) => lines.map((l, k) => decodeCtc(l, charset, lineWidth(quads[k]!)).text);
  const map = await detectText({ image: uri });
  const quads = regionsFromMap(map).map((r) => lineCrop(r.quad).sample);
  for (const [i, n] of threads.entries()) {
    const { lines, ms } = await recognizeText({ image: uri, quads, threads: n });
    if (i === 0) {
      fs.writeFileSync(`${page}.map.u8`, map.data);
      fs.writeFileSync(`${page}.json`, JSON.stringify({ map: { ...map, data: undefined }, quads, lines }));
      const text = texts(lines);
      console.log(`${path.basename(page)}: map ${map.width} × ${map.height} ${JSON.stringify(round(map.ms))}, ${lines.length} lines, "${text.slice(0, 2).join(" / ").slice(0, 60)}"`);
      if (original) {
        const other = texts((await recognizeText({ image: pathToFileURL(original).href, quads })).lines);
        const same = other.filter((t, k) => t === text[k]).length;
        console.log(`  from the JPEG: ${same} of ${text.length} lines the same${other.flatMap((t, k) => (t === text[k] ? [] : [`\n    "${text[k]}" → "${t}"`])).slice(0, 5).join("")}`);
      }
    }
    console.log(`  read${n === undefined ? "" : ` ${n} side by side`}: ${JSON.stringify(round(ms))}`);
  }
}
module.stop();
