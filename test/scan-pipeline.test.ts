import { describe, expect, it } from "vitest";
import type { Quad, RgbaImage } from "@freedomscan/imaging";
import { drawFinger } from "../freedomscan/packages/imaging/test/helpers.ts";
import { cornersUncertain, expectFor } from "../src/lib/pipeline/capture.ts";
import {
  copiesFirst,
  copyPlan,
  copySheetKey,
  copyWarningKey,
  offersCopies,
  WATERMARK_PRESETS,
} from "../src/lib/copies.ts";
import { APP_CATALOG } from "../src/lib/i18n/app-catalog.ts";
import { lookLabel, LOOKS } from "../src/lib/looks.ts";
import { blackAnswersLeft, finishPage, lookStage, pictureOf, resizeTo, runModeStep, sheetStage, startFilter, warpTo, withStrokes } from "../src/lib/pipeline/chain.ts";
import { isNeutralAdjust, NO_ADJUST } from "../src/lib/pipeline/page-edits.ts";
import {
  ANALYSIS_MAX_SIDE,
  blackInkLikely,
  canBend,
  COLORLESS_SHARE,
  colorShare,
  copySizeForMrz,
  dataPageSize,
  denormQuad,
  defaultFilterFor,
  denormRect,
  denormStroke,
  FIX_LABEL_KEYS,
  fitAspect,
  flattenWish,
  longSideIn,
  megapixelsAt,
  modeStepOf,
  normQuad,
  OUTPUT_SIDE,
  OUTPUT_SIDE_HIGH,
  outputSideFor,
  PAGE_BUDGET_MS,
  pageDpi,
  paperTint,
  passportPageRect,
  resolveFilter,
  rotateRect,
  sideWithin,
  unrotateNorm,
  updateSpeed,
} from "../src/lib/pipeline/plan.ts";
import { DEFAULT_SESSION_OPTIONS, partsFor, SessionStore, type CaptureSession, type SessionPage } from "../src/lib/session.ts";

const solid = (w: number, h: number, rgb: [number, number, number]): RgbaImage => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { width: w, height: h, data };
};

const quad: Quad = [
  { x: 0, y: 0 },
  { x: 99, y: 0 },
  { x: 99, y: 139 },
  { x: 0, y: 139 },
];

function page(id: string, patch: Partial<SessionPage> = {}): SessionPage {
  return {
    id,
    captureId: id,
    part: null,
    sourceUri: `file:///${id}.jpg`,
    sourceWidth: 100,
    sourceHeight: 140,
    fullUri: null,
    fullWidth: 0,
    fullHeight: 0,
    quad,
    aspect: 100 / 140,
    detected: true,
    filter: "auto",
    rotation: 0,
    autoFix: false,
    fixes: null,
    adjust: NO_ADJUST,
    strokes: [],
    customsKind: "auto",
    found: null,
    outputUri: `file:///${id}-p.jpg`,
    outputWidth: 857,
    outputHeight: 1200,
    thumbUri: null,
    blankUri: null,
    blankThumbUri: null,
    full: null,
    status: "ready",
    ...patch,
  };
}

