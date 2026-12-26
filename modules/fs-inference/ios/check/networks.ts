/**
 * The other networks of the app, with the calls the app makes: faces, cutting people out, clearing
 * up photos (`@freedomscan/vision`), handwriting and formulas. The same calls run on this computer
 * with onnxruntime-node, and the results are held against each other.
 *
 *   node ios/check/networks.ts <program from run.sh> <new folder> <portrait.jpg ...>
 *
 * Networks that are not on this computer are left out, and it says so: `packages/vision/models` is
 * filled by `pnpm --filter @freedomscan/vision models`; FORMULA=<folder> has the three files of
 * `packages/ocr/src/formula/model.ts`.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";
import type { OutputSpec, RunOptions } from "../../../../src/native/inference.ts";
import { startModule } from "./expo/host.ts";

const [program, folder, ...portraits] = process.argv.slice(2);
if (!program || !folder) throw new Error("usage: node networks.ts <program> <folder> <portrait.jpg ...>");
fs.mkdirSync(folder, { recursive: true });
const app = path.resolve(import.meta.dirname, "../../../..");
const packages = [process.env.PACKAGES, path.join(app, "../haoscan/packages"), path.join(app, "../freedomscan/packages")].find((p) => p && fs.existsSync(path.join(p, "vision/nets/handwriting.onnx")))!;
const load = (file: string) => import(pathToFileURL(path.join(packages, file)).href);

type Vision = typeof import("../../../../freedomscan/packages/vision/src/index.ts");
type Runtime = import("../../../../freedomscan/packages/vision/src/types.ts").VisionRuntime;
type NetId = import("../../../../freedomscan/packages/vision/src/types.ts").NetId;
type Picture = { width: number; height: number; data: Uint8ClampedArray };
const { cutOut, findFaces, upscale }: Vision = await load("vision/src/index.ts");
const { handwritingInput, HANDWRITING_INPUT, HANDWRITING_OUTPUT, HANDWRITING_SIDE } = await load("vision/src/handwriting.ts");
const { cleanGraph, trimapGraph } = await load("vision/src/graphs.ts");
const { CLEAR_VERSION, clearGraph } = await load("vision/src/clear.ts");
const { CLEAR, PORTRAIT } = await load("vision/src/models.ts");
const { nodeRuntime, readPicture, writePicture }: { nodeRuntime(o: object): Runtime; readPicture(f: string): Picture; writePicture(f: string, p: Picture): void } = await load("vision/src/node.ts");
const { inkPlane, resize } = await load("imaging/src/index.ts");
const { regionsFromMap }: typeof import("../../../../freedomscan/packages/ocr/src/detect.ts") = await load("ocr/src/detect.ts");

const module = startModule(program, "FsInference");
const { detectText, loadModel, runModel } = await import("../../../../src/native/inference.ts");

const models = path.join(packages, "vision/models");
const uri = (file: string) => pathToFileURL(file).href;
const made = (name: string, bytes: Uint8Array): string => {
  const file = path.join(folder, name);
  fs.writeFileSync(file, bytes);
  return uri(file);
};
/** As in `src/native/vision-models.ts`. */
const SOURCES: Partial<Record<NetId, () => string>> = {
  faces: () => uri(path.join(app, "assets/models/yunet.onnx")),
  handwriting: () => uri(path.join(app, "assets/models/handwriting.onnx")),
  person: () => uri(path.join(models, PORTRAIT.person.name)),
  hair: () => uri(path.join(models, PORTRAIT.hair.name)),
  clear: () => {
    // Next to its weights.
    fs.copyFileSync(path.join(models, CLEAR.name), path.join(folder, CLEAR.name));
    return made(`clear-${CLEAR_VERSION}.onnx`, clearGraph(fs.readFileSync(path.join(models, CLEAR.name)), CLEAR.name));
  },
  trimap: () => made("trimap.onnx", trimapGraph()),
  clean: () => made("clean.onnx", cleanGraph()),
};
const known = new Map<NetId, string>();
const times = new Map<string, number>();
const phone: Runtime = {
  async run(job) {
    if (!known.has(job.net)) known.set(job.net, SOURCES[job.net]!());
    await loadModel(`vision-${job.net}`, known.get(job.net)!, { keepMemory: job.net === "clear" });
    const { net, ...rest } = job;
    const r = await runModel({ id: `vision-${net}`, ...rest } as RunOptions<Record<string, OutputSpec>>);
    times.set(net, Math.round(r.ms.run));
    return r as never;
  },
};
const here = nodeRuntime({ models, out: path.join(folder, "node") });

let wrong = 0;
const check = (ok: boolean, text: string) => {
  if (!ok) wrong++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};
