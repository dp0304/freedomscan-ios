import type { TextQuad } from "@freedomscan/ocr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { detectText, InferenceError, isAvailable, loadModel, nativeOcrRuntime, recognizeText, runModel } from "../../../src/native/inference.ts";

/** Plays FsInferenceModule.kt and .swift. */
const native = vi.hoisted(() => ({
  installed: true,
  progress: (_: { job: number; done: number }) => {},
  cancel: vi.fn(),
  load: vi.fn(),
  detect: vi.fn(),
  recognize: vi.fn(),
  run: vi.fn(),
  addListener: vi.fn((_: string, f: (e: { job: number; done: number }) => void) => void (native.progress = f)),
}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => (native.installed ? native : null) }));

const ms = { wait: 0, image: 1, model: 2, run: 3 };
const quad: TextQuad = [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }, { x: 7, y: 8.5 }];
const code = (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => (e instanceof InferenceError ? e.code : e));

beforeEach(() => {
  for (const f of [native.cancel, native.load, native.detect, native.recognize, native.run]) f.mockReset();
  native.detect.mockResolvedValue({ width: 896, height: 1280, imageWidth: 1792, imageHeight: 2400, data: new Uint8Array(4), ms });
  native.recognize.mockResolvedValue({ lines: [], ms });
  native.run.mockResolvedValue({ outputs: [], views: [], ms });
});

describe("text", () => {
  it("finds text in a file and gives the scale back to the picture", async () => {
    const map = await detectText({ image: "file:///a.jpg" });
    expect(native.detect.mock.lastCall!.slice(1)).toEqual(["ppocrv6-det", { uri: "file:///a.jpg" }, [], 1280, false]);
    expect(map).toMatchObject({ width: 896, height: 1280, scaleX: 2, scaleY: 1.875 });
  });

  it("sends the corners as doubles, eight per line", async () => {
    await recognizeText({ image: "file:///a.jpg", quads: [quad, quad], size: { width: 10, height: 20 } });
    const [, model, , , corners, options] = native.recognize.mock.lastCall!;
    expect(model).toBe("ppocrv6-rec");
    expect([...new Float64Array((corners as Uint8Array).buffer)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8.5, 1, 2, 3, 4, 5, 6, 7, 8.5]);
    expect(options).toEqual({ width: 10, height: 20, progress: false });
  });

  it("serves the engine of packages/ocr: the page from its file, crops from their pixels", async () => {
    const runtime = nativeOcrRuntime();
    const pixels = { width: 8, height: 4, data: new Uint8ClampedArray(128) };
    const map = await runtime.detectText({ page: { ref: "file:///p.jpg", width: 1792, height: 2560, pixels }, maxSide: 960 });
    expect(native.detect.mock.lastCall!.slice(2, 5)).toEqual([{ uri: "file:///p.jpg" }, [], 960]);
    expect([map.scaleX, map.scaleY]).toEqual([2, 2]); // of the page the engine knows, not of the file
    await runtime.recognizeText({ page: { pixels }, quads: [quad] });
    const [, , image, buffers, , options] = native.recognize.mock.lastCall!;
    expect(image).toEqual({ pixels: 0, width: 8, height: 4 });
    expect((buffers as Uint8Array[])[0]).toHaveLength(128);
    expect(options).toMatchObject({ width: 8, height: 4 });
  });
});

