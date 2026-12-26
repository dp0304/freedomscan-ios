import type { Layer, TextLayer } from "@freedomscan/studio/types";
import { describe, expect, it } from "vitest";
import { change, changedKeys, copyOnto, drawn, dropLayer, freeCorner, layerOf, lifted, marginOf, patchLayer, putLayer, redo, repaint, settle, startEdit, undo, watermarkOf, withMargin, withWatermark, type PageDraft } from "../src/lib/editor.ts";
import { markNames, noMarks, withoutMarks } from "../src/lib/mask.ts";

const page = (key: string, uri = `file:///${key}.jpg`, h = 1414): PageDraft => ({ key, image: { uri, width: 1000, height: h }, layers: [], assets: {} });
const text = (id: string, cy = 100): TextLayer => ({ id, kind: "text", text: "x", font: "sans", size: 20, weight: 400, color: "#000", align: "left", cx: 100, cy, w: 40, h: 30, rotation: 0 });
const mark = (id: string): Layer => ({ id, kind: "watermark", text: "copy", font: "sans", weight: 700, color: "#000", size: 30, rotation: -30, mode: "tile", gapX: 10, gapY: 10 });

describe("editing pages", () => {
  it("takes back and brings back, and says on which page", () => {
    let s = startEdit([page("a"), page("b")]);
    s = change(s, "a", ["a"], (p) => putLayer(p, text("t1")));
    s = change(s, "b", ["b"], (p) => putLayer(p, text("t2")));
    expect(changedKeys(s)).toEqual(["a", "b"]);
    const one = undo(s)!;
    expect(one.page).toBe("b");
    expect(changedKeys(one.state)).toEqual(["a"]);
    const two = undo(one.state)!;
    expect(two.page).toBe("a");
    expect(changedKeys(two.state)).toEqual([]);
    expect(undo(two.state)).toBeNull();
    const again = redo(redo(two.state)!.state)!;
    expect(again.page).toBe("b");
    expect(changedKeys(again.state)).toEqual(["a", "b"]);
    expect(redo(again.state)).toBeNull();
  });

  it("joins what belongs together until it is settled", () => {
    let s = change(startEdit([page("a")]), "a", ["a"], (p) => putLayer(p, text("t")));
    for (const v of ["a", "ab", "abc"]) s = change(s, "a", ["a"], (p) => patchLayer(p, "t", (l) => ({ ...(l as TextLayer), text: v })), "text:t");
    expect(s.past.length).toBe(2);
    s = change(settle(s), "a", ["a"], (p) => patchLayer(p, "t", (l) => ({ ...(l as TextLayer), text: "abcd" })), "text:t");
    expect(s.past.length).toBe(3);
    expect((layerOf(undo(s)!.state.draft["a"], "t") as TextLayer).text).toBe("abc");
  });

  it("forgets a step that came to nothing", () => {
    const s = startEdit([page("a")]);
    let typed = change(s, "a", ["a"], (p) => putLayer(p, text("t")), "text:t");
    typed = settle(change(typed, "a", ["a"], (p) => dropLayer(p, "t"), "text:t"));
    expect(typed.past.length).toBe(0);
    expect(changedKeys(typed)).toEqual([]);
  });

  it("does nothing when nothing changed", () => {
    const s = startEdit([page("a")]);
    expect(change(s, "a", ["a"], (p) => p)).toBe(s);
    expect(change(s, "a", ["a"], (p) => dropLayer(p, "none"))).toBe(s);
    expect(change(s, "a", ["zz"], (p) => ({ ...p }))).toBe(s);
  });

  it("a page that was drawn late has its picture in every step", () => {
    let s = change(startEdit([page("a", ""), page("b")]), "a", ["a", "b"], (p) => withWatermark(p, mark("w") as never));
    s = drawn(s, "a", { uri: "file:///drawn.jpg", width: 900, height: 1200 });
    expect(s.draft["a"]!.image.uri).toBe("file:///drawn.jpg");
    expect(undo(s)!.state.draft["a"]!.image.uri).toBe("file:///drawn.jpg");
    expect(changedKeys(undo(s)!.state)).toEqual([]);
  });

  it("what is taken off the picture to be edited is no change, and no step loses it", () => {
    let s = change(startEdit([page("a"), page("b")]), "a", ["a"], (p) => putLayer(p, text("t")));
    s = lifted(s, "a", { uri: "file:///bare.jpg", width: 1000, height: 1414 }, [text("form:x1")]);
    expect(s.draft.a!.layers.map((l) => l.id)).toEqual(["form:x1", "t"]);
    expect(s.draft.b!.image.uri).toBe("file:///b.jpg");
    const back = undo(s)!.state;
    expect(back.draft.a!.layers.map((l) => l.id)).toEqual(["form:x1"]);
    expect(back.draft.a!.image.uri).toBe("file:///bare.jpg");
    expect(changedKeys(back)).toEqual([]);
    expect(redo(back)!.state.draft.a!.layers.map((l) => l.id)).toEqual(["form:x1", "t"]);
  });

  it("an edit that ends where it began is no change", () => {
    let s = startEdit([page("a")]);
    s = change(s, "a", ["a"], (p) => putLayer(p, text("t")));
    s = change(s, "a", ["a"], (p) => dropLayer(p, "t"));
    expect(s.past.length).toBe(2);
    expect(changedKeys(s)).toEqual([]);
  });

  it("one watermark per page, under everything else, and one of each margin text", () => {
    let p = putLayer(page("a"), text("t"));
    p = withWatermark(p, mark("w1") as never);
    p = withWatermark(p, { ...(mark("w2") as never as object), text: "other" } as never);
    expect(p.layers.map((l) => l.kind)).toEqual(["watermark", "text"]);
    expect(watermarkOf(p)).toMatchObject({ id: "w1", text: "other" });
    expect(watermarkOf(withWatermark(p, null))).toBeNull();
    const m = { id: "m", kind: "margin", text: "{page} / {pages}", at: "bottom-center", font: "sans", size: 17, weight: 400, color: "#000" } as const;
    p = withMargin(p, "number", { ...m });
    p = withMargin(p, "number", { ...m, id: "n", at: "bottom-right" });
    expect(marginOf(p, "number")).toMatchObject({ id: "m", at: "bottom-right" });
    expect(freeCorner(p, "bottom-right")).toBe("bottom-center");
    expect(freeCorner(p, "top-center")).toBe("top-center");
    expect(marginOf(withMargin(p, "number", null), "number")).toBeNull();
  });

  it("a copied layer stays on a shorter page", () => {
    const p = copyOnto(page("b", "file:///b.jpg", 700), text("t", 1300), "t2");
    expect(layerOf(p, "t2")).toMatchObject({ cy: 685, w: 40 });
  });
});

