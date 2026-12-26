import { templatesIn } from "@freedomscan/studio/compose/registry";
import { describe, expect, it } from "vitest";
import { easter, lunarDay, nthSunday, upcoming } from "../src/lib/pictures/holidays.ts";
import { phrases } from "../src/lib/pictures/phrases.ts";

const dateOf = (card: string, today: string, country: string) => upcoming(today, country).find((u) => u.card === card)?.date;

describe("holidays of the greeting cards", () => {
  it("puts the nearest one first", () => {
    const list = upcoming("2026-12-23", "TW");
    expect(list.slice(0, 3)).toEqual([
      { card: "card-christmas", date: "2026-12-25", days: 2 },
      { card: "card-new-year", date: "2027-01-01", days: 9 },
      { card: "card-spring-festival", date: "2027-02-06", days: 45 },
    ]);
    expect(list).toHaveLength(10);
  });

  it("knows the lunar days, also after a leap month", () => {
    expect(lunarDay(2026, 1, 1)).toBe("2026-02-17");
    expect(lunarDay(2027, 1, 1)).toBe("2027-02-06");
    expect(lunarDay(2027, 5, 5)).toBe("2027-06-09");
    expect(lunarDay(2027, 8, 15)).toBe("2027-09-15");
    // 2025 had a second sixth month.
    expect(lunarDay(2025, 8, 15)).toBe("2025-10-06");
    expect(lunarDay(2060, 1, 1)).toBeNull();
  });

  it("follows the country where the day differs", () => {
    expect(dateOf("card-fathers-day", "2027-01-10", "TW")).toBe("2027-08-08");
    expect(dateOf("card-fathers-day", "2027-01-10", "CN")).toBe("2027-06-20");
    expect(dateOf("card-fathers-day", "2027-01-10", "AU")).toBe("2027-09-05");
    expect(dateOf("card-teachers-day", "2027-01-10", "TW")).toBe("2027-09-28");
    expect(dateOf("card-teachers-day", "2027-01-10", "CN")).toBe("2027-09-10");
    expect(dateOf("card-mothers-day", "2027-01-10", "TW")).toBe("2027-05-09");
    expect(dateOf("card-mothers-day", "2027-01-10", "GB")).toBe("2027-03-07");
    expect(easter(2027)).toBe("2027-03-28");
    expect(nthSunday(2026, 5, 2)).toBe("2026-05-10");
  });

  it("keeps New Year wishes a few days and then moves on to the next year", () => {
    expect(dateOf("card-spring-festival", "2027-02-10", "TW")).toBe("2027-02-06");
    expect(dateOf("card-spring-festival", "2027-02-20", "TW")).toBe("2028-01-26");
    expect(dateOf("card-christmas", "2026-12-26", "TW")).toBe("2027-12-25");
  });
});

describe("ready messages", () => {
  it("has several for every card in every language, none too long for the card", () => {
    for (const t of templatesIn("card")) {
      const most = t.slots.find((s) => s.key === "message")?.max ?? 90;
      for (const lang of ["zh-Hant", "zh-Hans", "en"] as const) {
        const list = phrases(t.id, lang);
        expect(new Set(list).size, t.id).toBeGreaterThanOrEqual(4);
        for (const p of list) expect(p.length, p).toBeLessThanOrEqual(lang === "en" ? most + 40 : most);
      }
    }
  });
});
