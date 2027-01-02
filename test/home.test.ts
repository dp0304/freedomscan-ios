import { USE_CASE_CAMERA_MODE } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { amountOf, buildUseProfile, firstWord, folderPreviews, homeView, isJustNow, SHELF, type Word, WORDS } from "../src/lib/home.ts";
import { commonTools } from "../src/lib/tools.ts";

describe("use profile (§7.4)", () => {
  it("no uses → generic shortcuts and Document mode", () => {
    const p = buildUseProfile([]);
    expect(p.shortcuts).toEqual(["scan", "id_front_back", "extract_text", "compress_to_size"]);
    expect(p.cameraDefaultMode).toBe("document");
  });

  it("first selected use decides the camera mode; 4 shortcuts, the rest under More", () => {
    const p = buildUseProfile(["study", "household"]);
    expect(p.cameraDefaultMode).toBe(USE_CASE_CAMERA_MODE.study);
    expect(p.shortcuts).toHaveLength(4);
    expect(new Set([...p.shortcuts, ...p.moreShortcuts]).size).toBe(p.shortcuts.length + p.moreShortcuts.length);
  });
});

const at = (day: number, hour = 9) => `2026-12-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;
const doc = (id: string, day: number, hour?: number) => ({ id, capturedAt: at(day, hour) });
const left = (id: string, day: number, hour?: number) => ({ id, at: at(day, hour) });

describe("the home screen", () => {
  it("has nothing in front only when there is nothing at all", () => {
    expect(homeView({ waiting: [], recent: [], due: [] })).toEqual({ first: null, waiting: [], shelf: [] });
    expect(homeView({ waiting: [left("s", 1)], recent: [], due: [] }).first).toEqual({ kind: "waiting", item: left("s", 1) });
  });

  it("puts the newest paper in front and the others below, each once", () => {
    const v = homeView({ waiting: [], recent: [doc("c", 20), doc("b", 19), doc("a", 18)], due: [] });
    expect(v.first).toEqual({ kind: "doc", doc: doc("c", 20) });
    expect(v.shelf.map((d) => d.id)).toEqual(["b", "a"]);
  });

  it("what is due soon stands right behind the newest paper, however old it is", () => {
    const recent = [doc("e", 20), doc("d", 19), doc("c", 18), doc("b", 17)];
    const v = homeView({ waiting: [], recent, due: [doc("old", 1), doc("b", 17)] });
    expect(v.shelf.map((d) => d.id)).toEqual(["d", "old", "b", "c"]);
    // The paper in front says so itself, and the one behind it isn't shown twice.
    expect(homeView({ waiting: [], recent, due: [doc("e", 20), doc("d", 19)] }).shelf.map((d) => d.id)).toEqual(["d", "c", "b"]);
  });

  it("never loses a paper that is due behind a long list", () => {
    const recent = Array.from({ length: SHELF + 1 }, (_, i) => doc(`n${i}`, 20, 20 - (i % 20)));
    const v = homeView({ waiting: [], recent, due: [doc("bill", 1)] });
    expect(v.shelf).toHaveLength(SHELF);
    expect(v.shelf[1]?.id).toBe("bill");
  });

  it("keeps every scan and edit nobody saved: the latest in front when it is what somebody was just doing", () => {
    const waiting = [left("s1", 10), left("s3", 21), left("s2", 12)];
    const v = homeView({ waiting, recent: [doc("a", 20)], due: [] });
    expect(v.first).toEqual({ kind: "waiting", item: left("s3", 21) });
    expect(v.waiting.map((w) => w.id)).toEqual(["s2", "s1"]);
    expect(v.shelf.map((d) => d.id)).toEqual(["a"]);
    // A paper that came in later stands in front; all the others still wait below it.
    const later = homeView({ waiting, recent: [doc("a", 22)], due: [] });
    expect(later.first).toEqual({ kind: "doc", doc: doc("a", 22) });
    expect(later.waiting.map((w) => w.id)).toEqual(["s3", "s2", "s1"]);
  });

  it("compares moments, not how they are written", () => {
    const v = homeView({ waiting: [{ id: "s", at: "2026-12-20T09:30:00.000+08:00" }], recent: [{ id: "a", capturedAt: "2026-12-20T02:00:00.000Z" }], due: [] });
    expect(v.first?.kind).toBe("doc");
  });

  it("just scanned is true for an hour", () => {
    const now = new Date("2026-12-20T10:00:00Z");
    expect(isJustNow("2026-12-20T09:01:00Z", now)).toBe(true);
    expect(isJustNow("2026-12-20T08:59:00Z", now)).toBe(false);
    expect(isJustNow("2026-12-25T10:00:00Z", now)).toBe(false);
    expect(isJustNow("", now)).toBe(false);
  });

  it("shows a sum on receipts, invoices and bills, and none that is private", () => {
    const paper = (type: string, key: string, value: unknown, sensitivity = "normal") => ({ type, sensitivity, meta: { fields: [{ key, value }] } }) as never;
    expect(amountOf(paper("receipt", "total", 128.6))?.value).toBe(128.6);
    expect(amountOf(paper("receipt", "total", "1,428.00"))?.value).toBe(1428);
    expect(amountOf(paper("bill", "amountDue", 50))?.value).toBe(50);
    expect(amountOf(paper("bill", "amountDue", 50, "sensitive"))).toBeNull();
    for (const nothing of ["", "abc", null, undefined, 0]) expect(amountOf(paper("receipt", "total", nothing))).toBeNull();
    expect(amountOf(paper("payslip", "total", 5000))).toBeNull();
  });

  it("says one thing at a time, and the next one after it", () => {
    const has = Object.fromEntries(WORDS.map((w) => [w, true])) as Record<Word, boolean>;
    const said: Word[] = [];
    for (let w = firstWord(has); w; w = firstWord(has)) {
      said.push(w);
      has[w] = false;
    }
    expect(said).toEqual([...WORDS]);
  });
});

describe("what people do most", () => {
  it("the user's purposes first, then the usual ones, seven in all", () => {
    expect(commonTools(buildUseProfile([]))).toEqual(["no_handwriting", "word", "text", "sign", "id_card", "translate", "compress"]);
    const study = commonTools(buildUseProfile(["study"]));
    expect(study.slice(0, 2)).toEqual(["no_handwriting", "book"]);
    expect(new Set(study).size).toBe(7);
    // "scan" is the scan button's job.
    expect(commonTools(buildUseProfile(["work"]))).not.toContain("scan");
    // A choice made in settings wins.
    expect(commonTools(buildUseProfile(["work"]), ["qr_scan", "count"])).toEqual(["qr_scan", "count"]);
  });
});

describe("folders", () => {
  it("folder previews count subfolders and pick the three newest documents", () => {
    const folders = [
      { id: "a", path: "Finance", parentId: null },
      { id: "b", path: "Finance/Receipts", parentId: "a" },
      { id: "c", path: "Inbox", parentId: null },
    ];
    const docs = [
      { id: "1", folderPath: "Finance", capturedAt: "2026-01-01T10:00:00" },
      { id: "2", folderPath: "Finance/Receipts", capturedAt: "2026-03-01T10:00:00" },
      { id: "3", folderPath: "Finance", capturedAt: "2026-02-01T10:00:00" },
      { id: "4", folderPath: "Finance/Receipts", capturedAt: "2026-04-01T10:00:00" },
      { id: "5", folderPath: "Financeship", capturedAt: "2026-05-01T10:00:00" },
    ];
    const p = folderPreviews(folders, docs);
    expect(p.map((f) => f.folder.id)).toEqual(["a", "c"]);
    expect(p[0]).toMatchObject({ count: 4, previews: [{ id: "4" }, { id: "2" }, { id: "3" }] });
    expect(p[1]).toMatchObject({ count: 0, previews: [] });
  });
});
