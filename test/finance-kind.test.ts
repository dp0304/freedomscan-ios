import { describe, expect, it } from "vitest";
import { financeKind } from "../src/lib/finance/kind.ts";

describe("financeKind", () => {
  it("reads a bank statement as one, also when the invoice tool was tapped", () => {
    expect(financeKind("invoice", "bank_statement")).toBe("statement");
    expect(financeKind("statement", "invoice")).toBe("invoice");
    expect(financeKind("statement", "receipt")).toBe("invoice");
  });
  it("does what was asked for when the document may be anything", () => {
    expect(financeKind("invoice", "other")).toBe("invoice");
    expect(financeKind("statement", "other")).toBe("statement");
    expect(financeKind("statement", undefined)).toBe("statement");
    expect(financeKind(undefined, undefined)).toBe("invoice");
  });
  it("lets the user say otherwise", () => {
    expect(financeKind("invoice", "bank_statement", "invoice")).toBe("invoice");
  });
});
