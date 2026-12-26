/**
 * Neural networks on the phone: ONNX Runtime behind the native module `modules/fs-inference`.
 *
 *   const map = await detectText({ image: uri });
 *   const { lines } = await recognizeText({ image: uri, quads });
 *   const { outputs } = await runModel({ id: "modnet", inputs: { input: { image: uri, side: 512 } }, outputs: { output: { as: "map" } } });
 *
 * Kotlin on Android, Swift on iPhones, with the same names, results and error codes. Without the
 * module (tests) `isAvailable` is false and every call fails with the code "unavailable"; the engine
 * page then runs the same networks with WASM.
 *
 * - Calls run one after the other on a thread of their own and use all fast cores.
 * - Networks stay loaded for two minutes after their last use and come back by themselves.
 * - Everything that goes in and comes out, apart from typed arrays, is plain JSON. With
 *   `file: true` results are plain JSON too, so calls can be served to the engine page.
 */
import type { LineTokens, OcrRuntime, PageSource, TextQuad } from "@freedomscan/ocr";
import { requireOptionalNativeModule } from "expo";

// ---------------------------------------------------------------------------
// Common
// ---------------------------------------------------------------------------

/**
 * - `input`: the arguments make no sense (a mistake in our code)
 * - `image`: the picture is missing or damaged
 * - `model`: the network is missing, damaged or not loaded
 * - `run`: the network cannot work with this input
 * - `memory`, `write`: the phone is full
 * - `cancelled`: by the signal, or because the app closes
 * - `unavailable`: no ONNX Runtime on this device
 */
export type InferenceErrorCode = "input" | "image" | "model" | "run" | "memory" | "write" | "cancelled" | "unavailable";

const CODES: ReadonlySet<string> = new Set<InferenceErrorCode>(["input", "image", "model", "run", "memory", "write", "cancelled", "unavailable"]);

export class InferenceError extends Error {
  readonly code: InferenceErrorCode;
  constructor(message: string, code: InferenceErrorCode) {
    super(message);
    this.name = "InferenceError";
    this.code = code;
  }
}

/**
 * A `file://` picture (JPEG, PNG, WebP, HEIC), turned upright by its EXIF data, or pixels: RGBA,
 * or one byte each (grey: masks, maps). Files are better: they are decoded natively and kept for
 * the next call, pixels are copied for every call.
 */
export type ImageSource = string | { width: number; height: number; data: Uint8Array | Uint8ClampedArray };

/** Pixels of the upright picture. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface JobOptions {
  signal?: AbortSignal;
}

/** Milliseconds: waiting for other calls, decoding the picture, loading the network, and the work itself. */
export interface JobTimes {
  wait: number;
  image: number;
  model: number;
  run: number;
}

export type TensorType = "float32" | "float16" | "float64" | "int64" | "int32" | "int16" | "int8" | "uint8" | "bool";