const took = (...nets: string[]) => nets.map((n) => `${n} ${times.get(n)} ms`).join(", ");
/** How far two pictures are apart: on average, and how much of them by more than 16 of 255. */
function apart(a: Picture, b: Picture): { mean: number; far: number } {
  if (a.width !== b.width || a.height !== b.height) return { mean: 255, far: 1 };
  let sum = 0;
  let far = 0;
  for (let i = 0; i < a.data.length; i++) {
    const d = Math.abs(a.data[i]! - b.data[i]!);
    sum += d;
    if (d > 16) far++;
  }
  return { mean: sum / a.data.length, far: far / a.data.length };
}

const pictures = portraits.map((file) => {
  // Decoders of JPEG round differently; PNG makes it a comparison of what comes after.
  const to = path.join(folder, `${path.basename(file, path.extname(file))}.png`);
  writePicture(to, readPicture(file));
  return to;
});
for (const file of pictures) {
  const [a, b] = [await findFaces(phone, uri(file)), await findFaces(here, uri(file))];
  let worst = 0;
  for (const [i, f] of a.faces.entries()) {
    const g = b.faces[i];
    if (g) worst = Math.max(worst, Math.abs(f.box.x - g.box.x), Math.abs(f.box.width - g.box.width), Math.abs(f.eyes[0].x - g.eyes[0].x), Math.abs(f.chin.y - g.chin.y));
  }
  check(a.faces.length === b.faces.length && worst < 0.1, `faces in ${path.basename(file)}: ${a.faces.length} and ${b.faces.length}, within ${worst.toFixed(3)} px; ${took("faces")}`);
  if (!fs.existsSync(path.join(models, PORTRAIT.hair.name))) continue;
  const size = { image: uri(file), width: a.width, height: a.height, face: a.faces[0] };
  const [cut, reference] = [await cutOut(phone, size), await cutOut(here, size)];
  if (!cut || !reference) check(!cut && !reference, "both find nobody");
  else {
    const d = { mask: apart(readPicture(cut.mask.uri), readPicture(reference.mask.uri)), person: apart(readPicture(cut.person.uri), readPicture(reference.person.uri)) };
    check(d.mask.mean < 0.5 && d.person.mean < 1.5, `cut out of ${path.basename(file)}: mask ${d.mask.mean.toFixed(3)}, person ${d.person.mean.toFixed(3)} of 255 apart; ${took("person", "hair", "trimap", "clean")}`);
  }
}
if (!fs.existsSync(path.join(models, PORTRAIT.hair.name))) console.log("left out: cutting people out, its networks are not here");

if (pictures[0] && fs.existsSync(path.join(models, CLEAR.name))) {
  const photo = readPicture(pictures[0]);
  const small = path.join(folder, "small.png");
  const k = 480 / Math.max(photo.width, photo.height);
  writePicture(small, resize(photo, Math.round(photo.width * k), Math.round(photo.height * k)));
  const { width, height } = readPicture(small);
  const progress: number[] = [];
  const [a, b] = [await upscale(phone, { image: uri(small), width, height, onProgress: (p) => progress.push(p) }), await upscale(here, { image: uri(small), width, height })];
  const d = apart(readPicture(a.uri), readPicture(b.uri));
  check(a.width === width * 2 && d.mean < 1.5 && progress.at(-1) === 1, `cleared up ${width} × ${height} → ${a.width} × ${a.height}: ${d.mean.toFixed(3)} of 255 apart, ${progress.length} steps; ${took("clear")}`);
} else console.log("left out: clearing up photos, its network is not here");

const pages = path.join(packages, "imaging/bench/out/gt");
const page = (name: string): Picture => {
  const b = fs.readFileSync(path.join(pages, name, "texture.bimg"));
  return { width: b.readUInt32LE(4), height: b.readUInt32LE(8), data: new Uint8ClampedArray(inflateRawSync(b.subarray(13))) };
};
/** Only the main repository installs onnxruntime-node, so its types are not here. */
interface Reference {
  Tensor: new (type: string, data: ArrayBufferView, dims: readonly number[]) => object;
  InferenceSession: { create(file: string): Promise<{ run(inputs: Record<string, object>): Promise<Record<string, { data: Uint8Array | Float32Array | BigInt64Array }>> }> };
}
const ort = createRequire(path.join(packages, "ocr/package.json"))("onnxruntime-node") as Reference;
{
  const { dims, data } = handwritingInput(inkPlane(page("exam"), HANDWRITING_SIDE)) as { dims: number[]; data: Uint8Array };
  const ink = made("ink.bin", data);
  const reference = await (await ort.InferenceSession.create(path.join(app, "assets/models/handwriting.onnx"))).run({ [HANDWRITING_INPUT]: new ort.Tensor("uint8", data, dims) });
  const want = reference[HANDWRITING_OUTPUT]!.data as Uint8Array;
  // Twice: the app lets the answer of one page lie in a file while the next one runs.
  for (let i = 0; i < 2; i++) {
    const { outputs } = await phone.run({ net: "handwriting", inputs: { [HANDWRITING_INPUT]: { dims, dtype: "uint8", uri: ink } }, outputs: { [HANDWRITING_OUTPUT]: { as: "raw", file: true } } } as never);
    const got = fs.readFileSync(fileURLToPath((outputs as Record<string, { uri: string }>)[HANDWRITING_OUTPUT]!.uri));
    let most = 0;
    let differ = 0;
    for (let k = 0; k < want.length; k++) {
      const d = Math.abs(want[k]! - got[k]!);
      if (d > 0) differ++;
      if (d > most) most = d;
    }
    check(got.length === want.length && most <= 2, `handwriting on ${dims.join(" × ")}: ${differ} of ${want.length} bytes differ, by at most ${most}; ${took("handwriting")}`);
  }
}

