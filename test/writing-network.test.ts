/** Handwriting by the network: one opinion per page, for the preview, the stored page and 去除手寫. */
import { HANDWRITING_SIDE } from "@freedomscan/vision/handwriting";
import type { HandwritingSegmentation, RgbaImage } from "@freedomscan/imaging";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INK_KINDS, sortInk } from "../src/lib/pictures/ink-kinds.ts";
import { CaptureCore, type PixelIo } from "../src/lib/pipeline/capture-core.ts";
import { DEFAULT_SESSION_OPTIONS } from "../src/lib/session.ts";

// whole pages, on a machine that may be busy with other things
vi.setConfig({ testTimeout: 60_000 });

const [W, H] = [900, 1260];
type Box = [x: number, y: number, w: number, h: number];
/** Printed lines, and black answers on the lines between them: 12 px high letters, 3 px strokes. */
const PRINT: Box[] = Array.from({ length: 8 }, (_, r) => Array.from({ length: 32 }, (_, c): Box[] => [[90 + c * 22, 120 + r * 130, 3, 16], [93 + c * 22, 120 + r * 130, 10, 3], [93 + c * 22, 133 + r * 130, 10, 3]]).flat()).flat();
const PEN: Box[] = Array.from({ length: 8 }, (_, r) => Array.from({ length: 12 }, (_, c): Box[] => [[120 + c * 34, 170 + r * 130, 3, 24], [120 + c * 34, 180 + r * 130, 18, 3]]).flat()).flat();

function sheet(): RgbaImage {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let i = 0; i < W * H; i++) data.set([238, 234, 224], i * 4);
  for (const [x, y, w, h] of [...PRINT, ...PEN]) for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) data.set([38, 38, 40], (v * W + u) * 4);
  return { width: W, height: H, data };
}

/** Knows which strokes are the pen's, at whatever size it is asked. */
function knows(page: { width: number; height: number }): HandwritingSegmentation {
  const { width, height } = page;
  const [kx, ky] = [width / W, height / H];
  const planes = [new Uint8Array(width * height), new Uint8Array(width * height)] as const;
  [PEN, PRINT].forEach((boxes, k) => {
    for (const [x, y, w, h] of boxes) for (let v = Math.max(0, Math.floor(y * ky) - 1); v <= Math.min(height - 1, Math.ceil((y + h) * ky)); v++) for (let u = Math.max(0, Math.floor(x * kx) - 1); u <= Math.min(width - 1, Math.ceil((x + w) * kx)); u++) planes[k as 0 | 1][v * width + u] = 235;
  });
  return { width, height, handwriting: planes[0], print: planes[1] };
}

const at = (img: RgbaImage, [x, y, w, h]: Box): number => img.data[(Math.min(img.height - 1, Math.round(((y + h / 2) / H) * img.height)) * img.width + Math.round(((x + w / 2) / W) * img.width)) * 4 + 1] as number;
const mean = (img: RgbaImage, boxes: Box[]): number => boxes.reduce((s, b) => s + at(img, b), 0) / boxes.length;

