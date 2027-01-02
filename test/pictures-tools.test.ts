/** The sums behind the picture tools: sizes on paper, frames, stamps, ink and old prints. */
import { describe, expect, it } from "vitest";
import { withKept } from "../engine/src/tasks/clean.ts";
import { pad, withDpi } from "../engine/src/tasks/idphoto.ts";
import { cardKind, isDrawn, kindOfType, sideSize } from "../src/lib/pictures/card-kinds.ts";
import { copyCounts, layoutCopyPage } from "../src/lib/pictures/copy-layout.ts";
import { copyMark } from "../src/lib/pictures/copy-marks.ts";
import { readExif } from "../src/lib/pictures/exif.ts";
import { headFromFace, headFromMask, SURE } from "../src/lib/pictures/head.ts";
import { headMm, idPhotoSpecs, moveTo, movedFrame, officialLines, ownSpec, parseOwn, photoNotes, photoPixels, startFrame } from "../src/lib/pictures/id-photo.ts";
import { DEFAULT_CHOICE, goneMask, INK_KINDS, keptMask, printedInRed, sortInk } from "../src/lib/pictures/ink-kinds.ts";
import { fileName } from "../src/lib/pictures/names.ts";
import { bringBack, fillThin, findScratches, isFaded, measureFade, type Pixels } from "../src/lib/pictures/photo-repair.ts";
import { coordsText, parseCoords, placeName } from "../src/lib/pictures/place.ts";
import { EMPTY_STAMP, keepStamp, readClock, readStamp, stampOptions, stampValues } from "../src/lib/pictures/stamp.ts";

const A4 = { w: 210, h: 297 };
const CARD = { w: 85.6, h: 53.98 };

describe("copies on paper", () => {
  it("keeps cards at their real size and inside the page, whatever is asked", () => {
    for (const arrange of ["stack", "row", "top"] as const)
      for (const copies of [1, 2, 4, 99]) {
        const l = layoutCopyPage({ sides: [CARD, CARD], paper: A4, arrange, copies });
        expect(l.scale).toBe(1);
        const boxes = l.pages.flat();
        expect(boxes).toHaveLength(2 * Math.min(copies, l.most));
        for (const b of boxes) {
          expect([b.w, b.h]).toEqual([CARD.w, CARD.h]);
          expect(b.x).toBeGreaterThanOrEqual(5);
          expect(b.y).toBeGreaterThanOrEqual(5);
          expect(b.x + b.w).toBeLessThanOrEqual(A4.w - 5 + 0.01);
          expect(b.y + b.h).toBeLessThanOrEqual(A4.h - 5 + 0.01);
        }
        for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01).toBe(true);
      }
    expect(copyCounts(4)).toEqual([1, 2, 3, 4]);
  });

  it("makes only what is larger than the paper smaller", () => {
    expect(layoutCopyPage({ sides: [A4], paper: A4 }).scale).toBe(1);
    const large = layoutCopyPage({ sides: [{ w: 297, h: 420 }], paper: A4 });
    expect(large.scale).toBeLessThan(0.71);
    const spread = layoutCopyPage({ sides: Array.from({ length: 5 }, () => ({ w: 125, h: 176 })), paper: A4 });
    expect(spread.pages.flat()).toHaveLength(5);
    expect(spread.pages.length).toBeGreaterThan(2);
  });

  it("knows the formats, also where they differ in mainland China", () => {
    expect(cardKind("driver", false).w).toBe(85.6);
    expect(cardKind("driver", true)).toMatchObject({ w: 88, h: 60 });
    expect(cardKind("nonsense", false).id).toBe("id_card");
    expect(kindOfType("passport")).toBe("passport");
    // Papers are copied as papers, whatever they are; a page without a type by its shape.
    expect([kindOfType("contract"), kindOfType("form"), kindOfType("business_card"), kindOfType("id_card")]).toEqual(["sheet", "sheet", "business", "id_card"]);
    expect([kindOfType("other"), kindOfType("other", { width: 856, height: 540 }), kindOfType("other", { width: 1700, height: 2404 }), kindOfType(null, { width: 900, height: 2400 })]).toEqual(["id_card", "id_card", "sheet", "sheet"]);
    expect(sideSize(cardKind("business", false), { width: 910, height: 550 })).toMatchObject({ w: 90 });
    // An open passport is two pages high; a card photographed upright is a card turned.
    expect(sideSize(cardKind("passport", false), { width: 1250, height: 1760 })).toEqual({ w: 125, h: 176 });
    expect(sideSize(cardKind("id_card", false), { width: 540, height: 856 })).toEqual({ w: 53.98, h: 85.6 });
    // Papers take their shape from the picture.
    expect(sideSize(cardKind("property", false), { width: 1000, height: 1000 })).toEqual({ w: 210, h: 210 });
  });

  it("writes what the copy is for", () => {
    expect(copyMark("rent", "2026-12-23", "zh-Hant")).toBe("僅供租屋使用 2026-12-23");
    expect(copyMark("rent", null, "zh-Hans")).toBe("仅供租房使用");
    expect(copyMark("  僅供社團報名  ", null, "zh-Hant")).toBe("僅供社團報名");
    expect(copyMark(" ", "2026-12-23", "en")).toBe("");
  });

  it("offers cards for copying, not the copies made from them", () => {
    const doc = (mode: string | null, source: { kind: string; mode?: string }) => isDrawn({ mode, meta: { source } });
    // What saveToolDocument keeps: a camera without a mode.
    expect(doc(null, { kind: "camera" })).toBe(true);
    expect(doc("id_card", { kind: "camera", mode: "id_card" })).toBe(false);
    // After the list was built again from the files only the file still names the mode.
    expect(doc(null, { kind: "camera", mode: "id_card" })).toBe(false);
    expect([doc(null, { kind: "photos" }), doc(null, { kind: "import" }), doc(null, { kind: "share_extension" })]).toEqual([false, false, false]);
  });
});