if (process.env.FORMULA) {
  const { FORMULA_MODEL } = await load("ocr/src/formula/model.ts");
  const { readFormula } = await load("ocr/src/formula/read.ts");
  const { formulaSquares } = await load("ocr/src/formula/picture.ts");
  type Net = { run(image: string, limit: number): Promise<{ ids: ArrayLike<number | bigint>; probs: ArrayLike<number> }> };
  for (const { name } of FORMULA_MODEL.files) fs.copyFileSync(path.join(process.env.FORMULA, name), path.join(folder, name));
  const graph = made(FORMULA_MODEL.graph, fs.readFileSync(path.join(app, "assets/models/formula.onnx")));
  await loadModel("formula", graph);
  const session = await ort.InferenceSession.create(fileURLToPath(graph));
  let ms = 0;
  // As in `src/native/formula-model.ts`.
  const phoneNet: Net = {
    async run(image, limit) {
      const r = await runModel({ id: "formula", inputs: { picture: { image, width: 384, height: 384, order: "gray", mean: 0.5, std: 0.5 }, limit: { data: [limit], dtype: "int64", dims: [] } }, outputs: { ids: { as: "raw" }, probs: { as: "raw" } } });
      ms += r.ms.run;
      return { ids: r.outputs.ids.data, probs: r.outputs.probs.data as Float32Array };
    },
  };
  const nodeNet: Net = {
    async run(image, limit) {
      const { data } = readPicture(image);
      const values = Float32Array.from({ length: 384 * 384 }, (_, i) => (data[i * 4]! / 255 - 0.5) / 0.5);
      const r = await session.run({ picture: new ort.Tensor("float32", values, [1, 1, 384, 384]), limit: new ort.Tensor("int64", BigInt64Array.from([BigInt(limit)]), []) });
      return { ids: r.ids!.data as BigInt64Array, probs: r.probs!.data as Float32Array };
    },
  };
  // Four answers of the exam, "a⁶ ÷ a² = a⁴" and so on.
  const whole = page("exam");
  const exam = path.join(folder, "exam.png");
  writePicture(exam, whole);
  const lines = regionsFromMap(await detectText({ image: uri(exam) })).map(({ quad }) => ({ x0: Math.min(...quad.map((p) => p.x)), y0: Math.min(...quad.map((p) => p.y)), x1: Math.max(...quad.map((p) => p.x)), y1: Math.max(...quad.map((p) => p.y)) }));
  let good = 0;
  for (const [n, line] of lines.sort((a, b) => a.y0 - b.y0).slice(16, 20).entries()) {
    const [x, y, width, height] = [line.x0, line.y0, line.x1 - line.x0, line.y1 - line.y0].map(Math.round) as [number, number, number, number];
    const part = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    for (let r = 0; r < height; r++) part.data.set(whole.data.subarray(((y + r) * whole.width + x) * 4, ((y + r) * whole.width + x + width) * 4), r * width * 4);
    const files = (formulaSquares(part) as Picture[]).map((s, i) => {
      const file = path.join(folder, `formula-${n}-${i}.png`);
      writePicture(file, { width: s.width, height: s.height, data: Uint8ClampedArray.from({ length: s.data.length * 4 }, (_, k) => (k % 4 === 3 ? 255 : s.data[k >> 2]!)) });
      return uri(file);
    });
    ms = 0;
    const [a, b] = [await readFormula(phoneNet, files), await readFormula(nodeNet, files)];
    if (a.trust === "good") good++;
    check(a.tex === b.tex && a.trust === b.trust, `formula: ${JSON.stringify(a)}${a.tex === b.tex ? "" : `, with onnxruntime-node ${JSON.stringify(b)}`}; ${Math.round(ms)} ms`);
  }
  check(good >= 3, `${good} of 4 formulas read without doubt`);
} else console.log("left out: formulas, FORMULA is not set");

const memory = await module.memory();
console.log(`memory at most ${Math.round(memory.peak)} MB`);
module.stop();
console.log(wrong ? `${wrong} differences` : "all equal");
process.exit(wrong ? 1 : 0);
