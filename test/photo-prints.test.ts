/** Photo prints among the documents: natural in the preview and on the stored page, and not called blurry for what is in them. */
import { resize, type QualityReport, type RgbaImage } from "@freedomscan/imaging";
import { expect, it, vi } from "vitest";
import { addNoise, solid } from "../freedomscan/packages/imaging/test/helpers.ts";
import { cardScene } from "../freedomscan/packages/imaging/test/modes-synth.ts";
import { flawOf } from "../src/lib/camera.ts";
import { CaptureCore, type PixelIo } from "../src/lib/pipeline/capture-core.ts";
import { DEFAULT_SESSION_OPTIONS } from "../src/lib/session.ts";

vi.setConfig({ testTimeout: 60_000 });

const [W, H] = [900, 1200];

/** Pale sand, brighter towards one corner, with shells on it: it could be a page with something drawn on it. */
function sand(): RgbaImage {
  const img = solid(W, H, [0, 0, 0]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) img.data.set([0, 8, 26].map((c) => 186 + (60 * (x + y)) / (W + H) - c), (y * W + x) * 4);
  for (const [cx, cy] of [[260, 340], [560, 760], [680, 260], [300, 900]] as const) {
    for (let y = -34; y <= 34; y++) for (let x = -34; x <= 34; x++) if (x * x + y * y <= 34 * 34) img.data.set([120, 104, 86, 255], ((cy + y) * W + cx + x) * 4);
  }
  addNoise(img, 3, 5);
  return img;
}

function coreFor(photo: RgbaImage, { width: W, height: H } = photo): { core: CaptureCore; level: (uri: string | null | undefined) => number } {
  const saved = new Map<string, RgbaImage>();
  const io: PixelIo = {
    load: async (_uri, side) => ({ image: Math.max(W, H) > side ? resize(photo, Math.round((W * side) / H), side) : photo, width: W, height: H }),
    region: async (_uri, r) => {
      const [x0, y0, w, h] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) data.set(photo.data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
      return { width: w, height: h, data };
    },
    save: async (img, name) => (saved.set(name, img), name),
    pause: async () => {},
  };
  /** Blue where the sand is darkest, near the upper left corner. */
  const level = (uri: string | null | undefined): number => {
    const img = saved.get(uri as string) as RgbaImage;
    return img.data[(Math.round(img.height * 0.08) * img.width + Math.round(img.width * 0.08)) * 4 + 2]!;
  };
  return { core: new CaptureCore(io), level };
}

const live = { quad: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as never, confidence: 0.99 };

it("treats the stored page as the preview was treated, whatever its own size would say", async () => {
  const { core, level } = coreFor(sand());
  const [page] = await core.capture({ uri: "photo", live, filter: "clear" }, "document", DEFAULT_SESSION_OPTIONS);
  expect(page!.found?.photo).toBe(false);
  expect(level(page!.outputUri)).toBeGreaterThan(250);
  const stored = async (photo?: boolean) => {
    const [full] = await core.renderFull("document", DEFAULT_SESSION_OPTIONS, [{ ...page!, found: { ...page!.found, photo } }]);
    return level(full!.full!.uri);
  };
  expect(await stored(false)).toBeGreaterThan(250);
  expect(await stored(true)).toBeLessThan(235);
});

it("believes the mode for old photos", async () => {
  const { core, level } = coreFor(sand());
  const [page] = await core.capture({ uri: "photo", live }, "old_photo", DEFAULT_SESSION_OPTIONS);
  expect(page).toMatchObject({ found: { photo: true }, filter: "enhance", fixes: [] });
  const [full] = await core.renderFull("old_photo", DEFAULT_SESSION_OPTIONS, [page!]);
  for (const uri of [page!.outputUri, full!.full!.uri]) expect(level(uri)).toBeLessThan(235);
});

it("keeps the portrait and the pattern of a card, in the mode for cards and among other pages", async () => {
  const front = cardScene("front", 1);
  for (const mode of ["id_card", "document"] as const) {
    const [page] = await coreFor(front).core.capture({ uri: "photo", live }, mode, DEFAULT_SESSION_OPTIONS);
    expect(page!.found?.photo, mode).toBe(true);
  }
  // ... and the same print on a sheet of paper is a page
  const sheet = solid(front.width, Math.round(front.width * 1.414), [246, 246, 244]);
  sheet.data.set(front.data, 4 * 60 * front.width);
  const [page] = await coreFor(sheet).core.capture({ uri: "photo", live }, "document", DEFAULT_SESSION_OPTIONS);
  expect(page!.found?.photo).toBe(false);
});

it("calls a picture blurry only when its edges are", () => {
  const report = (outlineSigma?: number): Pick<QualityReport, "hints" | "glareRatio" | "outlineSigma"> => ({ hints: ["blurry"], glareRatio: 0, outlineSigma });
  expect(flawOf(report(), "document")).toBe("blurry");
  expect(flawOf(report(), "document", true)).toBeNull();
  expect(flawOf(report(0.8), "document", true)).toBe("blurry");
  expect(flawOf(report(), "old_photo")).toBeNull();
  expect(flawOf(report(), "kids_art")).toBeNull();
  expect(flawOf(report(0.8), "old_photo")).toBe("blurry");
  // a card is a picture to the looks, but its small print has to be sharp
  expect(flawOf(report(), "id_card", true)).toBe("blurry");
});
