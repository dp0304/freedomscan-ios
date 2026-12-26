/**
 * Calls as the app makes them, from `src/native/inference.ts` through the module definition: what
 * comes back, what fails and with which code, cancelling, progress, memory. The app has the same
 * list for Android phones at freedomscan://dev/inference?check=<uri>.
 *
 *   node ios/check/calls.ts <program from run.sh> <new folder> <a page with text, PNG>
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { regionsFromMap } from "../../../../freedomscan/packages/ocr/src/detect.ts";
import { lineCrop } from "../../../../freedomscan/packages/ocr/src/recognize.ts";
import { startModule } from "./expo/host.ts";

const [program, folder, page] = process.argv.slice(2);
if (!program || !folder || !page) throw new Error("usage: node calls.ts <program> <folder> <page.png>");
fs.mkdirSync(folder, { recursive: true });
const module = startModule(program, "FsInference");
const { detectText, InferenceError, inferenceStatus, isAvailable, loadModel, recognizeText, releaseAll, releaseModel, runModel } = await import("../../../../src/native/inference.ts");

let wrong = 0;
const check = (ok: boolean, text: string) => {
  if (!ok) wrong++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};
async function fails(code: string, name: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
    check(false, `${name}: no error`);
  } catch (e) {
    check(e instanceof InferenceError && e.code === code, `${name}: ${e instanceof InferenceError ? e.code : e} "${(e as Error).message.slice(0, 90)}"`);
  }
}
/** The networks of the device tests on Android: what they compute is known. */
const small = (name: string) => pathToFileURL(path.resolve(import.meta.dirname, `../../android/src/androidTest/assets/test/${name}.onnx`)).href;
const image = pathToFileURL(path.resolve(page)).href;

check(isAvailable, "the app finds the module");
await fails("image", "missing picture", () => detectText({ image: "file:///nowhere/a.jpg" }));
await fails("input", "remote picture", () => detectText({ image: "https://example.org/a.jpg" }));
await fails("model", "unknown model", () => detectText({ image, model: "nothing" }));
await fails("input", "wrong type of argument", () => detectText({ image, side: "large" as unknown as number }));
await fails("input", "a side that is not a number", () => detectText({ image, side: Number.NaN }));
await fails("model", "damaged model", () => loadModel("broken", image));
await fails("model", "model that is not in the app", () => loadModel("other", "asset:///models/other.onnx"));
await fails("input", "unknown provider", () => loadModel("det", "asset:///models/ppocrv6-det.onnx", { provider: "nnapi" }));
await fails("input", "bytes do not fill the shape", () => runModel({ id: "ppocrv6-det", inputs: { x: { data: new Float32Array(10), dims: [1, 3, 32, 32] } }, outputs: { any: { as: "raw" } } }));
await fails("cancelled", "already cancelled", () => detectText({ image, signal: AbortSignal.abort() }));

// Typed arrays there and back: a network that returns its input.
const pixels = Uint8ClampedArray.from({ length: 64 * 48 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7) & 255));
const same = await loadModel("identity", small("identity"));
check(same.inputs[0]!.type === "float32" && same.ms > 0, `loaded a network: ${JSON.stringify(same)}`);
const input = same.inputs[0]!.name;
const output = same.outputs[0]!.name;
const r = await runModel({ id: "identity", inputs: { [input]: { image: { width: 64, height: 48, data: pixels }, width: 64, height: 48 } }, outputs: { [output]: { as: "image", format: "png" } } });
const file = fileURLToPath(r.outputs[output]!.uri);
check(fs.existsSync(file) && r.outputs[output]!.width === 64 && r.views[input]!.scaleX === 1, `pixels in, a picture out: ${path.basename(file)}, ${JSON.stringify(r.views)}`);
const back = await runModel({ id: "identity", inputs: { [input]: { image: r.outputs[output]!.uri, width: 64, height: 48 } }, outputs: { [output]: { as: "raw" } } });
const values = back.outputs[output]!.data as Float32Array;
let worst = 0;
for (let i = 0; i < 64 * 48; i++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(values[c * 64 * 48 + i]! * 255 - pixels[i * 4 + c]!));
check(back.outputs[output]!.dims.join() === "1,3,48,64" && worst < 0.001, `the same pixels came back from the file (within ${worst.toExponential(1)})`);
const saved = await runModel({ id: "identity", inputs: { [input]: { dims: [1, 3, 48, 64], data: values } }, outputs: { [output]: { as: "raw", file: true } } });
check(fs.statSync(fileURLToPath(saved.outputs[output]!.uri)).size === values.byteLength, "numbers in a file");
const again = await runModel({ id: "identity", inputs: { [input]: { dims: [1, 3, 48, 64], uri: saved.outputs[output]!.uri } }, outputs: { [output]: { as: "map" } } });
check(again.outputs[output]!.data[5] === Math.round(values[5]! * 255), "and the file as input of the next network");
await fails("input", "an input that the network does not have", () => runModel({ id: "identity", inputs: { nothing: { dims: [1], data: new Float32Array(1) } }, outputs: { [output]: { as: "raw" } } }));
await releaseModel("identity");
await fails("model", "a network that was released", () => runModel({ id: "identity", inputs: {}, outputs: { [output]: { as: "raw" } } }));

const map = await detectText({ image });
const mapFile = await detectText({ image, file: true });
check(Buffer.compare(fs.readFileSync(fileURLToPath(mapFile.uri)), Buffer.from(map.data)) === 0, `the map in a file: ${map.width} × ${map.height}`);
const quads = regionsFromMap(map).map((q) => lineCrop(q.quad).sample);
const progress: number[] = [];
const whole = await recognizeText({ image, quads, onProgress: (p) => progress.push(p) });
check(whole.lines.length === quads.length && progress.at(-1) === 1 && progress.every((p, i) => i === 0 || p > progress[i - 1]!), `${quads.length} lines, ${progress.length} progress events`);
check(isDeepStrictEqual((await recognizeText({ image, quads })).lines, whole.lines), "the same result twice");
await fails("cancelled", "cancelled in the middle", () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), whole.ms.run / 4);
  return recognizeText({ image, quads, signal: stop.signal });
});
// The next call waits for the cancelled one: this shows how long that took to stop.
const next = await recognizeText({ image, quads: quads.slice(0, 1) });
check(next.ms.wait < whole.ms.run / 2, `the next call waited ${Math.round(next.ms.wait)} ms; a page takes ${Math.round(whole.ms.run)} ms`);

let status = await inferenceStatus();
check(status.models.join() === "ppocrv6-det,ppocrv6-rec" && status.pictures === 2 && status.lines > 0, JSON.stringify(status));
await module.lifecycle("memory");
status = await inferenceStatus();
check(status.models.length === 0 && status.pictures === 0, "a memory warning frees networks and pictures");
await detectText({ image });
await module.lifecycle("background");
check((await inferenceStatus()).models.length === 0, "leaving the app too");
await detectText({ image });
await releaseAll();
check((await inferenceStatus()).models.length === 0, "released");
await module.lifecycle("destroy");
await module.lifecycle("destroy");
console.log(wrong ? `${wrong} mistakes` : "all calls as expected");
module.stop();
process.exit(wrong ? 1 : 0);
