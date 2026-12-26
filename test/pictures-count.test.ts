import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { countText, countWorkbook } from "../src/lib/pictures/count-table.ts";
import { CUT, findAlike, LEAST, ranked } from "../src/lib/pictures/count.ts";
import { areaFrom, byName, countOf, inRows, marksOf, newTally, readEntries, tapped, totalOf, withCut, withFinds, withKind, withoutKind, type CountEntry, type Find } from "../src/lib/pictures/tally.ts";
import { readWorkbook } from "../src/lib/office/read-xlsx.ts";
import { countScene, judged, type SceneKind } from "./fixtures/count-scenes.ts";

describe("finding what looks alike", () => {
  // Drawn photos with uneven light, noise and different sizes; tapped a little beside the middle.
  it.each<[SceneKind, number, number]>([
    ["pipes", 0.99, 0.02],
    ["logs", 0.97, 0.02],
    ["coins", 0.95, 0.02],
    ["boxes", 0.95, 0.02],
    ["pills", 0.97, 0.03],
  ])("finds the %s", (kind, least, wrong) => {
    const s = countScene(kind, 5, 900, 675);
    const e = s.truth[Math.floor(s.truth.length / 2)]!;
    const { found } = findAlike(s, { x: e.x + e.r * 0.2, y: e.y - e.r * 0.2 });
    const j = judged(found.filter((q) => q.score >= CUT), s.truth);
    expect(j.right / s.truth.length).toBeGreaterThanOrEqual(least);
    expect(j.wrong / s.truth.length).toBeLessThanOrEqual(wrong);
  });
  it("goes by the size that was set by hand", () => {
    const s = countScene("coins", 5, 900, 675);
    const e = s.truth[20]!;
    const { example, found } = findAlike(s, { x: e.x, y: e.y, r: e.r });
    expect(example.r / e.r).toBeCloseTo(1, 0);
    expect(judged(found.filter((q) => q.score >= CUT), s.truth).right).toBeGreaterThan(s.truth.length * 0.9);
  });
  it("puts the limit between sure and unsure in the middle, wherever it was", () => {
    const at = (x: number, score: number) => ({ x, y: 0, radius: 2, long: 2, across: 2, angle: 0, score });
    const list = ranked({ objects: [at(10, 0.98), at(20, 0.7), at(30, 0.66)], unsure: [at(40, 0.6), at(50, 0.5)] }, { x: 20, y: 1, r: 2 });
    expect(list.map((f) => f.x)).toEqual([20, 10, 30, 40, 50].sort((a, b) => list.findIndex((f) => f.x === a) - list.findIndex((f) => f.x === b)));
    expect(list.filter((f) => f.score >= CUT).map((f) => f.x).sort()).toEqual([10, 20, 30]);
    expect(list.at(-1)).toMatchObject({ x: 50, score: LEAST });
    expect(list.find((f) => f.x === 20)!.score).toBe(1); // tapped
    expect(list.find((f) => f.x === 30)!.score).toBeLessThan(0.6);
    // Tapped beside everything that was found: it counts all the same.
    expect(ranked({ objects: [], unsure: [] }, { x: 5, y: 5, r: 3 })).toEqual([{ x: 5, y: 5, r: 3, score: 1 }]);
  });
});

const find = (x: number, y: number, score = 0.9): Find => ({ x, y, r: 0.05, score });
const start = () => withFinds(newTally(), 1, { x: 0.1, y: 0.1, r: 0.05 }, [find(0.5, 0.11), find(0.1, 0.1, 1), find(0.3, 0.09), find(0.1, 0.3), find(0.3, 0.3, 0.42)], 0.5);