describe("output size and speed", () => {
  it("renders small-print modes at 3200 and the rest at 2400; ID photos stay at the analysis size", () => {
    expect(outputSideFor("document")).toBe(OUTPUT_SIDE);
    expect(outputSideFor("exam_paper")).toBe(OUTPUT_SIDE_HIGH);
    expect(outputSideFor("customs")).toBe(OUTPUT_SIDE_HIGH);
    expect(outputSideFor("id_card")).toBe(OUTPUT_SIDE);
    expect(outputSideFor("id_photo")).toBe(ANALYSIS_MAX_SIDE);
  });

  it("steps down on slow devices until a page fits the budget", () => {
    // 1 s per megapixel: 3200 px ≈ 7.2 MP ≈ 7.2 s fits a 9 s budget.
    expect(outputSideFor("exam_paper", 1000, 9000)).toBe(3200);
    // 2 s per megapixel: 3200 → 14.5 s and 2800 → 11.1 s too slow, 2400 ≈ 8.1 s fits.
    expect(outputSideFor("exam_paper", 2000, 9000)).toBe(2400);
    // An exam page renders two versions; also the very first one is made at full size.
    expect(outputSideFor("exam_paper", null, PAGE_BUDGET_MS, 2)).toBe(3200);
    expect(outputSideFor("exam_paper", 1800, PAGE_BUDGET_MS, 2)).toBe(2400);
    expect(outputSideFor("contract", null)).toBe(3200);
    // Never above what the mode wants, never below the analysis size.
    expect(outputSideFor("document", 100, 9000)).toBe(2400);
    expect(outputSideFor("document", 1e6, 9000)).toBe(ANALYSIS_MAX_SIDE);
  });

  it("keeps a running average of the cost per megapixel", () => {
    expect(updateSpeed(null, 2000, 4)).toBe(500);
    expect(updateSpeed(500, 4000, 4)).toBeCloseTo(500 * 0.6 + 1000 * 0.4);
    expect(updateSpeed(500, 100, 0.01)).toBe(500);
    expect(megapixelsAt(2400)).toBeCloseTo((2400 * 2400) / Math.SQRT2 / 1e6);
  });

  it("doesn't blow up a small picture", () => {
    const quad: Quad = [{ x: 0, y: 0 }, { x: 336, y: 0 }, { x: 336, y: 709 }, { x: 0, y: 709 }];
    expect(longSideIn(quad, 1)).toBe(709);
    expect(sideWithin(3200, 709)).toBe(1200);
    expect(sideWithin(3200, longSideIn(quad, 2))).toBe(2127);
    // A page that a 12 MP photo shows well is not touched.
    expect(sideWithin(3200, 3000)).toBe(3200);
    expect(sideWithin(2400, 3000)).toBe(2400);
  });

  it("fits a page aspect to a long side", () => {
    expect(fitAspect(1 / Math.SQRT2, 2400)).toEqual({ width: 1697, height: 2400 });
    expect(fitAspect(1.42, 3200)).toEqual({ width: 3200, height: 2254 });
    expect(fitAspect(Number.NaN, 1000).height).toBe(1000);
  });
});

describe("physical page size (dpi)", () => {
  it("gives documents their real size", () => {
    expect(pageDpi("document", 1697, 2400)).toBe(205); // A4 long side 297 mm
    expect(pageDpi("document", 1855, 2400, { paper: "Letter" })).toBe(218); // 11 in
    expect(pageDpi("id_card", 1200, 757)).toBe(356); // 85.6 mm wide
    expect(pageDpi("passport", 1200, 845)).toBe(244); // 125 mm
    expect(pageDpi("receipt", 600, 3000)).toBe(191); // 80 mm wide, any length
    expect(pageDpi("book", 1697, 2400, { bookPage: true })).toBe(290); // one page: 210 mm
    expect(pageDpi("book", 3200, 2263)).toBe(274); // spread: 297 mm
  });

  it("prefers a measured scale (MRZ character pitch)", () => {
    expect(pageDpi("customs", 1000, 700, { pxPerMm: 10 })).toBe(254);
    expect(pageDpi("document", 10, 10)).toBe(36); // clamped
  });
});

