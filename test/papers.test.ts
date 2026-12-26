import { sampleContent, templateInfo, templatesIn } from "@freedomscan/studio/compose/registry";
import { describe, expect, it } from "vitest";
import { TITLES } from "../freedomscan/packages/studio/src/compose/resume/content.ts";
import { byColumn, cleaned, daysOf, fieldsOf, firstValues, groupOf, groupsOf, isFilled, isSensitive, missing, monthOf, monthValue, orderOnPage, spotAt, stays, summary, titleOf, withDays, wordAt, type PageWord, type Values } from "../src/lib/papers/form.ts";

const slotsOf = (id: string) => templateInfo(id).slots.filter((s) => s.kind !== "photo");

describe("forms of the templates", () => {
  it("asks for every field of every template once", () => {
    for (const group of ["resume", "document"] as const)
      for (const { id } of templatesIn(group)) {
        const keys = groupsOf(id).flatMap((g) => g.slots.map((s) => s.key));
        expect(keys.sort()).toEqual(slotsOf(id).map((s) => s.key).sort());
        for (const k of stays(id)) expect(keys, `${id} ${k}`).toContain(k);
      }
    const cv = groupsOf("resume-classic");
    expect(cv[0]?.slots.map((s) => s.key)).toContain("phone");
    expect(cv[groupOf(cv, "email")]?.id).toBe("person");
    expect(cv[groupOf(cv, "skills")]?.id).toBe("skills");
    // Entries inside entries have no field of their own.
    const own = slotsOf("resume-classic").find((s) => s.key === "sections");
    expect(own && fieldsOf(own).map((f) => f.key)).toEqual(["title", "text"]);
    const jobs = slotsOf("resume-classic").find((s) => s.key === "experience");
    expect(jobs && fieldsOf(jobs).map((f) => f.key)).toEqual(["title", "org", "from", "to", "place", "points", "text"]);
  });

  it("has the headings of the page as names of its sections", () => {
    for (const s of slotsOf("resume-classic")) if (s.key in TITLES) expect(TITLES[s.key as keyof typeof TITLES]["zh-Hant"], s.key).toBe(s.label["zh-Hant"]);
  });

  it("drops what was left empty", () => {
    expect(cleaned({ name: " 王小明 ", phone: "", experience: [{ title: "", points: [""] }, { title: "店長", points: ["", "帶 4 人"] }], facts: [{ label: "", value: "" }] })).toEqual({ name: "王小明", experience: [{ title: "店長", points: ["帶 4 人"] }] });
    expect(isFilled([{ a: "" }, { a: [" "] }])).toBe(false);
    expect(missing("resume-classic", {})).toEqual(["name"]);
    expect(missing("doc-iou", { borrower: "甲", lender: "乙", amount: 5 })).toEqual([]);
  });

  it("says what is in a section in one line", () => {
    const slot = (k: string, id = "resume-classic") => slotsOf(id).find((s) => s.key === k) as never;
    const date = (iso: string) => `on ${iso}`;
    expect(summary(slot("experience"), [{ org: "A" }, { title: "B" }], "zh-Hant", date)).toBe("A、B");
    expect(summary(slot("kind", "doc-leave-request"), "sick", "zh-Hant", date)).toBe("病假");
    expect(summary(slot("start", "doc-leave-request"), "2027-03-08", "en", date)).toBe("on 2027-03-08");
    expect(summary(slot("decisions", "doc-minutes"), ["x", "", "y"], "en", date)).toBe("x, y");
  });

  it("reads months and counts days", () => {
    expect(monthOf("2021-07")).toEqual({ year: 2021, month: 7 });
    expect(monthOf("2021")).toEqual({ year: 2021, month: null });
    expect(monthOf("民國 110 年")).toBeNull();
    expect(monthValue(2021, 7)).toBe("2021-07");
    expect(daysOf("2027-03-08", "2027-03-10")).toBe(3);
    expect(daysOf("2027-03-10", "2027-03-08")).toBeNull();
    const a = withDays({}, { start: "2027-03-08", end: "2027-03-10" });
    expect(a.days).toBe(3);
    expect(withDays(a, { ...a, end: "2027-03-12" }).days).toBe(5);
    // Half days, weekends: their own number stays.
    expect(withDays(a, { ...a, days: "2.5", end: "2027-03-12" }).days).toBe("2.5");
  });

  it("starts with what does not change", () => {
    const first = firstValues("doc-leave-request", { today: "2027-03-02", country: "TW" });
    expect(first).toEqual({ values: { date: "2027-03-02" }, known: false });
    expect(firstValues("doc-leave-request", { today: "2027-03-02", country: "TW", last: { applicant: "林予安", reason: "看病" } })).toEqual({ values: { date: "2027-03-02", applicant: "林予安" }, known: true });
    expect(firstValues("doc-receipt", { today: "2027-03-02", country: "DE" }).values.currency).toBe("EUR");
    expect(firstValues("resume-classic", { today: "2027-03-02", country: "TW" }).values).toEqual({});
    expect(titleOf("resume-academic", { name: "周以恆" }, "zh-Hant")).toBe("履歷 周以恆");
    expect(titleOf("doc-leave-request", { applicant: "林予安" }, "zh-Hant")).toBe("請假單 林予安");
    expect(titleOf("doc-minutes", { title: "週會" }, "en")).toBe("週會");
    expect(isSensitive({ borrowerId: "A12****789" })).toBe(true);
    expect(isSensitive({ companyId: "00000148", borrowerId: " " })).toBe(false);
  });
});