/** Head, neck and shoulders as an outline. */
function person(w: number, h: number) {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [u, v] = [x / w - 0.5, y / h];
      const head = (u / 0.13) ** 2 + ((v - 0.285) / 0.135) ** 2 < 1;
      const neck = Math.abs(u) < 0.07 && v > 0.35 && v < 0.55;
      const body = v > 0.48 && Math.abs(u) < Math.min(0.38, 0.1 + (v - 0.48) * 2.4);
      if (head || neck || body) m[y * w + x] = 255;
    }
  return m;
}

describe("ID photos", () => {
  const picture = { width: 1200, height: 1600 };
  const head = headFromMask(person(300, 400), 300, 400)!;
  const specs = idPhotoSpecs({ country: "tw" });

  it("finds the head in the outline", () => {
    // Drawn from 0.15 to 0.42; the neck hides the chin.
    expect(Math.abs(head.crown - 0.15)).toBeLessThan(0.01);
    expect(Math.abs(head.chin - 0.42)).toBeLessThan(0.02);
    expect(Math.abs(head.x - 0.5)).toBeLessThan(0.01);
    expect(headFromMask(new Uint8Array(300 * 400), 300, 400)).toBeNull();
  });

  it("starts with a frame an office would take, for every size", () => {
    expect(specs.length).toBeGreaterThan(10);
    expect(specs[0]!.country).toBe("TW");
    for (const spec of specs) {
      const frame = startFrame(picture, head, spec);
      const notes = photoNotes(picture, head, frame, spec).filter((n) => n !== "missing" && n !== "coarse");
      expect([spec.id, notes]).toEqual([spec.id, []]);
      if (spec.headHeightMm) expect(headMm(head, frame, spec)).toBeGreaterThanOrEqual(spec.headHeightMm.min - 0.01);
      expect((frame.w * picture.width) / (frame.h * picture.height)).toBeCloseTo(spec.widthMm / spec.heightMm, 5);
    }
  });

  it("says what is wrong after a move, and finds the way back to a frame", () => {
    const spec = specs[0]!;
    const shape = spec.widthMm / spec.heightMm;
    const start = startFrame(picture, head, spec);
    const m = { dx: 0.2, dy: -0.05, scale: 0.7 };
    const moved = movedFrame(start, m, 7, shape);
    expect(photoNotes(picture, head, moved, spec)).toEqual(expect.arrayContaining(["headSmall", "offCentre"]));
    const back = moveTo(start, moved, 7, shape);
    for (const k of ["dx", "dy", "scale"] as const) expect(back[k]).toBeCloseTo(m[k], 9);
    expect(photoNotes(picture, null, start, spec)[0]).toBe("noHead");
  });

  it("knows mainland sizes without Taiwan's in the mainland edition", () => {
    const cn = idPhotoSpecs({ country: "CN", edition: "cn" });
    expect(cn[0]!.country).toBe("CN");
    expect(cn.some((s) => s.id === "cn-1small")).toBe(true);
  });

  it("takes sizes of one's own in pixels and in millimetres", () => {
    expect(photoPixels(ownSpec({ unit: "px", width: 480, height: 640, maxKb: 200 }))).toEqual({ width: 480, height: 640, dpi: 300 });
    expect(photoPixels(ownSpec({ unit: "mm", width: 35, height: 45, maxKb: 0 }))).toEqual({ width: 413, height: 531, dpi: 300 });
    expect(ownSpec({ unit: "px", width: 480, height: 640, maxKb: 200 }).maxFileBytes).toBe(204_800);
    expect(parseOwn('{"unit":"mm","width":5,"height":45,"maxKb":0}')).toBeNull();
    expect(parseOwn("")).toBeNull();
  });

  it("writes the resolution into the file and fills small files up", () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
    const out = withDpi(jpeg, 350);
    expect([out[13], out[14]! * 256 + out[15]!, out[16]! * 256 + out[17]!]).toEqual([1, 350, 350]);
    const full = pad(jpeg, 70_000);
    expect(full.length).toBeGreaterThanOrEqual(70_000);
    expect([...full.slice(0, 2), ...full.slice(-2)]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
  });
});