describe("mode steps and the meaning of auto", () => {
  it("runs the mode's own step", () => {
    expect(modeStepOf("book")).toBe("book");
    expect(modeStepOf("exam_paper")).toBe("exam");
    expect(modeStepOf("customs")).toBe("customs");
    expect(modeStepOf("passport")).toBe("passport");
    expect(modeStepOf("handwritten_notes")).toBe("ruled_lines");
    // Whatever only changes light and colour is a look: it can be taken back.
    for (const mode of ["whiteboard", "kids_art", "document"] as const) expect(modeStepOf(mode), mode).toBe("none");
  });

  it("resolves auto by what the mode found; a chosen look wins", () => {
    expect(resolveFilter("auto", { carbon: true })).toBe("original");
    expect(resolveFilter("auto", { mrz: { format: "TD3", rotation: 0, crop: null, pxPerMm: 4, confidence: 0.9 } })).toBe("auto");
    expect(resolveFilter("auto", { mrz: null, carbon: false })).toBe("auto");
    expect(resolveFilter("auto", {})).toBe("auto");
    expect(resolveFilter("bw", { carbon: true })).toBe("bw");
    // No mode starts in plain black-and-white: thresholding costs small print and stamps.
    for (const mode of ["customs", "receipt", "passport", "id_card", "business_card", "certificate"] as const) expect(defaultFilterFor(mode), mode).toBe("auto");
    expect(defaultFilterFor("whiteboard")).toBe("whiteboard");
    expect(defaultFilterFor("kids_art")).toBe("color");
    expect(defaultFilterFor("id_photo")).toBe("original"); // (a passport photo must not be made prettier)
  });

  it("sizes the passport data page from the library quad at 125 : 88", () => {
    const q: Quad = [
      { x: 100, y: 50 },
      { x: 1350, y: 60 },
      { x: 1345, y: 940 },
      { x: 105, y: 930 },
    ];
    const size = dataPageSize(q);
    expect(size.width / size.height).toBeCloseTo(125 / 88, 2);
    expect(size.width).toBeGreaterThanOrEqual(1250);
    const back = denormQuad(normQuad(q, 1600, 1200), 1600, 1200);
    back.forEach((p, i) => {
      expect(p.x).toBeCloseTo(q[i]!.x, 6);
      expect(p.y).toBeCloseTo(q[i]!.y, 6);
    });
  });

  /** Light paper with lines of dark print, or of pale strokes. */
  const printed = (W: number, H: number, pale = false): RgbaImage => {
    const img = solid(W, H, [238, 236, 230]);
    for (let y = 40; y < H - 30; y += 22) {
      for (let yy = y; yy < y + 7; yy++) for (let x = 24; x < W - 24; x++) if (!pale || x % 6 < 2) img.data.set(pale ? [178, 178, 176, 255] : [35, 35, 40, 255], (yy * W + x) * 4);
    }
    return img;
  };

  it("starts a sheet of paper in auto, and a photo of a screen too, unless a reflection has made its print pale", () => {
    const img = printed(240, 320);
    for (const moire of [0.9, 0.1, null]) expect(startFilter(img, "auto", null, moire)).toBe("auto");
    const pale = printed(240, 320, true);
    expect(startFilter(pale, "auto", null, 0.9)).toBe("grayscale");
    expect(startFilter(pale, "auto", null, 0.1)).toBe("auto");
    // Somebody's own choice stays, and so does what the mode found.
    expect(startFilter(pale, "bw", null, 0.9)).toBe("bw");
    expect(startFilter(pale, "auto", { carbon: true }, 0.9)).toBe("auto");
  });

  it("cleans a text page without throwing its grey tones away", () => {
    const img = printed(240, 320);
    // The soft edge of a letter: half ink, half paper.
    for (let y = 40; y < 290; y += 22) for (let x = 24; x < 216; x++) img.data.set([136, 135, 135, 255], ((y + 7) * 240 + x) * 4);
    const out = lookStage(img, "auto", null);
    const at = (x: number, y: number) => out.data[(y * 240 + x) * 4]!;
    expect(at(10, 10)).toBeGreaterThan(250); // the paper is white
    expect(at(120, 43)).toBeLessThan(60); // the ink is dark
    expect(at(120, 47)).toBeGreaterThan(60); // the edge stays soft
    expect(at(120, 47)).toBeLessThan(245);
    // Pale print from a screen stays in grey: more contrast would bring back what is left of the pattern.
    const pale = printed(240, 320, true);
    expect(lookStage(pale, "auto", null, undefined, 0.9).data).toEqual(lookStage(pale, "grayscale", null).data);
  });

  it("keeps the light parts of a photograph the user has called one", () => {
    // Pale sand to the edge, brighter towards one corner, with three shells on it: it could be a page.
    const img = solid(240, 320, [0, 0, 0]);
    for (let y = 0; y < 320; y++) for (let x = 0; x < 240; x++) img.data.set([0, 8, 26].map((c) => 186 + (60 * (x + y)) / 560 - c + ((x * 7 + y * 13) % 5)), (y * 240 + x) * 4);
    for (const [cx, cy] of [[70, 90], [150, 200], [180, 70]] as const) {
      for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) if (x * x + y * y <= 81) img.data.set([120, 104, 86, 255], ((cy + y) * 240 + cx + x) * 4);
    }
    const sand = (mode: "document" | "old_photo", filter: "auto" | "enhance" | "clear") => {
      const { parts, found } = runModeStep(img, mode, { bookSplit: true, handwriting: "keep", strokes: [], customsKind: "auto" });
      const { image, fixes } = finishPage(parts[0]!.main, { filter, rotation: 0, autoFix: true, adjust: NO_ADJUST }, { found });
      const sum = [0, 0, 0];
      for (let y = 20; y < 40; y++) for (let x = 20; x < 40; x++) for (const c of [0, 1, 2]) sum[c]! += image.data[(y * 240 + x) * 4 + c]! / 400;
      return { level: sum, fixes };
    };
    expect(Math.min(...sand("document", "clear").level)).toBeGreaterThan(250);
    for (const filter of ["auto", "enhance", "clear"] as const) {
      const { level, fixes } = sand("old_photo", filter);
      expect(level[0], filter).toBeLessThan(240); // its shade stays
      expect(level[0]! - level[2]!, filter).toBeGreaterThan(15); // and its colour
      expect(fixes).toEqual([]);
    }
  });

  it("uses the shared scan terms for looks and fixes", () => {
    const zh = (k: string) => APP_CATALOG[k as keyof typeof APP_CATALOG]?.[1];
    expect(["auto", "original", "clear", "brighten", "sharpen_strong", "color", "no_shadow", "no_watermark", "no_handwriting", "bw", "bw_stamp", "eco", "grayscale", "photocopy", "invert"].map((f) => zh(`m.filter.${f}`))).toEqual([
      "自動",
      "原圖",
      "智慧高清",
      "增亮",
      "增強銳化",
      "鮮明彩色",
      "去陰影",
      "去浮水印",
      "去除手寫",
      "黑白",
      "黑白留印章",
      "省墨",
      "灰階",
      "影印效果",
      "反色",
    ]);
    // Every look on offer has a name.
    for (const f of LOOKS) expect(APP_CATALOG, f).toHaveProperty([lookLabel(f)]);
    expect(APP_CATALOG["m.review.sharpness"]).toEqual(["Sharpness", "清晰度", "清晰度"]);
    expect(APP_CATALOG["m.fix.lighting"]).toEqual(["Brightened", "補光", "补光"]);
  });

  it("labels every one-tap fix", () => {
    for (const key of Object.values(FIX_LABEL_KEYS)) expect(APP_CATALOG).toHaveProperty(key);
  });

  it("words exam removal as what it does; what may take print with it is an opt-in", () => {
    expect(APP_CATALOG["m.exam.allDesc"]?.[1]).toBe("去除彩色筆、鉛筆、螢光筆和紅筆批改。");
    expect(APP_CATALOG["m.exam.blackInk"]?.[1]).toBe("也去除黑色筆跡（實驗）");
    expect(DEFAULT_SESSION_OPTIONS.examMore).toBe(false);
  });

  it("hints at the brush only when black-pen answers are likely left", () => {
    // Bench at 1000 px (handwriting / print pixels): answered exams 0.015–0.041, printed pages ≤ 0.008.
    expect(blackInkLikely({ handwriting: 180, print: 10000 })).toBe(true);
    expect(blackInkLikely({ handwriting: 10, print: 10000 })).toBe(false);
    expect(blackInkLikely({ handwriting: 0, print: 0 })).toBe(false);
    expect(blackAnswersLeft(solid(40, 50, [250, 250, 250]), false)).toBe(false);
  });

  it("keeps several photos in one document unless asked to save them separately", () => {
    expect(DEFAULT_SESSION_OPTIONS.separate).toBe(false);
  });

  it("leaves plain documents alone and keeps the exam paper when handwriting is kept", () => {
    const img = solid(8, 10, [240, 240, 240]);
    expect(runModeStep(img, "document", { bookSplit: true, handwriting: "all", strokes: [], customsKind: "auto" }).parts[0]?.main).toBe(img);
    expect(runModeStep(img, "exam_paper", { bookSplit: true, handwriting: "keep", strokes: [], customsKind: "auto" }).parts).toEqual([{ main: img }]);
  });

  it("the original look shows the page as photographed, whatever its mode cleans", () => {
    const opts = { bookSplit: true, handwriting: "all" as const, strokes: [], customsKind: "auto" as const };
    const notes = solid(600, 800, [240, 238, 230]);
    for (let y = 60; y < 780; y += 40) for (let x = 0; x < 600; x++) for (const dy of [0, 1]) notes.data.set([150, 170, 200], ((y + dy) * 600 + x) * 4);
    const page = runModeStep(notes, "handwritten_notes", opts).parts[0]!;
    expect(page.main).not.toBe(notes);
    expect(pictureOf(page, "original")).toBe(notes);
    expect(pictureOf(page, "auto")).toBe(page.main);
    const pink = solid(400, 560, [236, 170, 184]);
    const form = runModeStep(pink, "customs", { ...opts, customsKind: "carbon" }).parts[0]!;
    expect(pictureOf(form, "original")).toBe(pink);
    expect(pictureOf(form, "auto")).toBe(form.main);
    const plain = solid(8, 10, [240, 240, 240]);
    expect(pictureOf(runModeStep(plain, "whiteboard", opts).parts[0]!, "original")).toBe(plain);
  });

  it("replays the preview's findings at full resolution (no MRZ → no turn, no crop)", () => {
    const img = solid(12, 16, [250, 250, 250]);
    const r = runModeStep(img, "passport", { bookSplit: true, handwriting: "all", strokes: [], customsKind: "auto" }, { mrz: null });
    expect(r.parts[0]?.main).toBe(img);
    expect(r.found).toEqual({ mrz: null, photo: true });
  });

  it("applies no strokes when there is nothing to touch up", () => {
    const part = { main: solid(2, 2, [255, 255, 255]) };
    expect(withStrokes(part, [{ points: [{ x: 0.5, y: 0.5 }], radius: 0.1, action: "erase" }])).toBe(part);
    expect(isNeutralAdjust(NO_ADJUST)).toBe(true);
    expect(isNeutralAdjust({ brightness: 0, contrast: 0.2, sharpness: 0 })).toBe(false);
  });
});

