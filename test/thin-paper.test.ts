/** Thin paper: what shows through from its back goes from the preview as it does from the stored page. */
import { resize, type RgbaImage } from "@freedomscan/imaging";
import { expect, it, vi } from "vitest";
import { blurImage, solid } from "../freedomscan/packages/imaging/test/helpers.ts";
import { type Pt, textBlock } from "../freedomscan/packages/imaging/test/scan-pages.ts";
import { CaptureCore, type PixelIo } from "../src/lib/pipeline/capture-core.ts";
import { PREVIEW_MAX_SIDE } from "../src/lib/pipeline/plan.ts";
import { DEFAULT_SESSION_OPTIONS } from "../src/lib/session.ts";

// whole pages, on a machine that may be busy with other things
vi.setConfig({ testTimeout: 60_000 });

const [W, H] = [1700, 2404];

/** Photo of a thin sheet with print on both sides: `ink` of the front, `ghost` of the back where the front is blank. */
function thinSheet(): { photo: RgbaImage; ink: Pt[]; ghost: Pt[] } {
  const back = solid(W, H, [255, 255, 255]);
  const behind = textBlock(back, { x: 120, y: 180, w: 1460, h: 2000 }, { size: 40, width: 5, rgb: [20, 20, 20], seed: 33, lineGap: 34 });
  const soft = blurImage(back, 1, 4);
  const photo = solid(W, H, [242, 240, 234]);
  for (let p = 0; p < photo.data.length; p += 4) for (let c = 0; c < 3; c++) photo.data[p + c] = photo.data[p + c]! * (1 - 0.2 * (1 - soft.data[p]! / 255));
  const ink = textBlock(photo, { x: 140, y: 160, w: 1420, h: 1000 }, { size: 36, width: 4.2, rgb: [25, 25, 30], seed: 15 });
  return { photo: blurImage(photo, 1, 2), ink, ghost: behind.filter(([, y]) => y > 1260) };
}

it("shows a thin page without its back before it is saved", async () => {
  const { photo, ink, ghost } = thinSheet();
  const saved = new Map<string, RgbaImage>();
  const io: PixelIo = {
    load: async (_uri, side) => ({ image: resize(photo, Math.round((W * side) / H), side), width: W, height: H }),
    region: async (_uri, r, scale) => {
      const [x0, y0, w, h] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) data.set(photo.data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
      const part = { width: w, height: h, data };
      return scale < 1 ? resize(part, Math.round(w * scale), Math.round(h * scale)) : part;
    },
    save: async (img, name) => (saved.set(name, img), name),
    pause: async () => {},
  };
  const live = { quad: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as never, confidence: 0.99 };
  const dark = (uri: string | null | undefined, at: Pt[]): number => {
    const img = saved.get(uri as string) as RgbaImage;
    const k = img.width / W;
    return at.filter(([x, y]) => img.data[(Math.min(img.height - 1, Math.round(y * k)) * img.width + Math.round(x * k)) * 4 + 1]! < 235).length / at.length;
  };
  const core = new CaptureCore(io);
  const [page] = await core.capture({ uri: "photo", live, filter: "no_shadow" }, "document", DEFAULT_SESSION_OPTIONS);
  expect(page!.fixes).toContain("show_through");
  expect(Math.max(page!.outputWidth, page!.outputHeight)).toBe(PREVIEW_MAX_SIDE);
  const [full] = await core.renderFull("document", DEFAULT_SESSION_OPTIONS, [page!]);
  expect(dark(full!.full!.uri, ghost)).toBeLessThan(0.02);
  // on the small copy alone two letters in five would stay
  expect(dark(page!.outputUri, ghost)).toBeLessThan(0.05);
  expect(dark(page!.outputUri, ink)).toBeGreaterThan(0.97);
});
