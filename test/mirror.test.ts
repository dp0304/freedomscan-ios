import { describe, expect, it } from "vitest";
import { checkMirror, emptyMirror, foldersTo, parseMirror, planMirror, spareFolders, toMirror, type MirrorDoc, type MirrorState } from "../src/lib/library/mirror.ts";

const doc = (id: string, path: string, rev: string | null = "1"): MirrorDoc => ({ id, path, rev, bytes: 10 });

/** Carries a plan out on a pretended folder, the way `src/native/mirror.ts` does, and fails when a file is overwritten. */
function apply(docs: MirrorDoc[], state: MirrorState, disk: Map<string, string>): MirrorState {
  const files = { ...state.files };
  const plan = planMirror(docs, state);
  const at = (p: string) => [...disk.keys()].find((k) => k.toLowerCase() === p.toLowerCase());
  for (const s of plan.remove) {
    disk.delete(at(s.path)!);
    delete files[s.id];
  }
  for (const s of plan.move) {
    if (at(s.to) && at(s.to) !== at(s.from)) throw new Error(`move onto ${s.to}`);
    const body = disk.get(at(s.from)!)!;
    disk.delete(at(s.from)!);
    disk.set(s.to, body);
    files[s.id] = { ...files[s.id]!, want: s.to, path: s.to };
  }
  for (const s of plan.copy) {
    if (at(s.path) && (s.over === null || disk.get(at(s.path)!)!.split("@")[0] !== s.id)) throw new Error(`copy onto ${s.path}`);
    const d = docs.find((x) => x.id === s.id)!;
    disk.set(s.path, `${d.id}@${d.rev}`);
    files[s.id] = { want: d.path, path: d.path, rev: d.rev!, bytes: d.bytes };
  }
  return { ...state, files };
}

describe("copy in a phone folder", () => {
  it("leaves sensitive documents out, and waits for new ones until they are read", () => {
    const at = (minutes: number) => new Date(1_800_000_000_000 - minutes * 60_000).toISOString();
    const docs = [
      { id: "passport", sensitivity: "sensitive", capturedAt: at(900) },
      { id: "menu", sensitivity: "normal", capturedAt: at(900) },
      { id: "just scanned", sensitivity: "normal", capturedAt: at(0.1) },
      { id: "never read", sensitivity: "normal", capturedAt: at(11) },
      { id: "from tomorrow", sensitivity: "normal", capturedAt: at(-1440) },
    ];
    const unread = (id: string) => id !== "menu";
    const of = (sensitive: boolean) => toMirror(docs, { sensitive, unread, now: 1_800_000_000_000 });
    expect(of(false).mine.map((d) => d.id)).toEqual(["menu", "never read", "from tomorrow"]);
    expect(of(false)).toMatchObject({ left: 1, waiting: 1 });
    expect(of(true).mine).toHaveLength(5);
    expect(toMirror(docs, { sensitive: false, unread: () => false, now: 1_800_000_000_000 })).toMatchObject({ left: 1, waiting: 0 });
  });

  it("follows new documents, edits, names, moves and deletions", () => {
    const disk = new Map<string, string>();
    let s = apply([doc("a", "發票/a.pdf"), doc("b", "b.pdf"), doc("c", "c.pdf"), doc("d", "d.pdf")], emptyMirror("t"), disk);
    expect([...disk.keys()].sort()).toEqual(["b.pdf", "c.pdf", "d.pdf", "發票/a.pdf"]);
    // a moved and edited, b trashed, c takes b's old name, d only changes capitals
    const next = [doc("a", "2026/a.pdf", "2"), doc("c", "b.pdf"), doc("d", "D.pdf")];
    s = apply(next, s, disk);
    expect(Object.fromEntries(disk)).toEqual({ "2026/a.pdf": "a@2", "b.pdf": "c@1", "D.pdf": "d@1" });
    expect(planMirror(next, s)).toEqual({ remove: [], move: [], copy: [] });
  });

  it("two documents that change names with each other keep their content", () => {
    const disk = new Map<string, string>();
    const s = apply([doc("a", "a.pdf"), doc("b", "b.pdf")], emptyMirror("t"), disk);
    apply([doc("a", "b.pdf"), doc("b", "A.pdf")], s, disk);
    expect(Object.fromEntries(disk)).toEqual({ "b.pdf": "a@1", "A.pdf": "b@1" });
  });

  it("keeps the old copy while a new PDF is being written, and copies nothing that is not there yet", () => {
    const s: MirrorState = { ...emptyMirror("t"), files: { a: { want: "a.pdf", path: "a.pdf", rev: "1", bytes: 10 } } };
    expect(planMirror([doc("a", "a.pdf", null), doc("n", "n.pdf", null)], s)).toEqual({ remove: [], move: [], copy: [] });
  });

  it("repairs what was deleted or cut off in the folder, and leaves folders it did not look at alone", () => {
    const file = (path: string) => ({ want: path, path, rev: "1", bytes: 10 });
    const s: MirrorState = { ...emptyMirror("t"), files: { a: file("x/a.pdf"), b: file("x/b.pdf"), c: file("x/c.pdf"), d: file("y/d.pdf"), e: file("z/e.pdf") } };
    const checked = checkMirror(s, new Map([["x", [{ name: "A.pdf", folder: false, size: 10 }, { name: "b.pdf", folder: false, size: 3 }]], ["y", null]]));
    const plan = planMirror([doc("a", "x/a.pdf"), doc("b", "x/b.pdf"), doc("c", "x/c.pdf"), doc("d", "y/d.pdf"), doc("e", "z/e.pdf")], checked);
    expect(plan.copy).toEqual([{ id: "b", path: "x/b.pdf", over: "x/b.pdf" }, { id: "c", path: "x/c.pdf", over: null }, { id: "d", path: "y/d.pdf", over: null }]);
    expect(plan.remove.length + plan.move.length).toBe(0);
  });

  it("gives up empty folders from the inside out", () => {
    const s: MirrorState = { tree: "t", folders: ["a", "a/b", "a/b/c", "k"], files: { x: { want: "k/x.pdf", path: "k/x.pdf", rev: "1", bytes: 1 } } };
    expect(spareFolders(s)).toEqual(["a/b/c", "a/b", "a"]);
    expect(foldersTo("a/b/x.pdf")).toEqual(["a/b", "a"]);
  });

  it("another folder, or a damaged list, starts from nothing", () => {
    const s: MirrorState = { ...emptyMirror("t"), folders: ["a"] };
    expect(parseMirror(JSON.stringify(s), "t")).toEqual(s);
    expect(parseMirror(JSON.stringify(s), "other")).toEqual(emptyMirror("other"));
    expect(parseMirror("{oops", "t")).toEqual(emptyMirror("t"));
  });
});