describe("a face that was found", () => {
  it("is levelled and put on the official lines", () => {
    const [w, h] = [900, 1200];
    const lean = (7 * Math.PI) / 180;
    // A head of 400 px that leans to the right, its middle at (420, 460).
    const at = (across: number, down: number) => ({ x: (420 + across * Math.cos(lean) - down * Math.sin(lean)) / w, y: (460 + across * Math.sin(lean) + down * Math.cos(lean)) / h });
    const [up, eyes, mouth, chin] = [-200, 8, 8 + 192 / 1.55, 200];
    const outline = { crown: at(0, up).y, chin: 0.9, eyes: 0.5, x: 0.45, width: 0.3, sure: 0.4 };
    const { head, level } = headFromFace({ eyes: [at(60, eyes), at(-60, eyes)], mouth: at(0, mouth) }, outline, w / h);
    expect(level).toBe(-7);
    expect(head.sure).toBeGreaterThan(SURE);
    const spec = idPhotoSpecs().find((s) => s.id === "tw-passport" || (s.country === "TW" && s.headHeightMm))!;
    const f = startFrame({ width: w, height: h }, head, spec);
    // Turned by `level` around the middle of the photo, as the picture will be.
    const seen = (p: { x: number; y: number }) => {
      const [dx, dy] = [(p.x - f.x - f.w / 2) * w, (p.y - f.y - f.h / 2) * h];
      const a = (level * Math.PI) / 180;
      return { x: 0.5 + (dx * Math.cos(a) - dy * Math.sin(a)) / (f.w * w), y: 0.5 + (dx * Math.sin(a) + dy * Math.cos(a)) / (f.h * h) };
    };
    const lines = officialLines(spec);
    expect(seen(at(-60, eyes)).y).toBeCloseTo(seen(at(60, eyes)).y, 3);
    expect(Math.abs(seen(at(0, up)).y - lines.crown)).toBeLessThan(0.015);
    expect(seen(at(0, chin)).y).toBeGreaterThan(lines.chinMin);
    expect(seen(at(0, chin)).y).toBeLessThan(lines.chinMax);
    expect(Math.abs(seen(at(0, eyes)).x - 0.5)).toBeLessThan(0.02);
  });
  it("does without an outline", () => {
    const { head, level } = headFromFace({ eyes: [{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.4 }], mouth: { x: 0.5, y: 0.6 } }, null, 1);
    expect(level).toBe(0);
    expect(head.chin).toBeCloseTo(0.71, 2);
    expect(head.crown).toBeLessThan(0.1);
  });
});

