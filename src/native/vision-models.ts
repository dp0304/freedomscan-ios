/**
 * The networks of `@freedomscan/vision` on this phone. Finding faces and telling handwriting from
 * print are a part of the app; cutting out hair and clearing up photos are downloaded when somebody
 * asks for them. Importing this file puts them into `vision()` and into the list of offline models,
 * and lets the engine ask about handwriting.
 */
import { CLEAR_VERSION, clearGraph } from "@freedomscan/vision/clear";
import { findFaces, personArea, rivals, type Face, type FacePoint, type FoundFaces } from "@freedomscan/vision/faces";
import { cleanGraph, GRAPHS_VERSION, trimapGraph } from "@freedomscan/vision/graphs";
import { HANDWRITING_INPUT, HANDWRITING_OUTPUT } from "@freedomscan/vision/handwriting";
import { CLEAR, PORTRAIT } from "@freedomscan/vision/models";
import { cutOut } from "@freedomscan/vision/portrait";
import type { NetId, VisionRuntime } from "@freedomscan/vision/types";
import { upscale as enlarge } from "@freedomscan/vision/upscale";
import { File, Paths } from "expo-file-system";
import type { FacePoints } from "../lib/pictures/head.ts";
import { appFile } from "./app-files.ts";
import { engine } from "./engine/index.ts";
import { InferenceError, inferenceStatus, isAvailable, loadModel, releaseModel, runModel, type OutputSpec, type RunOptions } from "./inference.ts";
import { filePack, offlineModels, packUri } from "./models.ts";
import { setVision, type Matte, type Vision } from "./vision.ts";

export const PORTRAIT_PACK = "portrait";
export const CLEAR_PACK = "clear";

/** What our own code writes is written again at every start, and when somebody has cleared the cache. */
const written = new Map<string, Promise<unknown>>();
async function write(name: string, make: () => Uint8Array<ArrayBuffer> | Promise<Uint8Array<ArrayBuffer>>, folder = Paths.cache): Promise<string> {
  const f = new File(folder, name);
  const known = written.get(f.uri);
  if (known && f.exists) await known;
  else {
    const work = (async () => {
      const bytes = await make();
      if (!f.exists) f.create();
      await f.write(bytes);
    })();
    written.set(f.uri, work);
    work.catch(() => written.delete(f.uri));
    await work;
  }
  return f.uri;
}
const downloaded = (pack: string, name: string): string => {
  const uri = packUri(pack, name);
  if (!uri) throw new InferenceError(`${name} is not on this phone`, "model");
  return uri;
};

/** The 8-bit graph takes its weights from the downloaded file, so it lies next to it, and goes when that is deleted. */
function clear(): Promise<string> {
  const net = new File(downloaded(CLEAR_PACK, CLEAR.name));
  return write(`clear-${CLEAR_VERSION}.onnx`, async () => clearGraph(await net.bytes(), CLEAR.name), net.parentDirectory);
}

const SOURCES: Partial<Record<NetId, () => string | Promise<string>>> = {
  faces: () => appFile(require("../../assets/models/yunet.onnx") as number),
  handwriting: () => appFile(require("../../assets/models/handwriting.onnx") as number),
  person: () => downloaded(PORTRAIT_PACK, PORTRAIT.person.name),
  hair: () => downloaded(PORTRAIT_PACK, PORTRAIT.hair.name),
  clear,
  trimap: () => write(`vision-trimap-${GRAPHS_VERSION}.onnx`, trimapGraph),
  clean: () => write(`vision-clean-${GRAPHS_VERSION}.onnx`, cleanGraph),
};
const idOf = (net: NetId): string => `vision-${net}`;

const runtime: VisionRuntime = {
  async run(job) {
    const source = SOURCES[job.net];
    if (!source) throw new InferenceError(`There is no network for "${job.net}"`, "model");
    // Costs nothing while it is loaded. Photos are cleared up in many pieces: with the working memory kept, that takes half the time.
    await loadModel(idOf(job.net), await source(), { keepMemory: job.net === "clear" });
    const { net, ...rest } = job;
    return (await runModel({ id: idOf(net), ...rest } as RunOptions<Record<string, OutputSpec>>)) as never;
  },
};