describe("one opinion per page", () => {
  const saved = new Map<string, RgbaImage>();
  const writing = vi.fn<NonNullable<PixelIo["writing"]>>();
  const io = (): PixelIo => ({
    load: async () => ({ image: sheet(), width: W, height: H }),
    region: async (_uri, r) => {
      const [x0, y0, w, h] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
      const from = sheet();
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) data.set(from.data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
      return { width: w, height: h, data };
    },
    save: async (img, name) => (saved.set(name, img), name),
    writing,
    pause: async () => {},
  });
  const last = (uri: string | null | undefined): RgbaImage => saved.get(uri as string) as RgbaImage;
  beforeEach(() => {
    saved.clear();
    writing.mockReset();
  });
  const live = { quad: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as never, confidence: 0.99 };

  it("takes black answers off an exam, in the preview and on the stored page, and asks once", async () => {
    writing.mockImplementation(async (_key, page) => knows(await page()));
    const core = new CaptureCore(io());
    const options = { ...DEFAULT_SESSION_OPTIONS, handwriting: "all" as const };
    const [page] = await core.capture({ uri: "photo", live }, "exam_paper", options);
    expect(page!.status).toBe("ready");
    expect(page!.found).toMatchObject({ network: true, blackLeft: false });
    const [full] = await core.renderFull("exam_paper", options, [page!]);
    for (const uri of [page!.blankUri, full!.full!.blank!.uri]) {
      expect(mean(last(uri), PEN), String(uri)).toBeGreaterThan(225);
      expect(mean(last(uri), PRINT), String(uri)).toBeLessThan(140);
    }
    // the paper as it was taken still has them
    expect(mean(last(full!.full!.uri), PEN)).toBeLessThan(140);
    expect(writing).toHaveBeenCalledTimes(1);
    // stored pages are made by the other engine, which has to ask about the same page
    await new CaptureCore(io()).renderFull("exam_paper", options, [page!]);
    expect(writing).toHaveBeenCalledTimes(2);
    expect(writing.mock.calls[1]![0]).toBe(writing.mock.calls[0]![0]);
  });

  it("does without the network when there is none: black answers stay, nobody is asked twice", async () => {
    writing.mockResolvedValue(null);
    const core = new CaptureCore(io());
    const options = { ...DEFAULT_SESSION_OPTIONS, handwriting: "all" as const };
    const [page] = await core.capture({ uri: "photo", live }, "exam_paper", options);
    expect(page!.found).toMatchObject({ network: false });
    const [full] = await core.renderFull("exam_paper", options, [page!]);
    expect(mean(last(full!.full!.blank!.uri), PEN)).toBeLessThan(140);
    expect(writing).toHaveBeenCalledTimes(1);
  });

  it("asks for the look without handwriting in any mode, and only for that look", async () => {
    writing.mockImplementation(async (_key, page) => knows(await page()));
    const core = new CaptureCore(io());
    const [plain] = await core.capture({ uri: "photo", live, filter: "clear" }, "document", DEFAULT_SESSION_OPTIONS);
    expect(plain!.status).toBe("ready");
    expect(writing).not.toHaveBeenCalled();
    const [page] = await core.capture({ uri: "photo", live, filter: "no_handwriting" }, "document", DEFAULT_SESSION_OPTIONS);
    const [full] = await core.renderFull("document", DEFAULT_SESSION_OPTIONS, [page!]);
    for (const uri of [page!.outputUri, full!.full!.uri]) {
      expect(mean(last(uri), PEN), String(uri)).toBeGreaterThan(225);
      expect(mean(last(uri), PRINT), String(uri)).toBeLessThan(140);
    }
    expect(writing).toHaveBeenCalledTimes(1);
  });

  it("leaves an exam alone whose handwriting is kept", async () => {
    const [page] = await new CaptureCore(io()).capture({ uri: "photo", live }, "exam_paper", { ...DEFAULT_SESSION_OPTIONS, handwriting: "keep" });
    expect(page!.blankUri).toBeNull();
    expect(writing).not.toHaveBeenCalled();
  });
});