describe("the sheet itself: fingers and bends", () => {
  /** A page of text whose lines bow by up to `bow` pixels towards the right, as beside a book's spine. */
  const text = (bow: number): RgbaImage => {
    const img = solid(700, 900, [246, 244, 238]);
    for (let row = 90; row < 820; row += 32)
      for (let x = 60; x < 640; x++) {
        if (x % 13 > 8 || (x + row * 7) % 97 < 14) continue; // gaps between letters and words
        const t = Math.max(0, (x - 250) / 390);
        const y0 = Math.round(row - bow * t * t);
        for (let y = y0; y < y0 + 13; y++) if ((x * 5 + y * 3) % 7 !== 0) img.data.set([40, 40, 44], (y * img.width + x) * 4);
      }
    return img;
  };
  const withFinger = (img: RgbaImage): RgbaImage => {
    drawFinger(img, { x: 640, y: 445 }, 0, 40, [224, 172, 140]);
    return img;
  };
  const auto = { clean: true, flatten: "auto" as const };

  it("leaves a flat page without fingers as it is, pixel for pixel", () => {
    const img = text(0);
    const r = sheetStage(img, auto);
    expect(r.image).toBe(img);
    expect(r.found).toEqual({});
  });

  it("lays a bent page flat and tells by how much it was bent", () => {
    const r = sheetStage(text(38), auto);
    expect(r.found.bow).toBeGreaterThan(0.01);
    // What is left when it is measured again does not show any more.
    expect(sheetStage(r.image, auto).found.bow ?? 0).toBeLessThan(0.006);
  });

  it("paints fingers over, and only at the wish of the automatic fix", () => {
    const r = sheetStage(withFinger(text(0)), auto);
    expect(r.found).toEqual({ fingers: true });
    const at = (445 * 700 + 690) * 4;
    expect([...r.image.data.slice(at, at + 3)].every((v) => v > 215)).toBe(true);
    expect(sheetStage(withFinger(text(0)), { clean: false, flatten: "never" }).found).toEqual({});
  });

  it("covers the table beside a corner that curls, as deep at full size as in the preview", () => {
    const page = text(0);
    const [w, h] = [860, 1060];
    const photo = solid(w, h, [92, 66, 44]);
    for (let y = 0; y < 900; y++) for (let x = 0; x < 700; x++) if (y < 900 - 34 * Math.max(0, 1 - x / 260) ** 2) photo.data.set(page.data.subarray((y * 700 + x) * 4, (y * 700 + x) * 4 + 3), ((y + 80) * w + x + 80) * 4);
    const quad: Quad = [{ x: 80, y: 80 }, { x: 780, y: 80 }, { x: 780, y: 980 }, { x: 80, y: 980 }];
    const from = { photo, quad };
    const [small, large] = [1, 2].map((k) => warpTo(photo, quad, { width: 700 * k, height: 900 * k }));
    const corner = (img: RgbaImage) => img.data[(Math.round(0.99 * img.height) * img.width + Math.round(0.02 * img.width)) * 4]!;
    expect(corner(small!)).toBeLessThan(120);
    const r = sheetStage(small!, auto, null, undefined, from);
    expect(Object.keys(r.found)).toEqual(["edges"]);
    expect(corner(r.image)).toBeGreaterThan(225);
    const full = sheetStage(large!, auto, r.found);
    expect(full.found).toEqual(r.found);
    expect(corner(full.image)).toBeGreaterThan(225);
    // not without the automatic fix, not where the preview found none, and not on a page nobody cut out
    expect(sheetStage(small!, { clean: false, flatten: "never" }, null, undefined, from).image).toBe(small);
    expect(sheetStage(large!, auto, {}).image).toBe(large);
    expect(sheetStage(small!, auto).found).toEqual({});
  });

  it("takes the table out of the round corners of a card", () => {
    const card = solid(856, 540, [214, 208, 190]);
    for (const [cx, cy, sx, sy] of [[0, 0, 1, 1], [855, 0, -1, 1], [0, 539, 1, -1], [855, 539, -1, -1]] as const)
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (Math.hypot(31.8 - x - 0.5, 31.8 - y - 0.5) > 31.8) card.data.set([90, 58, 36], ((cy + sy * y) * 856 + cx + sx * x) * 4);
    const wish = { clean: false, flatten: "never", corners: true } as const;
    const r = sheetStage(card, wish);
    expect(r.found).toEqual({ corners: true });
    expect([...r.image.data.slice(0, 3)].every((v) => v > 180)).toBe(true);
    expect(sheetStage(card, wish, {}).image).toBe(card);
    expect(sheetStage(card, wish, r.found).found).toEqual(r.found);
    expect(sheetStage(card, { ...wish, corners: false }).image).toBe(card);
  });

  it("does at full size what the preview did, no more and no less", () => {
    const bent = text(38);
    expect(sheetStage(bent, auto, {}).image).toBe(bent);
    const seen = sheetStage(bent, auto).found;
    expect(sheetStage(bent, auto, seen).found.bow).toBeCloseTo(seen.bow!, 2);
    // A bend that was found before how it was bent was kept is measured again.
    expect(sheetStage(bent, auto, { bow: seen.bow! }).found.bow).toBeCloseTo(seen.bow!, 2);
  });

  it("bends the full page back exactly as the preview, so that what was found on one lies in the same place on the other", () => {
    const bent = text(38);
    const small = sheetStage(bent, auto);
    const kept = JSON.parse(JSON.stringify(small.found)) as typeof small.found;
    const large = sheetStage(resizeTo(bent, 1400, 1800), auto, kept);
    expect(large.found).toEqual({ bow: expect.closeTo(kept.bow!, 4), bend: kept.bend });
    // (on small copies: where the strokes are, not how sharp they are)
    const [again, before] = [large.image, small.image].map((img) => resizeTo(img, 175, 225));
    let apart = 0;
    for (let i = 1; i < before!.data.length; i += 4) apart += Math.abs(again!.data[i]! - before!.data[i]!);
    expect(apart / (175 * 225)).toBeLessThan(0.9);
  });

  it("bends back paper only, and leaves it alone when the automatic fix is off", () => {
    for (const mode of ["document", "receipt", "contract", "exam_paper", "customs", "mistake"] as const) expect(canBend(mode), mode).toBe(true);
    for (const mode of ["id_card", "passport", "id_photo", "whiteboard", "book", "business_card", "old_photo"] as const) expect(canBend(mode), mode).toBe(false);
    expect(flattenWish("document", { autoFix: true })).toBe("auto");
    expect(flattenWish("document", { autoFix: false })).toBe("never");
    expect(flattenWish("document", { autoFix: false, flatten: "always" })).toBe("always");
    expect(flattenWish("document", { autoFix: true, flatten: "never" })).toBe("never");
    expect(flattenWish("id_card", { autoFix: true, flatten: "always" })).toBe("never");
  });
});