describe("photo stamps", () => {
  it("remembers the place for all designs and the heading for each", () => {
    let m = keepStamp(EMPTY_STAMP, "stamp-worklog", { title: "巡檢", place: "二號倉庫" });
    m = keepStamp(m, "stamp-site", { ...stampValues(m, "stamp-site"), title: "工地日誌", company: "範例公司" });
    m = keepStamp(m, "stamp-worklog", stampValues(m, "stamp-worklog"));
    expect(stampValues(readStamp(JSON.stringify(m)), "stamp-site")).toEqual({ title: "工地日誌", place: "二號倉庫", company: "範例公司" });
    expect(stampValues(m, "stamp-worklog").title).toBe("巡檢");
    expect(readStamp("{broken")).toBe(EMPTY_STAMP);
    expect(readStamp('{"values":{},"scale":9}').scale).toBe(1.4);
  });

  it("puts the phone's position before what was typed", () => {
    const typed = keepStamp(EMPTY_STAMP, "stamp-worklog", { place: "台中" });
    const base = { lang: "zh-Hant", time: "2026-12-23T09:05:00" } as const;
    expect(stampOptions(typed, "stamp-worklog", base).fields?.place).toBe("台中");
    expect(stampOptions(typed, "stamp-worklog", { ...base, where: { place: "台北市信義區", lat: 25, lon: 121, accuracy: 8, altitude: 0, at: 0 } }).fields?.place).toBe("台北市信義區");
  });

  it("reads clocks, places and coordinates", () => {
    expect(["9:05", "0905", "9點05", "21：30"].map(readClock)).toEqual(["09:05", "09:05", "09:05", "21:30"]);
    expect(["24:00", "9:75", "morning"].map(readClock)).toEqual([null, null, null]);
    expect(placeName({ region: "台北市", city: "台北市", district: "信義區", street: "市府路", streetNumber: "1" }, "zh-Hant")).toBe("台北市信義區市府路1號");
    expect(placeName({ city: "Berlin", street: "Unter den Linden", streetNumber: "5" }, "en")).toBe("5 Unter den Linden, Berlin");
    expect(placeName({ formattedAddress: "Somewhere" }, "en")).toBe("Somewhere");
    expect(parseCoords(coordsText({ lat: 25.03396, lon: -121.56447 }))).toEqual({ lat: 25.03396, lon: -121.56447 });
    expect(parseCoords("95, 10")).toBeNull();
  });

  it("makes safe file names", () => {
    expect(fileName('a/b: "c"?')).toBe("a b c");
    expect(fileName("...")).toBe("picture");
    expect([...fileName("🙂".repeat(100))]).toHaveLength(80);
  });
});

