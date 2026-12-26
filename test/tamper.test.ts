import { describe, expect, it } from "vitest";
import type { PdfTraces } from "@freedomscan/pdf/traces";
import type { Box } from "@freedomscan/schema";
import { boxIn, findingsOf, markOf, notesOf, numbered, ofPdfFile, ofPdfPage, ofPicture, spotAt, turnBox, turnBy, type PageReport, type TamperFound } from "../src/lib/tamper/report.ts";

const found = (over: Partial<TamperFound> = {}): TamperFound => ({ width: 1000, height: 1400, level: "none", spots: [], notes: [], heat: null, ...over });
const traces = (over: Partial<PdfTraces> = {}): PdfTraces => ({ signs: [], scans: [], additions: 0, signed: false, ...over });
const page = (key: string, over: Partial<PageReport> = {}): PageReport => ({ key, source: "photo", shown: null, level: "none", signs: [], notes: [], heat: null, ...over });
const near = (b: Box) => b.map((v) => Math.round(v * 1000) / 1000);

describe("places on a page", () => {
  it("turns with the page", () => {
    const b: Box = [0.1, 0.2, 0.3, 0.25];
    expect(near(turnBox(b, 90))).toEqual([0.75, 0.1, 0.8, 0.3]);
    expect(near(turnBox(turnBox(b, 90), 90))).toEqual(near(turnBox(b, 180)));
    expect(near(turnBox(turnBox(b, 180), 180))).toEqual(b);
    expect(near(turnBox(turnBox(b, 270), 90))).toEqual(b);
    expect([turnBy(270, 180), turnBy(0, 0), turnBy(90, 270)]).toEqual([90, 0, 0]);
  });
  it("lies within the picture it was found in, and never beyond the page", () => {
    expect(near(boxIn([0.1, 0, 0.9, 0.5], [0.5, 0.5, 1, 1]))).toEqual([0.5, 0.25, 0.9, 0.5]);
    expect(near(boxIn([-0.1, 0, 1.1, 1], [0, 0, 1, 1]))).toEqual([0, 0, 1, 1]);
  });
});

describe("what the picture check says", () => {
  it("counts a copy once, though it is found from both ends", () => {
    const [a, b]: Box[] = [[0.1, 0.1, 0.2, 0.12], [0.6, 0.7, 0.7, 0.72]];
    const r = ofPicture(found({ level: "likely_edited", spots: [{ box: b!, why: ["copied", "compression"], score: 0.96, twin: a! }, { box: a!, why: ["copied"], score: 0.9, twin: b! }] }));
    expect(r.signs).toHaveLength(1);
    expect(r.signs[0]).toMatchObject({ box: b, twin: a, why: ["copied", "compression"], strong: true });
  });
  it("does not call two equal figures of one number a copy", () => {
    const r = ofPicture(found({ level: "likely_edited", spots: [{ box: [0.5, 0.5, 0.6, 0.52], why: ["compression", "copied"], score: 0.98, twin: [0.57, 0.5, 0.59, 0.52] }] }));
    expect(r.signs).toEqual([{ box: [0.5, 0.5, 0.6, 0.52], why: ["compression"], strong: true, score: 0.98 }]);
  });
  it("reads the date as cameras write it", () => {
    const r = ofPicture(found({ notes: [{ code: "changed_later", detail: "2026:12:01 09:30:00" }, { code: "editor", detail: "Adobe Photoshop 25.0" }, { code: "resaved" }] }));
    expect(r.notes).toEqual([{ code: "changed_later", to: "2026-12-01T09:30:00" }, { code: "editor", name: "Adobe Photoshop 25.0" }, { code: "resaved" }]);
  });
});

