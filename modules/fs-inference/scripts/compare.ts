/**
 * Does the phone read a page exactly like `packages/ocr` on this computer? Run it after changing
 * ONNX Runtime, the models, or the code that samples pictures.
 *
 *   1. Open freedomscan://dev/inference?save=1&files=<file:// URIs of PNG pictures> on the device.
 *   2. Copy <cache>/inference/*.png.json and *.png.map.u8 and the pictures into one folder.
 *   3. node modules/fs-inference/scripts/compare.ts <folder>
 *
 * For the iPhone side ios/check/run.sh does all of it on a Mac.
 *
 * PNG only: JPEG decoders round differently. The reference runs on onnxruntime-node, which only the
 * main repository installs: `OCR=<checkout>/packages/ocr`, by default ../haoscan or ../freedomscan.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { LineTokens, ModelSession, RgbaImage, TextQuad } from "../../../freedomscan/packages/ocr/src/index.ts";

const app = path.resolve(import.meta.dirname, "../../..");
const ocr = [process.env.OCR, path.join(app, "../haoscan/packages/ocr"), path.join(app, "../freedomscan/packages/ocr")].find((p) => p && fs.existsSync(path.join(p, "models/ppocrv6-rec.onnx")));
const folder = process.argv[2];
if (!ocr || !folder) throw new Error("usage: OCR=<main repository>/packages/ocr node compare.ts <folder>");

const load = (file: string) => import(pathToFileURL(path.join(ocr, file)).href);
const { detectionInput, regionsFromMap }: typeof import("../../../freedomscan/packages/ocr/src/detect.ts") = await load("src/detect.ts");
const { argmaxLastAxis, decodeCtc, lineBatch, lineWidth, Pyramid }: typeof import("../../../freedomscan/packages/ocr/src/recognize.ts") = await load("src/recognize.ts");
const { DICTIONARY }: typeof import("../../../freedomscan/packages/ocr/src/dictionary.ts") = await load("src/dictionary.ts");
const { loadNodeSession }: { loadNodeSession(file: string): Promise<ModelSession> } = await load("src/node.ts");
const { decode } = createRequire(path.join(ocr, "package.json"))("fast-png") as { decode(b: Uint8Array): { width: number; height: number; data: Uint8Array; channels: number } };

const detector = await loadNodeSession(path.join(ocr, "models/ppocrv6-det.onnx"));
const recognizer = await loadNodeSession(path.join(ocr, "models/ppocrv6-rec.onnx"));
const charset = ["", ...Array.from(DICTIONARY), " "];

function picture(file: string): RgbaImage {
  const { width, height, data, channels } = decode(fs.readFileSync(file));
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = data[i * channels + (channels < 3 ? 0 : c)]!;
  return { width, height, data: rgba };
}

/** One line at a time, as the phone does it: padding in a batch changes what is read. */
async function readLine(pyramid: InstanceType<typeof Pyramid>, quad: TextQuad): Promise<Required<LineTokens>> {
  const width = lineWidth(quad);
  const { ids, probs } = argmaxLastAxis(await recognizer.run(lineBatch(pyramid, [{ sample: quad, width }], Math.ceil(width / 8) * 8)));
  const at = [...ids.keys()].filter((i) => ids[i] !== 0);
  return { steps: ids.length, at, ids: at.map((i) => ids[i]!), probs: at.map((i) => probs[i]!) };
}

let different = 0;
let lines = 0;
for (const file of fs.readdirSync(folder).filter((f) => f.endsWith(".png.json"))) {
  const name = file.slice(0, -5);
  const phone = JSON.parse(fs.readFileSync(path.join(folder, file), "utf8")) as { quads: TextQuad[]; lines: Required<LineTokens>[]; map: { width: number; height: number; scaleX: number; scaleY: number } };
  const image = picture(path.join(folder, name));

  const map = fs.readFileSync(path.join(folder, `${name}.map.u8`));
  const reference = await detector.run(detectionInput(image, Math.max(phone.map.width, phone.map.height)));
  let worstMap = 0;
  for (let i = 0; i < map.length; i++) worstMap = Math.max(worstMap, Math.abs(reference.data[i]! * 255 - map[i]!));
  const size = { width: phone.map.width, height: phone.map.height, scaleX: phone.map.scaleX, scaleY: phone.map.scaleY };
  const boxes = [regionsFromMap({ ...size, data: reference.data }).length, regionsFromMap({ ...size, data: new Uint8Array(map) }).length];

  const pyramid = new Pyramid(image);
  let worst = 0;
  let wrong = 0;
  for (const [i, quad] of phone.quads.entries()) {
    const want = await readLine(pyramid, quad);
    const got = phone.lines[i]!;
    if (want.steps === got.steps && String(want.ids) === String(got.ids) && String(want.at) === String(got.at)) {
      for (let k = 0; k < want.ids.length; k++) worst = Math.max(worst, Math.abs(want.probs[k]! - got.probs[k]!));
    } else {
      wrong++;
      const text = (l: LineTokens) => decodeCtc(l, charset, lineWidth(quad)).text;
      console.log(`  line ${i}: "${text(want)}" here, "${text(got)}" on the phone`);
    }
  }
  lines += phone.quads.length;
  different += wrong;
  const ok = map.length === reference.data.length && worstMap <= 0.51 && boxes[0] === boxes[1];
  if (!ok) different++;
  console.log(`${name}: ${phone.quads.length} lines, ${wrong} different, probabilities within ${worst.toExponential(1)}; map ${ok ? "equal" : "DIFFERENT"} (within ${worstMap.toFixed(2)} of 255, ${boxes.join(" and ")} boxes)`);
}
console.log(different ? `${different} differences` : `all ${lines} lines equal`);
process.exit(different ? 1 : 0);