/** An input or output of a network. −1 = any size. */
export interface Port {
  name: string;
  type: TensorType;
  dims: number[];
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export interface LoadOptions {
  /** Threads that share one run. Default: the fast cores of the phone, at most 4. */
  threads?: number;
  /**
   * Default "cpu", which won every measurement so far. The others are for experiments: "nnapi" and
   * "webgpu" on Android, "coreml" on iPhones. They take over the layers they know, and may be slower
   * or fail to load. (XNNPACK is left out: it was no faster and crashed in the text recogniser.)
   */
  provider?: "cpu" | "nnapi" | "webgpu" | "coreml";
  /** Keep working memory between runs. Faster for small networks that run many times in a row, wasteful for large ones. */
  keepMemory?: boolean;
}

export interface ModelInfo {
  inputs: Port[];
  outputs: Port[];
  /** Time it took to load. */
  ms: number;
}

/**
 * Makes a network known under `id` and loads it. `source` is a `file://` URI, or
 * `asset:///models/x.onnx` for a file that comes with the app. The text recognition networks (`TEXT_DETECTOR`,
 * `TEXT_RECOGNIZER`) are part of the app and need no loading.
 */
export async function loadModel(id: string, source: string, options: LoadOptions = {}): Promise<ModelInfo> {
  return call((native) => native.load(id, source, defined(options)));
}

/** Forget a network and free its memory. Unknown ids are fine. */
export async function releaseModel(id: string): Promise<void> {
  await call((native) => native.release(id));
}

export async function releaseAll(): Promise<void> {
  await call((native) => native.release(null));
}

export interface InferenceStatus {
  cores: number;
  fastCores: number;
  /** Threads inside one network. */
  threads: number;
  /** Text lines that are read side by side. */
  lines: number;
  /** Networks and pictures that are in memory right now. */
  models: string[];
  pictures: number;
}

export async function inferenceStatus(): Promise<InferenceStatus> {
  return call((native) => native.status());
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

export const TEXT_DETECTOR = "ppocrv6-det";
export const TEXT_RECOGNIZER = "ppocrv6-rec";

export interface DetectTextOptions extends JobOptions {
  image: ImageSource;
  /** Longest side of the map; both sides become multiples of 32. Default 1280. */
  side?: number;
  model?: string;
}

interface MapSize {
  width: number;
  height: number;
  /** Picture px per map px. */
  scaleX: number;
  scaleY: number;
  ms: JobTimes;
}

/** Where text is: probability 0..255 per map pixel. Feed it to `regionsFromMap` of `@freedomscan/ocr`. */
export interface NativeTextMap extends MapSize {
  data: Uint8Array;
}

/** Same with the values in a file, one byte each. Read it soon: only the 16 newest files with numbers are kept. */
export interface TextMapFile extends MapSize {
  uri: string;
}

export async function detectText(options: DetectTextOptions & { file: true }): Promise<TextMapFile>;
export async function detectText(options: DetectTextOptions & { file?: false }): Promise<NativeTextMap>;
export async function detectText({ image, side = 1280, model = TEXT_DETECTOR, signal, file = false }: DetectTextOptions & { file?: boolean }): Promise<NativeTextMap | TextMapFile> {
  const buffers = new Buffers();
  const r = await job({ signal }, (native, id) => native.detect(id, model, buffers.image(image), buffers.list, side, file));
  const size: MapSize = { width: r.width, height: r.height, scaleX: r.imageWidth / r.width, scaleY: r.imageHeight / r.height, ms: r.ms };
  return r.uri !== undefined ? { uri: r.uri, ...size } : { data: r.data!, ...size };
}

export interface RecognizeTextOptions extends JobOptions {
  image: ImageSource;
  /**
   * The lines. Each is sampled exactly as given, with the first edge as its reading direction:
   * vertical text and turned pages need their corners rotated (`lineCrop` does that).
   */
  quads: readonly TextQuad[];
  /** Size of the page that `quads` refer to. Default: the size of the picture. */
  size?: { width: number; height: number };
  model?: string;
  /** Lines read side by side. Default: what suits the phone, which is also the most it will use. */
  threads?: number;
  /** 0..1 */
  onProgress?: (done: number) => void;
}

/** The tokens of every line, in the order of `quads`, blanks left out. `decodeCtc` of `@freedomscan/ocr` turns them into text. */
export async function recognizeText({ image, quads, size, model = TEXT_RECOGNIZER, threads, signal, onProgress }: RecognizeTextOptions): Promise<{ lines: LineTokens[]; ms: JobTimes }> {
  const buffers = new Buffers();
  const corners = new Float64Array(quads.length * 8);
  quads.forEach((quad, i) => quad.forEach((p, k) => corners.set([p.x, p.y], i * 8 + k * 2)));
  return job({ signal, onProgress }, (native, id) =>
    native.recognize(id, model, buffers.image(image), buffers.list, bytesOf(corners), defined({ width: size?.width, height: size?.height, threads, progress: onProgress !== undefined })),
  );
}

/**
 * The runtime for `createOcrEngine` of `@freedomscan/ocr`. Pages whose `ref` is a `file://` URI are
 * read from that file at full resolution; others from their pixels.
 */
export function nativeOcrRuntime(): OcrRuntime {
  const source = (page: PageSource): ImageSource => (typeof page.ref === "string" ? page.ref : page.pixels);
  const size = (page: PageSource) => ({ width: page.width ?? page.pixels.width, height: page.height ?? page.pixels.height });
  return {
    async detectText({ page, maxSide, signal }) {
      const map = await detectText({ image: source(page), side: maxSide, signal });
      const { width, height } = size(page);
      return { data: map.data, width: map.width, height: map.height, scaleX: width / map.width, scaleY: height / map.height };
    },
    async recognizeText({ page, quads, signal, onProgress }) {
      return (await recognizeText({ image: source(page), quads, size: size(page), signal, onProgress })).lines;
    },
  };
}

// ---------------------------------------------------------------------------
// Any network
// ---------------------------------------------------------------------------

export type TensorData = Float32Array | Float64Array | BigInt64Array | Int32Array | Int16Array | Int8Array | Uint8Array;

/**
 * Values as they are. A typed array says its type itself; a `Uint8Array` can hold the bytes of any
 * type and is read as the network expects it unless `dtype` is given. Large tensors can come from
 * a file with their bytes.
 */
export type TensorInput = { dims: readonly number[] } & ({ data: TensorData; dtype?: TensorType } | { data: readonly number[]; dtype: TensorType } | { uri: string; dtype?: TensorType });

/** A picture, cut, scaled and normalised natively. */
export interface ImageInput {
  image: ImageSource;
  /** Part of the picture; it may stick out (edges are repeated). Default: all of it. */
  crop?: Rect;
  /** Size of the network's input. Default: what the network declares, else (for a mask) the size of the first picture. */
  width?: number;
  height?: number;
  /** Instead of `width` and `height`: longest side, never enlarged, both sides rounded to `multiple` (default 32). */
  side?: number;
  multiple?: number;
  /** "stretch" (default) fills the input. "contain" keeps the proportions and fills the rest, right or below, with grey `pad` (0..255, default 0). */
  fit?: "stretch" | "contain";
  pad?: number;
  /** "gray" is brightness, "alpha" is opacity (a mask drawn on a transparent canvas). Default "rgb". */
  order?: "rgb" | "bgr" | "gray" | "alpha";
  /** Default: as the network declares it. */
  layout?: "nchw" | "nhwc";
  dtype?: "float32" | "float16" | "uint8";
  /** Network value = (byte × scale − mean) / std. Defaults: scale 1/255 (1 for uint8), mean 0, std 1; one number or one per channel. */
  scale?: number;
  mean?: number | readonly number[];
  std?: number | readonly number[];
  /** Hard masks: bytes from here up count as 255, all others as 0. */
  threshold?: number;
}

interface ValueRange {
  /** Values that become black and white. Default [0, 1], or [0, 255] for uint8. */
  range?: readonly [number, number];
  /** Default: guessed from the shape. */
  layout?: "nchw" | "nhwc";
  /** Size of the result. Default: as the network gives it. */
  width?: number;
  height?: number;
}

/** The numbers, unchanged. Half floats come back as float32. */
export interface RawOutput {
  as: "raw";
  /** Write them to a file (its `uri` can be the input of the next network). Only the 16 newest are kept. */
  file?: boolean;
}

/** One channel as 0..255: masks, mattes, probabilities. */
export interface MapOutput extends ValueRange {
  as: "map";
  /** The network returns logits. */
  sigmoid?: boolean;
  /** Smallest value black, largest white, for networks without a fixed range. */
  stretch?: boolean;
  file?: boolean;
}

/** A picture file in the cache folder. Move it to keep it: it is deleted after a day. */
export interface ImageOutput extends ValueRange {
  as: "image";
  /** Default "jpeg". */
  format?: "jpeg" | "png";
  /** JPEG quality, 1..100. Default 92. */
  quality?: number;
  order?: "rgb" | "bgr";
  /**
   * Put the result back into the picture it was cut from, at that picture's size. With a mask only
   * where the mask is set, with a soft edge of `feather` px around it (default 0).
   */
  paste?: true | { mask: ImageSource; order?: "gray" | "alpha"; feather?: number };
}

export type OutputSpec = RawOutput | MapOutput | ImageOutput;

export interface TensorResult {
  type: TensorType;
  dims: number[];
  data: TensorData;
}
export interface MapResult {
  width: number;
  height: number;
  data: Uint8Array;
}
export interface FileResult {
  uri: string;
}
export interface ImageResult extends FileResult {
  width: number;
  height: number;
}

export type OutputOf<S extends OutputSpec> = S extends { as: "image" }
  ? ImageResult
  : S extends { as: "map"; file: true }
    ? Omit<MapResult, "data"> & FileResult
    : S extends { as: "map" }
      ? MapResult
      : S extends { file: true }
        ? Omit<TensorResult, "data"> & FileResult
        : TensorResult;

/** Where the network looked. Picture position = `x` + input position × `scaleX`; `width` and `height` are the picture's. */
export interface ImageView {
  width: number;
  height: number;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

export interface RunOptions<O extends Record<string, OutputSpec> = Record<string, OutputSpec>> extends JobOptions {
  id: string;
  /** By the names the network uses. The first picture is the one that tiles and `paste` refer to. */
  inputs: Record<string, TensorInput | ImageInput>;
  outputs: O;
  /**
   * Work through the picture in tiles of the input's size that share `overlap` px (default 32) and
   * are blended into one result. Further pictures (masks) are cut the same way. `zoom` = network px
   * per picture px (default 1). Tiles that a `paste` mask does not touch are skipped.
   */
  tiles?: { overlap?: number; zoom?: number };
  /** 0..1, for tiles. */
  onProgress?: (done: number) => void;
}

export interface RunResult<O extends Record<string, OutputSpec>> {
  outputs: { [K in keyof O]: OutputOf<O[K]> };
  /** For the picture inputs, by name: maps results back to the picture. */
  views: Record<string, ImageView>;
  ms: JobTimes;
}

/** Runs a network that was loaded with `loadModel`. */
export async function runModel<const O extends Record<string, OutputSpec>>({ id, inputs, outputs, tiles, signal, onProgress }: RunOptions<O>): Promise<RunResult<O>> {
  const buffers = new Buffers();
  const names = Object.keys(outputs);
  const spec: NativeRun = {
    inputs: Object.entries(inputs).map(([name, input]) => ("image" in input ? imageInput(name, input, buffers) : tensorInput(name, input, buffers))),
    outputs: names.map((name) => output(name, outputs[name]!, buffers)),
    ...(tiles ? { tiles: defined(tiles) } : {}),
  };
  const pictures = Object.entries(inputs).filter(([, input]) => "image" in input);
  const r = await job({ signal, onProgress }, (native, n) => native.run(n, id, spec, buffers.list, onProgress !== undefined));
  return {
    outputs: Object.fromEntries(names.map((name, i) => [name, result(r.outputs[i]!)])) as RunResult<O>["outputs"],
    views: Object.fromEntries(pictures.map(([name], i) => [name, r.views[i]!])),
    ms: r.ms,
  };
}

// ---------------------------------------------------------------------------
// Bridge
// ---------------------------------------------------------------------------

interface NativeImage {
  uri?: string;
  /** Index into the call's buffers. */
  pixels?: number;
  width?: number;
  height?: number;
}

interface NativeRun {
  inputs: object[];
  outputs: object[];
  tiles?: { overlap?: number; zoom?: number };
}

type NativeOutput = { width?: number; height?: number; type?: TensorType; dims?: number[]; data?: Uint8Array; uri?: string };

/** `FsInferenceModule.kt` and `FsInferenceModule.swift` */
interface NativeInference {
  cancel(job: number): void;
  load(id: string, source: string, options: LoadOptions): Promise<ModelInfo>;
  release(id: string | null): Promise<void>;
  status(): Promise<InferenceStatus>;
  detect(job: number, model: string, image: NativeImage, buffers: Uint8Array[], side: number, file: boolean): Promise<{ width: number; height: number; imageWidth: number; imageHeight: number; data?: Uint8Array; uri?: string; ms: JobTimes }>;
  recognize(job: number, model: string, image: NativeImage, buffers: Uint8Array[], quads: Uint8Array, options: object): Promise<{ lines: LineTokens[]; ms: JobTimes }>;
  run(job: number, model: string, spec: NativeRun, buffers: Uint8Array[], progress: boolean): Promise<{ outputs: NativeOutput[]; views: ImageView[]; ms: JobTimes }>;
  addListener(event: "progress", listener: (e: { job: number; done: number }) => void): unknown;
}

const inference = requireOptionalNativeModule<NativeInference>("FsInference");

/** False where the app was built without the module, and in tests: use the WASM runtime there. */
export const isAvailable: boolean = inference !== null;

let lastJob = 0;
const listeners = new Map<number, (done: number) => void>();
let listening = false;

function toError(e: unknown): InferenceError {
  if (e instanceof InferenceError) return e;
  const { code, message } = e as { code?: string; message?: string };
  // Anything else comes from Expo, which could not convert an argument.
  return new InferenceError(message ?? String(e), code && CODES.has(code) ? (code as InferenceErrorCode) : "input");
}

async function call<T>(start: (native: NativeInference) => Promise<T>): Promise<T> {
  if (!inference) throw new InferenceError("This device has no native inference", "unavailable");
  try {
    return await start(inference);
  } catch (e) {
    throw toError(e);
  }
}

/** A call that can be cancelled. It fails at once when the signal fires; the native side stops within one layer. */
async function job<T>({ signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number) => void }, start: (native: NativeInference, id: number) => Promise<T>): Promise<T> {
  if (signal?.aborted) throw new InferenceError("cancelled", "cancelled");
  return call((native) => {
    const id = ++lastJob;
    if (onProgress) {
      listeners.set(id, onProgress);
      if (!listening) {
        listening = true;
        native.addListener("progress", (e) => listeners.get(e.job)?.(e.done));
      }
    }
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        native.cancel(id);
        end();
        reject(new InferenceError("cancelled", "cancelled"));
      };
      const end = () => {
        listeners.delete(id);
        signal?.removeEventListener("abort", abort);
      };
      signal?.addEventListener("abort", abort);
      start(native, id).then(resolve, reject).finally(end);
    });
  });
}

