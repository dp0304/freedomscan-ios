import { mistakeFields } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import type { DocumentRecord } from "../src/lib/library/types.ts";
import { planNotifications } from "../src/lib/reminders.ts";
import { comingUp, framesWith, mistakeOf, reviewed, textIn, type Mistake } from "../src/lib/study/mistakes.ts";
import { columnsFor, paperHtml } from "../src/lib/study/practice.ts";

const now = new Date(2026, 11, 23, 10);
const doc = (id: string, fields: DocumentRecord["meta"]["fields"], capturedAt = "2026-12-20T10:00:00+08:00") => ({ id, title: "數學", pages: 2, capturedAt, meta: { fields } }) as unknown as DocumentRecord;
const due = (id: string, next: string | null, status = "reviewing"): Mistake => mistakeOf(doc(id, [{ key: "reviewStatus", value: status, confidence: 1 }, { key: "nextReviewDate", value: next, confidence: 1 }]));

describe("the mistake notebook", () => {
  it("keeps everything about a question in fields and reads it back", () => {
    const m = mistakeOf(doc("a", mistakeFields({ subject: "math", points: ["分數", " 通分 "], cause: "careless", question: "1/2 + 1/3", answer: "5/6" }, "zh-Hant", now)));
    expect(m).toMatchObject({ subject: "math", points: ["分數", "通分"], cause: "careless", answer: "5/6", original: true });
    expect(m.schedule).toMatchObject({ status: "new", nextReviewDate: "2026-12-24" });
    // Known: three days the next time. Not known: tomorrow again.
    const good = mistakeOf(doc("a", reviewed(m, "good", now)));
    expect(good.schedule.nextReviewDate! > "2026-12-24").toBe(true);
    expect(good.answer).toBe("5/6");
    expect(mistakeOf(doc("a", reviewed(good, "again", now))).schedule.nextReviewDate).toBe("2026-12-24");
  });

  it("counts what waits on the coming days, late ones today", () => {
    const days = comingUp([due("a", "2026-12-20"), due("b", "2026-12-23"), due("c", "2026-12-25"), due("d", "2027-02-01"), due("e", null, "mastered")], "2026-12-23", 3);
    expect(days).toEqual([
      { day: "2026-12-23", count: 2 },
      { day: "2026-12-24", count: 0 },
      { day: "2026-12-25", count: 1 },
    ]);
  });

  it("takes the words inside a frame, and marks the frames that were wrong", () => {
    const l = (text: string, x: number, y: number) => ({ text, box: [x, y, x + 0.3, y + 0.02] as Box });
    expect(textIn([l("1. 上面", 0.1, 0.1), l("2. 這題", 0.1, 0.3), l("右欄", 0.6, 0.3)], [0.05, 0.25, 0.5, 0.4])).toBe("2. 這題");
    const f = framesWith([{ box: [0, 0, 1, 0.2] }, { box: [0, 0.2, 1, 0.4] }], [[0.1, 0.22, 0.9, 0.35], [0.1, 0.7, 0.9, 0.8]]);
    expect(f.map((x) => x.on)).toEqual([false, true, true]);
  });

  it("asks once for all questions of a day", () => {
    const r = (id: string, kind: "mistake_review" | "id_expiry", dueDate: string) => ({ id, documentId: id, kind, title: id, fieldKey: null, dueDate, leadTimes: [{ days: 0 }], enabled: true, nextFireAt: null });
    const plan = planNotifications([r("a", "mistake_review", "2026-12-24"), r("b", "mistake_review", "2026-12-24"), r("x", "id_expiry", "2026-12-24"), r("y", "id_expiry", "2026-12-24"), r("c", "mistake_review", "2026-12-26")], now);
    expect(plan.map((p) => [p.reminderId, p.more ?? []])).toEqual([["a", ["b"]], ["x", []], ["y", []], ["c", []]]);
  });
});

describe("the practice paper", () => {
  it("sets narrow questions in two columns and wide ones in one", () => {
    expect(columnsFor([{ wide: 80 }, { wide: 90 }, { wide: 170 }])).toBe(2);
    expect(columnsFor([{ wide: 180 }, { wide: 90 }, { wide: 170 }])).toBe(1);
    expect(columnsFor([{ wide: 80 }])).toBe(1);
  });

  it("numbers the questions and keeps the answers on their own sheet", () => {
    const words = { title: "練習卷 <1>", name: "姓名", date: "日期", score: "得分", answers: "答案", unknown: "還沒有答案" };
    const q = [{ image: "data:image/jpeg;base64,AA", wide: 90, answer: "7" }, { image: "data:image/jpeg;base64,BB", wide: 400, answer: "" }];
    const html = paperHtml(q, { columns: 2, space: "large", answers: true }, words, { lang: "zh-Hant" });
    expect(html).toContain("練習卷 &lt;1&gt;");
    expect(html).toContain("<b>2</b>");
    expect(html).toContain("<li>7</li><li><i>還沒有答案</i></li>");
    // Never wider than its column.
    expect([...html.matchAll(/style="width:([\d.]+)mm" alt/g)].map((m) => Number(m[1]))).toEqual([80, 80]);
    expect(paperHtml(q, { columns: 1, space: "none", answers: false }, words, { lang: "en" })).not.toContain("<section>");
  });
});