describe("passport geometry (MRZ → data page)", () => {
  it("turns rects with the image (clockwise)", () => {
    const r = { x: 10, y: 20, width: 30, height: 40 };
    expect(rotateRect(r, 90, 100, 200)).toEqual({ x: 140, y: 10, width: 40, height: 30 });
    expect(rotateRect(r, 180, 100, 200)).toEqual({ x: 60, y: 140, width: 30, height: 40 });
    expect(rotateRect(r, 270, 100, 200)).toEqual({ x: 20, y: 60, width: 40, height: 30 });
    expect(rotateRect(r, 0, 100, 200)).toBe(r);
  });

  it("finds the 125 × 88 mm data page of an open booklet from the MRZ", () => {
    // 10 px per MRZ character (2.54 mm) → 3.94 px/mm: page 492 × 346 px.
    const rect = passportPageRect({ x: 30, y: 700, width: 440, height: 30 }, 10, 520, 760);
    expect(rect).not.toBeNull();
    const px = denormRect(rect!, 520, 760);
    expect(px.width).toBeCloseTo(492, -1);
    expect(px.height).toBeCloseTo(346, -1);
    expect(px.y + px.height).toBe(760); // the booklet's bottom edge
  });

  it("keeps the page when it already is the data page, or the page doesn't fit", () => {
    expect(passportPageRect({ x: 20, y: 300, width: 450, height: 30 }, 10, 492, 346)).toBeNull();
    expect(passportPageRect({ x: 0, y: 10, width: 100, height: 10 }, 10, 120, 40)).toBeNull();
    expect(passportPageRect({ x: 0, y: 0, width: 1, height: 1 }, 0, 100, 100)).toBeNull();
  });

  it("maps MRZ formats to copy sizes", () => {
    expect(copySizeForMrz("TD3")).toBe("passport");
    expect(copySizeForMrz("TD1")).toBe("id1");
    expect(copySizeForMrz("TD2")).toBe("id2");
  });
});