const bytesOf = (a: ArrayBufferView): Uint8Array => (a instanceof Uint8Array ? a : new Uint8Array(a.buffer as ArrayBuffer, a.byteOffset, a.byteLength));

/** Typed arrays of one call. They cross the bridge as a list; the rest of the call names them by index. */
class Buffers {
  readonly list: Uint8Array[] = [];
  add(data: ArrayBufferView): number {
    return this.list.push(bytesOf(data)) - 1;
  }
  image(source: ImageSource): NativeImage {
    return typeof source === "string" ? { uri: source } : { pixels: this.add(source.data), width: source.width, height: source.height };
  }
}

const ARRAYS = { float32: Float32Array, float64: Float64Array, int64: BigInt64Array, int32: Int32Array, int16: Int16Array, int8: Int8Array, uint8: Uint8Array, bool: Uint8Array } as const;

function tensorInput(name: string, input: TensorInput, buffers: Buffers): object {
  const base = { name, dims: [...input.dims] };
  if ("uri" in input) return defined({ ...base, uri: input.uri, dtype: input.dtype });
  if (ArrayBuffer.isView(input.data)) {
    const data = input.data;
    // A `Uint8Array` says nothing: it may hold the bytes of any type.
    const own = data instanceof Uint8Array ? undefined : (Object.keys(ARRAYS) as (keyof typeof ARRAYS)[]).find((t) => data instanceof ARRAYS[t]);
    return defined({ ...base, data: buffers.add(data), dtype: input.dtype ?? own });
  }
  const dtype = input.dtype!;
  if (dtype === "float16") throw new InferenceError(`The input "${name}" needs the bytes of its half floats`, "input");
  const values = input.data as readonly number[];
  const data = dtype === "int64" ? BigInt64Array.from(values, (v) => BigInt(v)) : ARRAYS[dtype].from(values);
  return { ...base, data: buffers.add(data), dtype };
}