describe("changing the picture of a page", () => {
  const next = (uri: string) => ({ uri, width: 2000, height: 2828 });
  const read = { from: "ocr" as const, text: "abc", words: [] };

  it("is one step, with what is written on it", () => {
    let s = repaint(startEdit([page("a"), page("b")]), "a", "file:///a.jpg", next("file:///a1.jpg"), read);
    s = repaint(s, "a", "file:///a1.jpg", next("file:///a2.jpg"), null);
    expect(changedKeys(s)).toEqual(["a"]);
    expect(s.draft["a"]).toMatchObject({ image: { uri: "file:///a2.jpg", width: 2000 }, text: null });
    const one = undo(s)!.state;
    expect(one.draft["a"]).toMatchObject({ image: { uri: "file:///a1.jpg" }, text: { text: "abc" } });
    const none = undo(one)!.state;
    expect(none.draft["a"]!.text).toBeUndefined();
    expect(changedKeys(none)).toEqual([]);
  });

  it("does not bring back what was undone in the meantime", () => {
    const s = repaint(startEdit([page("a")]), "a", "file:///a.jpg", next("file:///a1.jpg"), null);
    const back = undo(s)!.state;
    expect(repaint(back, "a", "file:///a1.jpg", next("file:///a2.jpg"), null)).toBe(back);
  });

  it("keeps the layers that lie on it", () => {
    const s = repaint(change(startEdit([page("a")]), "a", ["a"], (p) => putLayer(p, text("t"))), "a", "file:///a.jpg", next("file:///a1.jpg"), null);
    expect(layerOf(s.draft["a"], "t")).not.toBeNull();
  });
});

describe("marks of the eraser", () => {
  const stroke = (x: number) => ({ points: [x, 10, x + 40, 12], width: 30 });
  const all = { strokes: [stroke(1), stroke(2)], boxes: [[5, 5, 20, 10] as [number, number, number, number]] };

  it("leaves out what is done, and nothing else", () => {
    const [first, , box] = markNames(all);
    expect(withoutMarks(all, new Set([first!, box!]))).toEqual({ strokes: [stroke(2)], boxes: [] });
    expect(withoutMarks(all, new Set(["x"]))).toBe(all);
    expect(noMarks(withoutMarks(all, new Set(markNames(all))))).toBe(true);
    expect(noMarks(undefined)).toBe(true);
  });

  it("knows a mark again after its way through the canvas", () => {
    expect(markNames(JSON.parse(JSON.stringify(all)))).toEqual(markNames(all));
  });
});