describe("carbon paper and brush strokes", () => {
  it("measures the paper tint", () => {
    expect(paperTint(solid(40, 40, [246, 246, 244]).data, 40, 40)).toBeLessThan(0.03);
    expect(paperTint(solid(40, 40, [250, 238, 170]).data, 40, 40)).toBeGreaterThan(0.2); // yellow copy
    expect(paperTint(solid(40, 40, [250, 214, 222]).data, 40, 40)).toBeGreaterThan(0.07); // pink copy
  });

  it("tells pages stored in black and white from colour pages", () => {
    const bw = solid(50, 50, [255, 255, 255]);
    for (let i = 0; i < 400; i++) bw.data.set([0, 0, 0, 255], i * 4 * 3);
    expect(colorShare(bw.data, 50, 50)).toBeLessThan(COLORLESS_SHARE);
    const pen = solid(50, 50, [252, 250, 246]);
    for (let i = 0; i < 300; i++) pen.data.set([40, 60, 170, 255], i * 4 * 5); // blue answers
    expect(colorShare(pen.data, 50, 50)).toBeGreaterThan(COLORLESS_SHARE);
  });

  it("maps strokes drawn on the turned page back to the page", () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      // A point near the top-left of the page as stored...
      const p = { x: 0.2, y: 0.1 };
      // ...is shown here after a clockwise turn:
      const shown = rotation === 90 ? { x: 1 - p.y, y: p.x } : rotation === 180 ? { x: 1 - p.x, y: 1 - p.y } : rotation === 270 ? { x: p.y, y: 1 - p.x } : p;
      const back = unrotateNorm(shown, rotation);
      expect(back.x).toBeCloseTo(p.x);
      expect(back.y).toBeCloseTo(p.y);
    }
    expect(denormStroke({ points: [{ x: 0.5, y: 0.25 }], radius: 0.01, action: "erase" }, 1000, 2000)).toEqual({ points: [{ x: 500, y: 500 }], radius: 10, action: "erase" });
  });
});