describe("the tally of one photo", () => {
  it("numbers row by row", () => {
    expect(marksOf(start(), 1).map((m) => [m.x, m.y])).toEqual([[0.1, 0.1], [0.3, 0.09], [0.5, 0.11], [0.1, 0.3]]);
    expect(inRows([find(0.4, 0.2), find(0.2, 0.22), find(0.1, 0.5)]).map((m) => m.x)).toEqual([0.2, 0.4, 0.1]);
  });
  it("adds and removes with taps", () => {
    let t = tapped(start(), { x: 0.31, y: 0.1 }, 0.02);
    expect(countOf(t, 1)).toBe(3);
    t = tapped(t, { x: 0.31, y: 0.1 }, 0.02); // back again
    expect(countOf(t, 1)).toBe(4);
    t = tapped(t, { x: 0.32, y: 0.31 }, 0.02); // not sure before: its own place is used
    expect(marksOf(t, 1).at(-1)).toEqual({ x: 0.3, y: 0.3, r: 0.05 });
    t = tapped(t, { x: 0.8, y: 0.8 }, 0.02);
    expect(countOf(t, 1)).toBe(6);
    expect(countOf(tapped(t, { x: 0.8, y: 0.8 }, 0.02), 1)).toBe(5);
  });
  it("changes with the likeness, and only counts inside the area", () => {
    expect(countOf(withCut(start(), 1, 0.4), 1)).toBe(5);
    const area = [{ x: 0, y: 0 }, { x: 0.4, y: 0 }, { x: 0.4, y: 0.2 }, { x: 0, y: 0.2 }];
    expect(countOf({ ...start(), area }, 1)).toBe(2);
  });
  it("counts nothing for two kinds at once", () => {
    let t = withKind(start());
    expect(t.active).toBe(2);
    t = withFinds(t, 2, find(0.7, 0.7), [find(0.7, 0.7, 1), find(0.3, 0.09)], 0.5);
    expect([countOf(t, 1), countOf(t, 2), totalOf(t)]).toEqual([4, 1, 5]);
    t = withoutKind(t, 1);
    expect([t.kinds.length, t.active, totalOf(t)]).toEqual([1, 2, 2]);
  });
  it("takes a drawn line as an area, but no dot", () => {
    const ring = Array.from({ length: 40 }, (_, i) => ({ x: 0.5 + 0.3 * Math.cos(i / 6.4), y: 0.5 + 0.3 * Math.sin(i / 6.4) }));
    expect(areaFrom(ring)!.length).toBeGreaterThan(20);
    expect(areaFrom(ring.map((p) => ({ x: 0.5 + (p.x - 0.5) / 60, y: 0.5 + (p.y - 0.5) / 60 })))).toBeNull();
  });
});

describe("the list", () => {
  const list: CountEntry[] = [
    { id: "a", at: "2026-12-23T09:15:02+08:00", note: "A3 <1>", kinds: [{ name: "48 mm", look: 0, count: 48 }, { name: "60 mm", look: 1, count: 12 }], picture: "a.jpg", width: 4, height: 3 },
    { id: "b", at: "2026-12-23T09:20:40+08:00", note: "", kinds: [{ name: "48 mm", look: 0, count: 52 }], picture: "b.jpg", width: 4, height: 3 },
  ];
  it("goes out as a table that spreadsheets can read", () => {
    const [sheet] = readWorkbook(unzipSync(countWorkbook(list, { time: "時間", name: "名稱", count: "數量", note: "備註", total: "合計", sheet: "拍照計數" })), { rows: 20, columns: 9 });
    expect(sheet!.name).toBe("拍照計數");
    expect(sheet!.rows.map((r) => r.map((c) => c?.text ?? ""))).toEqual([
      ["時間", "名稱", "數量", "備註"],
      ["2026-12-23 09:15", "48 mm", "48", "A3 <1>"],
      ["2026-12-23 09:15", "60 mm", "12", "A3 <1>"],
      ["2026-12-23 09:20", "48 mm", "52"],
      ["合計", "", "112", ""],
    ].map((r) => expect.arrayContaining(r)));
    expect(sheet!.rows[0]![0]!.bold).toBe(true);
  });
  it("goes out as text, sums names, and survives a broken file", () => {
    expect(countText(list, (n) => `共 ${n}`)).toBe("A3 <1>  48 mm 48, 60 mm 12  = 60\n48 mm 52\n共 112");
    expect(byName(list)).toEqual([{ name: "48 mm", count: 100 }, { name: "60 mm", count: 12 }]);
    expect(readEntries(JSON.stringify(list))).toHaveLength(2);
    expect(readEntries('[{"id":1}]')).toEqual([]);
    expect(readEntries("{")).toEqual([]);
  });
});