/** Position and outline are asked for at the same time; the faces are looked for once. */
let last: { uri: string; found: Promise<FoundFaces> } | null = null;
function look(uri: string): Promise<FoundFaces> {
  if (last?.uri === uri) return last.found;
  const found = findFaces(runtime, uri);
  const mine = { uri, found };
  last = mine;
  found.catch(() => {
    if (last === mine) last = null;
  });
  return found;
}

async function face(uri: string): Promise<FacePoints | null> {
  const { faces, width, height } = await look(uri);
  const f = faces[0];
  if (!f) return null;
  const at = (p: FacePoint) => ({ x: p.x / width, y: p.y / height });
  const [a, b]: Face["mouth"] = f.mouth;
  return { eyes: [at(f.eyes[0]), at(f.eyes[1])], mouth: at({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), chin: at(f.chin), others: rivals(faces), area: personArea(f, { width, height }) };
}

async function matte(uri: string, signal?: AbortSignal): Promise<Matte | null> {
  const [{ faces, width, height }, phone] = await Promise.all([look(uri), inferenceStatus()]);
  try {
    // Phones that read no more than two lines at once have little memory.
    const r = await cutOut(runtime, { image: uri, width, height, face: faces[0], pixels: phone.lines <= 2 ? 250_000 : undefined, signal });
    return r && { uri: r.mask.uri, person: r.person.uri };
  } finally {
    // The largest network by far, and the next photo is a while away.
    void releaseModel(idOf("hair")).catch(() => undefined);
  }
}

const upscale: Vision["upscale"] = ({ uri, width, height }, o) => enlarge(runtime, { image: uri, width, height, ...o });

const discard = (uri: string): void => {
  const file = new File(uri);
  if (file.exists) file.delete();
};
/** The last answers and what was asked: 6 MB each. One that belongs to no page may still be being read. */
const answers: { key?: string; uri: string; ink: string; width: number; height: number }[] = [];

/** `engine/src/writing.ts` asks. Null: nothing is known about this page yet. */
engine.handle("infer.handwriting.known", async (p) => {
  const { key } = p as { key: string };
  return answers.find((a) => a.key === key) ?? null;
});

/** Null: no networks here. */
engine.handle("infer.handwriting", async (p) => {
  const { uri, dims, width, height, key } = p as { uri: string; dims: number[]; width: number; height: number; key?: string };
  try {
    if (!isAvailable) {
      discard(uri);
      return null;
    }
    const { outputs } = await runtime.run({
      net: "handwriting",
      inputs: { [HANDWRITING_INPUT]: { dims, dtype: "uint8", uri } },
      outputs: { [HANDWRITING_OUTPUT]: { as: "raw", file: true } },
    });
    const answer = (outputs[HANDWRITING_OUTPUT] as { uri: string }).uri;
    answers.push({ key, uri: answer, ink: uri, width, height });
    if (answers.length > 6) for (const old of answers.splice(0, 1)) [old.uri, old.ink].forEach(discard);
    return { uri: answer };
  } catch (e) {
    discard(uri);
    throw e;
  }
});

if (isAvailable) {
  offlineModels.register(
    filePack({ id: PORTRAIT_PACK, group: "pictures", label: "pi.model.portrait", desc: "pi.model.portrait.d", files: [PORTRAIT.person, PORTRAIT.hair] }),
    filePack({ id: CLEAR_PACK, group: "pictures", label: "pi.model.clear", desc: "pi.model.clear.d", files: [CLEAR] }),
  );
  const ready = (id: string): boolean => offlineModels.state(id).kind === "ready";
  const follow = () => setVision({ face, matte: ready(PORTRAIT_PACK) ? matte : undefined, upscale: ready(CLEAR_PACK) ? upscale : undefined });
  follow();
  offlineModels.subscribe(follow);
}