describe("true-size copies", () => {
  const session = (mode: CaptureSession["mode"], pages: SessionPage[]): CaptureSession => ({
    id: "s",
    mode,
    purpose: "library",
    source: "camera",
    startedAt: "2026-12-22T10:00:00",
    pages,
    options: DEFAULT_SESSION_OPTIONS,
    copySheet: null,
    title: null,
    then: null,
    folder: null,
    addTo: null,
  });
  const mrz = { format: "TD3" as const, rotation: 0 as const, crop: null, pxPerMm: 9, confidence: 0.9 };

  it("plans ID card sides and MRZ pages", () => {
    expect(copyPlan("id_card", [page("a"), page("b"), page("c")])).toEqual([
      { pageId: "a", sizeId: "id1" },
      { pageId: "b", sizeId: "id1" },
    ]);
    expect(copyPlan("customs", [page("form", { found: { mrz: null, carbon: true } }), page("pp", { found: { mrz } })])).toEqual([{ pageId: "pp", sizeId: "passport" }]);
    expect(copyPlan("document", [page("a")])).toEqual([]);
    expect(copyPlan("id_card", [page("a", { status: "processing" })])).toEqual([]);
    expect(offersCopies("id_card") && offersCopies("customs") && offersCopies("passport")).toBe(true);
    expect(offersCopies("receipt")).toBe(false);
    expect(copiesFirst("id_card")).toBe(true);
    expect(copiesFirst("customs")).toBe(false);
  });

  it("changes the sheet key when what it shows changes", () => {
    const s = session("id_card", [page("a"), page("b")]);
    const k = copySheetKey(s, false);
    expect(copySheetKey({ ...s, options: { ...s.options, copies: { ...s.options.copies, watermark: "僅供辦理簽證使用" } } }, false)).not.toBe(k);
    expect(copySheetKey({ ...s, options: { ...s.options, copies: { ...s.options.copies, paper: "Letter" } } }, false)).not.toBe(k);
    expect(copySheetKey(s, true)).not.toBe(k);
    expect(copySheetKey(s, false)).toBe(k);
  });

  it("has words for warnings and watermarks", () => {
    for (const code of ["upscaled", "aspect", "too_large", "unverified_size", "x"]) expect(APP_CATALOG).toHaveProperty(copyWarningKey(code));
    for (const k of WATERMARK_PRESETS) expect(APP_CATALOG).toHaveProperty(k);
  });
});

