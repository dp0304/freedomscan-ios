import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Quad, RgbaImage } from "@freedomscan/imaging";

vi.mock("@freedomscan/imaging", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@freedomscan/imaging")>();
  return {
    ...actual,
    detectDocument: vi.fn(),
    assessQuality: vi.fn(),
  };
});

const imaging = await import("@freedomscan/imaging");
const { analyzePage, downscale } = await import("../src/lib/pipeline/capture.ts");

const img = (w: number, h: number, v = 128): RgbaImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(v) });
const fails = () => {
  throw new RangeError("out of memory");
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("capture pipeline", () => {
  it("uses the detected quad and quality report from @freedomscan/imaging", () => {
    const quad: Quad = [{ x: 10, y: 10 }, { x: 90, y: 12 }, { x: 88, y: 110 }, { x: 12, y: 108 }];
    vi.mocked(imaging.detectDocument).mockReturnValue({ quad, confidence: 0.9 });
    vi.mocked(imaging.assessQuality).mockReturnValue({ brightness: 120, sharpness: 300, glareRatio: 0, hints: [], suggestFlashOff: false });
    const a = analyzePage(img(100, 120), "receipt");
    expect(a.detected).toBe(true);
    expect(a.quad).toEqual(quad);
    expect(a.confidence).toBe(0.9);
  });

  it("takes a picture that is the page already as it is, and asks nothing", () => {
    const frame: Quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 120 }, { x: 0, y: 120 }];
    vi.mocked(imaging.detectDocument).mockReturnValue({ quad: frame, confidence: 1, edgeSupport: [1, 1, 1, 1], reliable: true, whole: true });
    const a = analyzePage(img(100, 120), "document");
    expect(imaging.detectDocument).toHaveBeenCalledWith(expect.anything(), { expect: "page", whole: true });
    expect(a).toMatchObject({ detected: true, uncertain: false, quad: [{ x: 0, y: 0 }, { x: 99, y: 0 }, { x: 99, y: 119 }, { x: 0, y: 119 }] });
  });

  it("takes the whole picture when nothing sensible was found or the search failed", () => {
    vi.mocked(imaging.detectDocument).mockImplementation(fails);
    vi.mocked(imaging.assessQuality).mockImplementation(fails);
    const a = analyzePage(img(100, 120), "document");
    expect(a.detected).toBe(false);
    expect(a.quad).toEqual([{ x: 0, y: 0 }, { x: 99, y: 0 }, { x: 99, y: 119 }, { x: 0, y: 119 }]);
    expect(a.quality).toBeNull();

    // A self-intersecting quad is rejected.
    vi.mocked(imaging.detectDocument).mockReturnValue({ quad: [{ x: 0, y: 0 }, { x: 100, y: 120 }, { x: 100, y: 0 }, { x: 0, y: 120 }], confidence: 0.8 });
    expect(analyzePage(img(100, 120), "document").detected).toBe(false);
  });

  it("makes big pictures smaller and leaves small ones alone", () => {
    const out = downscale(img(400, 200), 100);
    expect([out.width, out.height]).toEqual([100, 50]);
    const small = img(80, 60);
    expect(downscale(small, 100)).toBe(small);
  });
});