describe("the engine's side", () => {
  const files = new Map<string, Uint8Array>();
  const ask = vi.fn<(what: string, params: unknown) => Promise<unknown>>();
  const fresh = async () => {
    vi.resetModules();
    const { setHost } = await import("../engine/src/runtime.ts");
    setHost({
      readFile: async (uri) => (files.get(uri) as Uint8Array).slice().buffer,
      writeFile: async (name, bytes) => (files.set(name, new Uint8Array(bytes as Uint8Array)), name),
      ask: ask as never,
    });
    return (await import("../engine/src/writing.ts")).findWriting;
  };
  beforeEach(() => {
    files.clear();
    ask.mockReset();
  });

  it("sends the ink as bytes and reads both planes back", async () => {
    ask.mockImplementation(async (_what, p) => {
      const { uri, dims } = p as { uri: string; dims: number[] };
      const ink = files.get(uri) as Uint8Array;
      expect(ink.length).toBe(dims[2]! * dims[3]!);
      const planes = new Uint8Array(2 * ink.length);
      planes.set(ink.map((v) => (v > 60 ? 240 : 0)));
      files.set("answer", planes);
      return { uri: "answer" };
    });
    const findWriting = await fresh();
    const seen = (await findWriting(sheet())) as HandwritingSegmentation;
    expect(ask.mock.calls[0]![0]).toBe("infer.handwriting");
    expect([seen.width, seen.height]).toEqual([W, H]);
    expect(seen.handwriting[171 * W + 121]).toBe(240);
    expect(seen.handwriting[60 * W + 60]).toBe(0);
    expect(seen.ink?.[171 * W + 121]).toBeGreaterThan(150);
    // a strip of a page: print as large as on the whole sheet, and larger again where that leaves it too small to read
    const strip = (await findWriting(sheet(), { sheet: 2 * HANDWRITING_SIDE })) as HandwritingSegmentation;
    expect(strip.width).toBe(1.4 * (W / 2));
  });

  it("takes what the app already knows about a page, and makes neither the page nor a file for it", async () => {
    const planes = new Uint8Array(2 * 64 * 96);
    planes[3 * 64 + 5] = 200;
    files.set("kept", planes);
    files.set("kept ink", new Uint8Array(64 * 96).fill(7));
    ask.mockImplementation(async (what, p) => {
      if (what === "infer.handwriting.known") return ({ "page 1": { uri: "kept", ink: "kept ink", width: 60, height: 90 }, "page 2": { uri: "gone", ink: "kept ink", width: 60, height: 90 } })[(p as { key: string }).key] ?? null;
      const { dims } = p as { dims: number[] };
      files.set("answer", new Uint8Array(2 * dims[2]! * dims[3]!));
      return { uri: "answer" };
    });
    const findWriting = await fresh();
    const page = vi.fn(async () => sheet());
    const seen = (await findWriting(page, { key: "page 1" })) as HandwritingSegmentation;
    expect([seen.width, seen.height, seen.handwriting[3 * 60 + 5], seen.ink?.[80]]).toEqual([60, 90, 200, 7]);
    expect(page).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledTimes(1);
    // unknown, or its file is no longer there: the network looks
    for (const key of ["page 2", "page 3"]) {
      expect((await findWriting(page, { key }))?.width).toBe(W);
      expect(ask.mock.lastCall).toMatchObject(["infer.handwriting", { key, width: W, height: H }]);
    }
  });

  it("does not ask again on a phone without networks, but does after an accident", async () => {
    ask.mockResolvedValue(null);
    let findWriting = await fresh();
    expect(await findWriting(sheet())).toBeNull();
    expect(await findWriting(sheet())).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockReset();
    ask.mockRejectedValue(new Error("out of memory"));
    findWriting = await fresh();
    expect(await findWriting(sheet())).toBeNull();
    expect(await findWriting(sheet())).toBeNull();
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("kinds of ink after the network", () => {
  const [w, h] = [320, 200];
  const page = (bars: [y: number, cls: number, rgb: [number, number, number]][]): [Uint8Array, Uint8ClampedArray] => {
    const classes = new Uint8Array(w * h);
    const rgb = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const [y0, cls, c] of bars) for (let y = y0; y < y0 + 6; y++) for (let x = 20; x < 120; x++) (classes[y * w + x] = cls), rgb.set(c, (y * w + x) * 4);
    return [classes, rgb];
  };

  it("has black pen as a kind of its own", () => {
    const [classes, rgb] = page([[20, 1, [30, 30, 30]], [80, 6, [40, 40, 42]], [140, 2, [40, 60, 190]]]);
    const map = sortInk(classes, rgb, w, h, true);
    expect(INK_KINDS.filter((k) => map.found[k])).toEqual(["blue", "black"]);
    expect(map.kind[22 * w + 50]).toBe(0);
    // colours and shapes alone never say so
    expect(sortInk(classes, rgb, w, h).found.black).toBe(false);
  });

  it("does not doubt what the network has said about dark red", () => {
    const [classes, rgb] = page([[80, 3, [120, 84, 84]]]);
    expect(sortInk(classes, rgb, w, h, true).found.red).toBe(true);
    expect(sortInk(classes, rgb, w, h).found.red).toBe(false);
  });
});