/** A JPEG's first bytes with the notes of a camera, little-endian. */
function exif(): Uint8Array {
  const b = new Uint8Array(420);
  const v = new DataView(b.buffer);
  b.set([0xff, 0xd8, 0xff, 0xe1, 400 >> 8, 400 & 255, ...[..."Exif"].map((c) => c.charCodeAt(0)), 0, 0]);
  const T = 12;
  b.set([0x49, 0x49, 42, 0], T);
  v.setUint32(T + 4, 8, true);
  let free = 200;
  const table = (at: number, rows: [id: number, type: number, values: string | number[]][]) => {
    v.setUint16(T + at, rows.length, true);
    rows.forEach(([id, type, values], i) => {
      const e = T + at + 2 + i * 12;
      const size = type === 2 ? values.length + 1 : values.length * (type === 5 ? 8 : 4);
      v.setUint16(e, id, true);
      v.setUint16(e + 2, type, true);
      v.setUint32(e + 4, type === 2 ? size : values.length, true);
      let to = e + 8;
      if (size > 4) {
        v.setUint32(e + 8, free, true);
        to = T + free;
        free += size;
      }
      if (typeof values === "string") [...values].forEach((c, k) => (b[to + k] = c.charCodeAt(0)));
      else values.forEach((n, k) => (type === 5 ? (v.setUint32(to + k * 8, Math.round(n * 100), true), v.setUint32(to + k * 8 + 4, 100, true)) : v.setUint32(to + k * 4, n, true)));
    });
  };
  table(8, [[0x0110, 2, "Phone 1"], [0x8769, 4, [60]], [0x8825, 4, [100]]]);
  table(60, [[0x9003, 2, "2026:12:22 17:08:05"], [0x9011, 2, "+08:00"]]);
  table(100, [[1, 2, "S"], [2, 5, [33, 51, 24]], [3, 2, "E"], [4, 5, [151, 12, 36]]]);
  return b;
}

describe("what the camera wrote", () => {
  it("reads time, zone, model and place", () => {
    const f = readExif(exif())!;
    expect(f).toMatchObject({ takenAt: "2026-12-22T17:08:05", offset: "+08:00", model: "Phone 1", altitude: null });
    expect(f.coords!.lat).toBeCloseTo(-33.85667, 4);
    expect(f.coords!.lon).toBeCloseTo(151.21, 4);
    expect(readExif(exif().slice(0, 60))?.takenAt ?? null).toBeNull();
    expect(readExif(new Uint8Array(100))).toBeNull();
  });
});

describe("ink on a page", () => {
  it("takes blue pen off and leaves print and what is kept", () => {
    const [w, h] = [320, 200];
    const classes = new Uint8Array(w * h);
    const rgb = new Uint8ClampedArray(w * h * 4).fill(255);
    const bar = (x0: number, y0: number, x1: number, y1: number, cls: number, c: [number, number, number]) => {
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          classes[y * w + x] = cls;
          rgb.set(c, (y * w + x) * 4);
        }
    };
    bar(20, 20, 120, 26, 1, [30, 30, 30]);
    bar(20, 80, 90, 86, 2, [40, 60, 190]);
    bar(20, 140, 60, 145, 3, [210, 40, 40]);
    const map = sortInk(classes, rgb, w, h);
    expect(INK_KINDS.filter((k) => map.found[k])).toEqual(["blue", "red"]);
    const choice = { ...DEFAULT_CHOICE, red: false };
    const gone = goneMask(map, classes, choice, w, h);
    const kept = keptMask(map, choice, w, h);
    const at = (x: number, y: number) => y * w + x;
    expect([gone[at(50, 82)], gone[at(50, 22)], gone[at(40, 142)]]).toEqual([1, 0, 0]);
    expect([kept[at(40, 142)], kept[at(50, 82)]]).toEqual([1, 0]);
  });
  it("tells a form printed in red from red marks", () => {
    const [w, h] = [800, 1100];
    const red = new Uint8Array(w * h);
    // A strip of the table at two edges, a large circle and an underline: a marked exam.
    for (let y = 0; y < h; y++) red.fill(1, y * w + w - 2, (y + 1) * w);
    red.fill(1, (h - 2) * w);
    for (let a = 0; a < 6.29; a += 0.002) for (let r = 118; r < 124; r++) red[Math.round(300 + r * Math.sin(a)) * w + Math.round(500 + 1.8 * r * Math.cos(a))] = 1;
    for (let y = 700; y < 704; y++) red.fill(1, y * w + 100, y * w + 300);
    expect(printedInRed(red, w, h)).toBe(false);
    // Ruled across the page, not quite straight.
    for (let k = 1; k < 7; k++) for (let x = 60; x < 740; x++) for (let d = 0; d < 2; d++) red[(k * 150 + Math.round(x / 90) + d) * w + x] = 1;
    expect(printedInRed(red, w, h)).toBe(true);
  });
});