const perChannel = (v: number | readonly number[] | undefined): number[] => (v === undefined ? [] : typeof v === "number" ? [v] : [...v]);

function imageInput(name: string, { image, fit, mean, std, ...rest }: ImageInput, buffers: Buffers): object {
  return defined({ name, ...rest, image: buffers.image(image), contain: fit === "contain", mean: perChannel(mean), std: perChannel(std) });
}

function output(name: string, spec: OutputSpec, buffers: Buffers): object {
  if (spec.as === "raw") return defined({ name, kind: "raw", file: spec.file });
  const { layout, width, height, range } = spec;
  const base = { name, kind: spec.as, layout, width, height, low: range?.[0], high: range?.[1] };
  if (spec.as === "map") return defined({ ...base, sigmoid: spec.sigmoid, stretch: spec.stretch, file: spec.file });
  const { format, quality, order, paste } = spec;
  return defined({
    ...base,
    png: format === "png",
    quality,
    bgr: order === "bgr",
    paste: paste === true ? {} : paste && defined({ mask: buffers.image(paste.mask), order: paste.order, feather: paste.feather }),
  });
}

/** The native sides have their own defaults for what is left out, but Kotlin not for `undefined`. */
const defined = (o: object): object => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function result(r: NativeOutput): object {
  if (r.type === undefined || !r.data) return r;
  const type = r.type === "float16" ? "float32" : r.type;
  const values = ARRAYS[type];
  // Numbers can only be read from memory at a multiple of their size.
  const { buffer, byteOffset, byteLength } = r.data.byteOffset % values.BYTES_PER_ELEMENT === 0 ? r.data : r.data.slice();
  return { ...r, data: new values(buffer as ArrayBuffer, byteOffset, byteLength / values.BYTES_PER_ELEMENT) };
}
