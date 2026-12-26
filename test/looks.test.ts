import { FILTER_MODES } from "@freedomscan/imaging/modes";
import { describe, expect, it } from "vitest";
import { LOOKS, looksWith } from "../src/lib/looks.ts";

describe("looksWith", () => {
  it("offers the same row for every look in it", () => {
    for (const f of LOOKS) expect(looksWith(f)).toEqual(LOOKS);
  });
  it("puts a look of an earlier version next to the first one, where the row opens", () => {
    const old = FILTER_MODES.filter((f) => !LOOKS.includes(f));
    expect(old.length).toBeGreaterThan(0);
    for (const f of old) {
      expect(looksWith(f).indexOf(f)).toBe(1);
      expect(looksWith(f)).toHaveLength(LOOKS.length + 1);
      expect(looksWith(f)[0]).toBe(LOOKS[0]);
    }
  });
});