describe("from the page to the field", () => {
  const cv = sampleContent("resume-classic", "zh-Hant") as unknown as Values;
  const slots = slotsOf("resume-classic");
  /** A page with one line below the other, as the engine reports it. */
  const page = (lines: string[][]): PageWord[] => lines.flatMap((line, y) => line.map((text, x) => ({ text, box: [0.1 + x * 0.3, 0.05 + y * 0.03, 0.3 + x * 0.3, 0.065 + y * 0.03] })));
  const at = (words: PageWord[], text: string, n = 0) => {
    const w = words.filter((x) => x.text === text)[n] as PageWord;
    return { x: ((w.box[0] ?? 0) + (w.box[2] ?? 0)) / 2, y: ((w.box[1] ?? 0) + (w.box[3] ?? 0)) / 2, aspect: 210 / 297 };
  };

  it("finds the section, the entry and the field", () => {
    const words = page([["陳語彤"], ["資深產品設計師"], ["0912-000-148"], ["工作經歷"], ["資深產品設計師", "2021.07 – 至今"], ["雲朵生活科技", "台北"], ["建立跨平台設計系統，", "收錄"], ["產品設計師", "2018.03 – 2021.06"], ["獲獎"], ["年度最佳團隊", "雲朵生活科技", "2022"], ["興趣"], ["登山、"]]);
    const find = (text: string, n = 0) => spotAt(slots, cv, words, at(words, text, n), "zh-Hant");
    expect(find("陳語彤")).toEqual({ slot: "name", index: null, field: null });
    expect(find("資深產品設計師")).toEqual({ slot: "headline", index: null, field: null });
    expect(find("資深產品設計師", 1)).toEqual({ slot: "experience", index: 0, field: "title" });
    expect(find("0912-000-148")).toEqual({ slot: "phone", index: null, field: null });
    expect(find("工作經歷")).toEqual({ slot: "experience", index: null, field: null });
    expect(find("建立跨平台設計系統，")).toEqual({ slot: "experience", index: 0, field: "points" });
    expect(find("產品設計師")).toMatchObject({ slot: "experience", index: 1 });
    expect(find("雲朵生活科技", 1)).toEqual({ slot: "awards", index: 1, field: "org" });
    expect(find("登山、")).toEqual({ slot: "interests", index: null, field: null });
    // Dates are written another way than they are kept.
    expect(find("2018.03 – 2021.06")).toMatchObject({ slot: "experience", index: 1 });
    // Beside the end of a line is still that line; an empty part of the page is nothing.
    expect(spotAt(slots, cv, words, { x: 0.55, y: at(words, "陳語彤").y, aspect: 0.7 }, "zh-Hant")?.slot).toBe("name");
    expect(wordAt(words, 0.5, 0.95, 0.7)).toBe(-1);
  });

  it("keeps the work before what stands beside it", () => {
    const seen = ["skills", "awards", "summary", "experience"];
    expect(byColumn("resume-two-column", seen)).toEqual([["summary", "experience"], ["skills", "awards"]]);
    expect(byColumn("resume-classic", seen)).toEqual([seen]);
    expect(byColumn("resume-two-column", ["summary"])).toEqual([["summary"]]);
  });

  it("reads the order of the sections from the page", () => {
    const words = page([["陳語彤"], ["學歷"], ["設計學 碩士", "2014.09"], ["海岸科技大學"], ["工作經歷"], ["雲朵生活科技", "台北"], ["產品設計師"], ["獲獎"], ["年度最佳團隊", "2022"]]);
    expect(orderOnPage(slots, { name: "陳語彤", education: cv.education, experience: cv.experience, awards: cv.awards, interests: "登山" }, [words], "zh-Hant")).toEqual(["education", "experience", "awards", "interests"]);
  });
});