describe("old photos", () => {
  /** Soft hills with every brightness and colour in them. */
  const photo = (w: number, h: number, edit: (v: number[], x: number, y: number) => number[] = (v) => v): Pixels => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const s = Math.sin(x / 47) * Math.cos(y / 61);
        const v = edit([128 + 126 * s, 128 + 126 * Math.sin(y / 53), 128 + 126 * Math.cos((x + y) / 71)], x, y);
        data.set([...v.map(Math.round), 255], (y * w + x) * 4);
      }
    return { width: w, height: h, data };
  };
  const faded = photo(400, 300, ([r, g, b]) => [105 + r! * 0.5, 80 + g! * 0.5, 55 + b! * 0.42]);

  it("brings faded colours back and leaves a good photo alone", () => {
    expect(isFaded(measureFade(photo(400, 300)))).toBe(false);
    expect(isFaded(measureFade(faded))).toBe(true);
    const after = measureFade(bringBack(faded));
    expect(after.loss).toBeLessThan(0.12);
    expect(after.cast).toBeLessThan(measureFade(faded).cast / 2);
  });

  it("finds a scratch and a speck, fills them, and finds nothing in a clean photo", () => {
    const damaged = photo(900, 700, (v, x, y) => ((x >= 300 && x < 303 && y > 60 && y < 620) || (x - 600) ** 2 + (y - 350) ** 2 < 14 ? [245, 243, 238] : v));
    const clean = photo(900, 700);
    const found = findScratches(damaged);
    const at = (x: number, y: number) => found.mask[y * 900 + x];
    expect([at(301, 300), at(600, 350), at(450, 350)]).toEqual([255, 255, 0]);
    expect(findScratches(clean)).toMatchObject({ lines: 0, dots: 0 });
    const out = fillThin(damaged, found.mask);
    for (const [x, y] of [[301, 300], [600, 350]] as const) for (let c = 0; c < 3; c++) expect(Math.abs(out.data[(y * 900 + x) * 4 + c]! - clean.data[(y * 900 + x) * 4 + c]!)).toBeLessThan(12);
  });
});

describe("handwriting taken off a stored page", () => {
  it("leaves no white holes in a tinted box", () => {
    const [w, h, tint] = [40, 30, [252, 236, 222]] as const;
    const box = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let i = 0; i < w * h; i++) box.set(tint, i * 4);
    const base = new Uint8ClampedArray(box);
    const classes = new Uint8Array(w * h);
    for (let y = 10; y < 20; y++)
      for (let x = 17; x < 23; x++) {
        const soft = x === 17 || x === 22;
        base.set(soft ? [200, 188, 178] : [40, 40, 40], (y * w + x) * 4);
        // The soft edge is no writing to the network, and is still there after the cleaning.
        if (soft) box.set([200, 188, 178], (y * w + x) * 4);
        else classes[y * w + x] = 6;
      }
    const page = (data: Uint8ClampedArray) => ({ width: w, height: h, data });
    const map = sortInk(classes, base, w, h, true);
    const out = withKept({ base: page(base), bare: page(box), classes, map, network: true }, { ...DEFAULT_CHOICE, black: true });
    for (let i = 0; i < w * h; i++) expect([...out.data.slice(i * 4, i * 4 + 3)]).toEqual([...tint]);
    // Kept pens are put back as they were.
    expect(withKept({ base: page(base), bare: page(box), classes, map, network: true }, DEFAULT_CHOICE).data[(15 * w + 20) * 4]).toBe(40);
  });
});
