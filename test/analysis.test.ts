import type { OcrPage } from "@freedomscan/core";
import { CaptureMode, DocumentMeta, SENSITIVE_DOCUMENT_TYPES } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { countryOf } from "@freedomscan/core";
import { fieldValueLabel } from "@freedomscan/i18n";
import { analyzeDocument, draftNeedsReview, editField, fieldRows, renameDraft, setDocumentType, setFolderOverride } from "../src/lib/pipeline/document.ts";

const page = (text: string): OcrPage => ({ page: 1, text, lines: text.split("\n").map((row, i) => ({ text: row, box: [0.06, 0.05 + i * 0.05, 0.94, 0.09 + i * 0.05], words: [] })) });
const base = { locale: "en", region: "intl-us", device: "test", now: new Date(2026, 2, 14, 10), id: "01JTESTDOC0000000000000009" } as const;
const labels = { docType: (t: string) => t, field: (k: string) => k, date: (d: string) => d, money: (a: number, c: string) => `${a.toFixed(2)} ${c}` };

const RECEIPT = page(["COSTCO WHOLESALE", "#1029 Mountain View CA", "03/14/2026 18:22", "KIRKLAND PAPER TOWELS 19.99", "ORGANIC EGGS 24CT 7.49", "SUBTOTAL 77.10", "TAX 6.10", "TOTAL 83.20", "VISA ************4821", "THANK YOU"].join("\n"));

describe("document analysis", () => {
  it("makes a valid draft for every mode before anything was read", () => {
    for (const mode of CaptureMode.options) {
      const d = analyzeDocument({ ...base, mode, pages: [page("")] });
      expect(DocumentMeta.safeParse(d.meta).success, mode).toBe(true);
      expect(d.fileName, mode).toMatch(/\S/);
      expect(d.meta.sensitivity, mode).toBe(SENSITIVE_DOCUMENT_TYPES.has(d.meta.type) ? "sensitive" : "normal");
    }
    const passport = analyzeDocument({ ...base, mode: "passport", pages: [page("")] });
    expect([passport.meta.type, passport.meta.sensitivity]).toEqual(["passport", "sensitive"]);
  });

  it("names and files a receipt by what it says", () => {
    const d = analyzeDocument({ ...base, mode: "receipt", pages: [RECEIPT] });
    expect(d.meta.type).toBe("receipt");
    expect(d.fileName).toMatch(/^2026-03-14 .*83\.20/);
    expect(d.folderKey).toBe("finance_receipts");
    expect(d.meta.fields.find((f) => f.key === "total")?.value).toBe(83.2);
  });

  it("asks when it is only guessing, and not once the user has said what it is", () => {
    const d = analyzeDocument({ ...base, mode: "document", pages: [page("")] });
    expect(draftNeedsReview(d)).toBe(true);
    const known = setDocumentType(d, "receipt");
    expect(known.folderKey).toBe("finance_receipts");
    expect(draftNeedsReview(known)).toBe(false);
  });

  it("keeps what the user typed and the folder they picked", () => {
    let d = analyzeDocument({ ...base, mode: "document", pages: [page("")] });
    d = editField(d, "total", 12.5);
    expect(d.meta.fields.find((f) => f.key === "total")).toMatchObject({ value: 12.5, confirmed: true });
    d = setDocumentType(setFolderOverride(d, "Work"), "passport");
    expect(d.folderOverride).toBe("Work");
    expect(d.meta.sensitivity).toBe("sensitive");
    d = renameDraft(d, 'a/b:c*?"<>| d.');
    expect(d.fileName).toBe("a-b-c'- d");
    expect(d.meta.title).toBe(d.fileName);
  });

  it("hides sensitive values until they are asked for", () => {
    const d = editField(setDocumentType(analyzeDocument({ ...base, mode: "passport", pages: [page("")] }), "passport"), "passportNumber", "X12345678");
    const shown = (reveal: boolean) => fieldRows(d.meta, labels, { reveal }).find((r) => r.key === "passportNumber")?.display;
    expect(shown(true)).toBe("X12345678");
    expect(shown(false)).toBe("•••••5678");
  });

  it("says in words what is kept as a code, and leaves what somebody wrote as it is", () => {
    const rows = (type: "passport" | "contract", fields: Record<string, string>) => {
      let d = setDocumentType(analyzeDocument({ ...base, mode: "document", pages: [page("")] }), type);
      for (const [k, v] of Object.entries(fields)) d = editField(d, k, v);
      return fieldRows(d.meta, { ...labels, choice: (k, v) => fieldValueLabel(type, k, v, "zh-Hant", countryOf) }, { reveal: true }).filter((r) => r.key in fields).map((r) => [r.display, r.coded ?? false]);
    };
    expect(rows("passport", { nationality: "NZL", sex: "F" })).toEqual([["紐西蘭", true], ["女", true]]);
    expect(rows("contract", { title: "auto", renewal: "auto" })).toEqual([["auto", false], ["自動續約", true]]);
    expect(rows("contract", { renewal: "每年議價一次" })).toEqual([["每年議價一次", false]]);
  });
});