describe("jobs", () => {
  it("reports progress to the call it belongs to", async () => {
    const seen: string[] = [];
    let finish = (_: unknown) => {};
    native.recognize.mockImplementation(() => new Promise((r) => (finish = r)));
    const call = recognizeText({ image: "a", quads: [], onProgress: (p) => seen.push(`first ${p}`) });
    const id = native.recognize.mock.lastCall![0] as number;
    native.progress({ job: id, done: 0.5 });
    native.progress({ job: id + 1, done: 0.7 });
    finish({ lines: [], ms });
    await call;
    native.progress({ job: id, done: 1 });
    expect(seen).toEqual(["first 0.5"]);
  });

  it("stops the native job when the signal fires, and does not wait for it", async () => {
    native.detect.mockImplementation(() => new Promise(() => {}));
    const stop = new AbortController();
    const call = code(detectText({ image: "a", signal: stop.signal }));
    stop.abort();
    expect(await call).toBe("cancelled");
    expect(native.cancel).toHaveBeenCalledExactlyOnceWith(native.detect.mock.lastCall![0]);
    native.detect.mockClear();
    expect(await code(detectText({ image: "a", signal: stop.signal }))).toBe("cancelled");
    expect(native.detect).not.toHaveBeenCalled();
  });

  it("keeps the codes of native errors; what Expo rejects is a wrong argument", async () => {
    native.load.mockRejectedValueOnce(Object.assign(new Error("gone"), { code: "model" }));
    expect(await code(loadModel("a", "b"))).toBe("model");
    native.load.mockRejectedValueOnce(Object.assign(new Error("Cannot convert"), { code: "ERR_ARGUMENT_CAST" }));
    expect(await code(loadModel("a", "b"))).toBe("input");
  });

  it("is unavailable without the native module", async () => {
    expect(isAvailable).toBe(true);
    native.installed = false;
    vi.resetModules();
    const ios = await import("../../../src/native/inference.ts");
    native.installed = true;
    expect(ios.isAvailable).toBe(false);
    await expect(ios.detectText({ image: "a" })).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("runModel", () => {
  it("describes pictures and results in plain JSON, with typed arrays on the side", async () => {
    const mask = { width: 2, height: 1, data: new Uint8Array([0, 255]) };
    const saved = { width: 9, height: 9, uri: "file:///out.png" };
    const found = { width: 1, height: 1, data: new Uint8Array(1) };
    native.run.mockResolvedValue({ outputs: [saved, found], views: [{ width: 9 }, { width: 2 }], ms });
    const r = await runModel({
      id: "lama",
      inputs: { image: { image: "file:///a.jpg", width: 512, height: 512, fit: "contain", mean: 0.5, std: [1, 2, 3] }, mask: { image: mask, order: "gray", threshold: 128 } },
      outputs: { out: { as: "image", format: "png", range: [-1, 1], paste: { mask, feather: 8 } }, map: { as: "map", sigmoid: true } },
      tiles: { overlap: 64 },
    });
    const [, id, spec, buffers, progress] = native.run.mock.lastCall!;
    expect(id).toBe("lama");
    expect(spec).toEqual({
      inputs: [
        { name: "image", image: { uri: "file:///a.jpg" }, width: 512, height: 512, contain: true, mean: [0.5], std: [1, 2, 3] },
        { name: "mask", image: { pixels: 0, width: 2, height: 1 }, order: "gray", threshold: 128, contain: false, mean: [], std: [] },
      ],
      outputs: [
        { name: "out", kind: "image", low: -1, high: 1, png: true, bgr: false, paste: { mask: { pixels: 1, width: 2, height: 1 }, feather: 8 } },
        { name: "map", kind: "map", sigmoid: true },
      ],
      tiles: { overlap: 64 },
    });
    expect(JSON.parse(JSON.stringify(spec))).toStrictEqual(spec); // no `undefined`: Kotlin would not use its defaults
    expect(buffers).toEqual([mask.data, mask.data]);
    expect(progress).toBe(false);
    expect(r.outputs).toEqual({ out: saved, map: found });
    expect(r.views).toEqual({ image: { width: 9 }, mask: { width: 2 } });
  });

  it("sends and returns numbers with their type", async () => {
    // Two floats, at an address that is no multiple of four.
    const bytes = new Uint8Array(9);
    bytes.set(new Uint8Array(Float32Array.of(1.5, -2).buffer), 1);
    native.run.mockResolvedValue({ outputs: [{ type: "float32", dims: [2], data: bytes.subarray(1) }, { type: "int64", dims: [1], uri: "file:///x.bin" }], views: [], ms });
    const { outputs } = await runModel({ id: "m", inputs: { ids: { data: [1, 2], dims: [1, 2], dtype: "int64" }, x: { data: Float32Array.of(1), dims: [1] }, y: { data: new Uint8Array(8), dims: [2] } }, outputs: { a: { as: "raw" }, b: { as: "raw", file: true } } });
    const [, , spec, buffers] = native.run.mock.lastCall! as [number, string, { inputs: object[] }, Uint8Array[]];
    expect(spec.inputs).toEqual([{ name: "ids", dims: [1, 2], data: 0, dtype: "int64" }, { name: "x", dims: [1], data: 1, dtype: "float32" }, { name: "y", dims: [2], data: 2 }]);
    expect([...new BigInt64Array(buffers[0]!.buffer as ArrayBuffer)]).toEqual([1n, 2n]);
    expect(outputs.a.data).toEqual(Float32Array.of(1.5, -2));
    expect(outputs.b.uri).toBe("file:///x.bin");
  });
});