describe("capture session", () => {
  it("splits and unsplits a book capture into page records", () => {
    const tpl = page("cap1", { filter: "bw" });
    const split = partsFor(tpl, true);
    expect(split.map((p) => [p.id, p.part, p.captureId, p.status])).toEqual([
      ["cap1-l", "left", "cap1", "processing"],
      ["cap1-r", "right", "cap1", "processing"],
    ]);
    expect(split.every((p) => p.filter === "bw" && p.outputUri === null && p.full === null)).toBe(true);
    expect(partsFor(split[1]!, false).map((p) => [p.id, p.part])).toEqual([["cap1", null]]);
  });

  it("replaces a capture's pages in place and merges options", () => {
    const store = new SessionStore();
    store.start({ id: "s", mode: "book", purpose: "library", source: "camera", startedAt: "2026-12-22T10:00:00" });
    store.addPage(page("a"));
    store.addPage(page("b"));
    store.addPage(page("c"));
    store.replaceCapture("b", partsFor(page("b"), true));
    expect(store.get()?.pages.map((p) => p.id)).toEqual(["a", "b-l", "b-r", "c"]);
    store.replaceCapture("b", partsFor(page("b"), false));
    expect(store.get()?.pages.map((p) => p.id)).toEqual(["a", "b", "c"]);
    store.setOptions({ bookSplit: false });
    expect(store.get()?.options).toEqual({ ...DEFAULT_SESSION_OPTIONS, bookSplit: false });
    store.setOptions({ copies: { ...DEFAULT_SESSION_OPTIONS.copies, watermark: "x" } });
    expect(store.get()?.options.copies.watermark).toBe("x");
  });
});

describe("corner detection per mode", () => {
  it("tells the detector what to expect", () => {
    expect(expectFor("id_card")).toBe("card");
    expect(expectFor("insurance_card")).toBe("card");
    expect(expectFor("passport")).toBe("passport");
    expect(expectFor("customs")).toBe("passport");
    expect(expectFor("book")).toBe("spread");
    expect(expectFor("document")).toBe("page");
  });

  it("opens the corner editor for missing or unreliable outlines", () => {
    expect(cornersUncertain(null)).toBe(true);
    expect(cornersUncertain({ reliable: false })).toBe(true);
    expect(cornersUncertain({ reliable: true })).toBe(false);
    // Older detections without the flag are trusted.
    expect(cornersUncertain({})).toBe(false);
  });
});