describe("what the PDF check says", () => {
  const signs: PdfTraces["signs"] = [
    { kind: "covered", page: 0, box: [0.6, 0.3, 0.7, 0.32], before: "12,000", after: "92,000" },
    { kind: "changed", page: 0, box: [0.61, 0.3, 0.7, 0.32], before: "12,000", after: "92,000" },
    { kind: "mixed", page: 1, box: [0.1, 0.1, 0.2, 0.12], before: "", after: "92,000" },
    { kind: "covered", page: 2, box: [0.1, 0.5, 0.4, 0.52], before: "A123456789", after: "" },
  ];
  it("tells the same place once, with all reasons", () => {
    const r = ofPdfPage(traces({ signs }), 0, 0);
    expect(r).toMatchObject({ level: "likely_edited", signs: [{ why: ["covered", "changed"], strong: true, before: "12,000", after: "92,000" }] });
    expect(r.signs).toHaveLength(1);
  });
  it("is careful with what a form or a blacked-out number looks like", () => {
    expect(ofPdfPage(traces({ signs }), 1, 0)).toMatchObject({ level: "look_closer", signs: [{ why: ["mixed"], strong: false }] });
    expect(ofPdfPage(traces({ signs }), 2, 90)).toMatchObject({ level: "look_closer", signs: [{ why: ["covered"], strong: false, before: "A123456789" }] });
    expect(near(ofPdfPage(traces({ signs }), 2, 90).signs[0]!.box)).toEqual([0.48, 0.1, 0.5, 0.4]);
  });
  it("tells the history of the file, not the two seconds it took to write", () => {
    expect(ofPdfFile(traces({ created: "2026-11-01T10:00:00", modified: "2026-11-01T10:00:02" }))).toEqual([]);
    expect(ofPdfFile(traces({ editor: "iLovePDF", created: "2026-11-01T10:00:00", modified: "2026-12-01T09:00:00", additions: 2, pagesBefore: 3, signed: true }))).toEqual([
      { code: "editor", name: "iLovePDF" },
      { code: "changed_later", from: "2026-11-01T10:00:00", to: "2026-12-01T09:00:00" },
      { code: "additions", count: 2 },
      { code: "pages_before", count: 3 },
      { code: "signed" },
    ]);
  });
});

describe("the whole document", () => {
  const sign = (box: Box, strong = false) => ({ box, why: ["text" as const], strong });
  const reports = [page("b", { signs: [sign([0.5, 0.6, 0.6, 0.62]), sign([0.1, 0.2, 0.2, 0.22], true)], notes: [{ code: "resaved" }] }), page("a", { signs: [sign([0.7, 0.3, 0.8, 0.32]), sign([0.1, 0.305, 0.2, 0.325])], notes: [{ code: "resaved" }] })];
  const spots = numbered(reports, ["a", "x", "b"]);
  it("numbers the places through the pages, in reading order", () => {
    expect(spots.map((s) => [s.n, s.key, s.page, s.box[0]])).toEqual([[1, "a", 1, 0.1], [2, "a", 1, 0.7], [3, "b", 3, 0.1], [4, "b", 3, 0.5]]);
  });
  it("says a note once", () => expect(notesOf(reports)).toEqual([{ code: "resaved" }]));
  it("finds the place under a finger", () => {
    const here = spots.filter((s) => s.key === "a");
    expect(spotAt(here, 0.21, 0.32, 0.7)?.n).toBe(1);
    expect(spotAt(here, 0.5, 0.8, 0.7)).toBeNull();
  });
  it("gives the AI places, reasons and words, and knows its answer again", () => {
    const all = findingsOf([{ ...spots[0]!, why: ["covered", "changed"], before: "12,000", after: "92,000" }], [{ code: "editor", name: "iLovePDF" }, { code: "additions", count: 2 }]);
    expect(all).toMatchObject([{ code: "covered+changed", page: 1, note: 'before: "12,000", now: "92,000"' }, { code: "editor", note: "iLovePDF" }, { code: "additions", note: "2" }]);
    expect(markOf(all)).toBe(markOf(structuredClone(all)));
    expect(markOf(all)).not.toBe(markOf(all.slice(1)));
  });
});
