import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepSame } from "../src/lib/keep-same.ts";
import { LibraryChanges } from "../src/lib/library/changes.ts";

describe("keepSame", () => {
  const doc = (id: string, title: string) => ({ id, title, tags: ["a"], meta: { fields: [{ key: "k", value: 1 }] } });

  it("gives the old value back when nothing changed", () => {
    const was = { docs: [doc("1", "x"), doc("2", "y")], soon: new Set(["1"]), folder: null };
    expect(keepSame(was, structuredClone(was))).toBe(was);
  });

  it("keeps the records that did not change, wherever they moved", () => {
    const was = [doc("1", "x"), doc("2", "y"), doc("3", "z")];
    const now = keepSame(was, [doc("0", "new"), doc("1", "x"), doc("3", "other")]);
    expect(now.map((d) => d.title)).toEqual(["new", "x", "other"]);
    expect(now[1]).toBe(was[0]);
    expect(now[2]).not.toBe(was[2]);
    expect(now[2]!.meta).toBe(was[2]!.meta);
    expect(keepSame(was, [was[1]!, was[0]!, was[2]!])).not.toBe(was);
  });

  it("sees what was added, taken away or set to nothing", () => {
    expect(keepSame({ a: 1, b: undefined }, { a: 1 })).toEqual({ a: 1 });
    const now = keepSame({ a: 1 }, { a: 1, b: undefined } as Record<string, unknown>);
    expect("b" in now).toBe(true);
    expect(keepSame([1, 2, 3], [1, 2])).toEqual([1, 2]);
    expect(keepSame(new Set(["a"]), new Set(["b"]))).toEqual(new Set(["b"]));
    expect(keepSame(null, [1])).toEqual([1]);
    expect(keepSame([1], null)).toBeNull();
    const when = new Date(5);
    expect(keepSame(new Date(4), when)).toBe(when);
  });
});

describe("changes of the library", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("counts a burst once, and what the user did at once", () => {
    const changes = new LibraryChanges(250);
    const heard = vi.fn();
    const stop = changes.subscribe(heard);
    for (let i = 0; i < 5; i++) changes.tellSoon();
    expect(heard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(heard).toHaveBeenCalledTimes(1);
    changes.tellSoon();
    changes.tell();
    expect(heard).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    changes.tell();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
