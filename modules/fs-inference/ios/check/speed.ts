/**
 * How long a page takes, and how much memory: with 1 to 4 threads for finding text, and 1 to 8 lines
 * read side by side. Every number is the best of three; the computer should be idle.
 *
 *   node ios/check/speed.ts <program from run.sh> <picture> [coreml]
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startModule } from "./expo/host.ts";
import { regionsFromMap } from "../../../../freedomscan/packages/ocr/src/detect.ts";
import { lineCrop } from "../../../../freedomscan/packages/ocr/src/recognize.ts";

const [program, picture, provider] = process.argv.slice(2);
if (!program || !picture) throw new Error("usage: node speed.ts <program> <picture> [coreml]");
const image = pathToFileURL(path.resolve(picture)).href;
const first = startModule(program, "FsInference");
const { detectText, inferenceStatus, loadModel, recognizeText, releaseAll } = await import("../../../../src/native/inference.ts");

const best = async (work: () => Promise<{ ms: { run: number } }>): Promise<number> => {
  let least = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i++) least = Math.min(least, (await work()).ms.run);
  return Math.round(least);
};
const table = async (values: number[], work: (n: number) => Promise<number>) => {
  const row: string[] = [];
  for (const n of values) row.push(`${n}: ${await work(n)}`);
  return row.join("  ");
};

const start = await first.memory();
const map = await detectText({ image });
const found = await first.memory();
const quads = regionsFromMap(map).map((r) => lineCrop(r.quad).sample);
const read = await recognizeText({ image, quads });
const end = await first.memory();
console.log(`${quads.length} lines, map ${map.width} × ${map.height}; ${JSON.stringify(await inferenceStatus())}`);
console.log(`first page, ms: decode ${Math.round(map.ms.image)}, load ${Math.round(map.ms.model)} + ${Math.round(read.ms.model)}, find ${Math.round(map.ms.run)}, read ${Math.round(read.ms.run)}`);
await first.lifecycle("memory");
await inferenceStatus();
const freed = await first.memory();
console.log(`memory, MB: ${Math.round(start.now)} at the start, at most ${Math.round(found.peak)} while finding and ${Math.round(end.peak)} in all, ${Math.round(freed.now)} after a memory warning`);

console.log("find, ms by threads:       ", await table([1, 2, 3, 4, 6], async (threads) => {
  await loadModel("find", "asset:///models/ppocrv6-det.onnx", { threads });
  return best(() => detectText({ image, model: "find" }));
}));
console.log("read, ms by lines at once: ", await table([1, 2, 3, 4, 6, 8], (threads) => best(() => recognizeText({ image, quads, threads }))));
if (provider === "coreml") {
  for (const [name, source] of [["find", "ppocrv6-det"], ["read", "ppocrv6-rec"]] as const) {
    try {
      const { ms } = await loadModel(`${name}-coreml`, `asset:///models/${source}.onnx`, { provider, threads: 1 });
      const run = name === "find" ? () => detectText({ image, model: "find-coreml" }) : () => recognizeText({ image, quads, model: "read-coreml", threads: 1 });
      const t = await run();
      console.log(`${name} with Core ML: load ${Math.round(ms)} ms, first ${Math.round(t.ms.run)} ms, then ${await best(run)} ms; at most ${Math.round((await first.memory()).peak)} MB`);
    } catch (e) {
      console.log(`${name} with Core ML: ${(e as Error).message.slice(0, 300)}`);
    }
  }
}
await releaseAll();
first.stop();
