import type { Invoice } from "@freedomscan/ocr";
import { describe, expect, it } from "vitest";
import { checkedInvoices } from "../src/lib/finance/checked.ts";
import type { PageSize } from "../src/lib/finance/types.ts";

const size: PageSize = { width: 1000, height: 2000, rotation: 0 };
const nothing: Invoice = { kind: "invoice", currency: "USD", seller: {}, buyer: {}, items: [], checks: [], confidence: 0.4 };
const receipt = (currency: string, total: number): Invoice => ({ ...nothing, kind: "receipt", currency, total: { value: total, text: String(total), confidence: 0.95, page: 1, source: "text" } });

describe("a pile with the corrections of this phone", () => {
  it("finds them by the first page of an invoice, and a page without any by its place", () => {
    const pages = ["a", "b", "c", "d"].map((key) => ({ docId: "pile", key, size }));
    const list = checkedInvoices(
      { invoices: [{ invoice: receipt("CNY", 4500), pages: [0, 1] }, { invoice: nothing, pages: [2] }, { invoice: receipt("CNY", 60), pages: [3] }], pages },
      { "pile/a": { total: 4600 }, "pile/b": { total: 1 }, "pile/c": { total: 449.1 } },
      "TWD",
    );
    expect(list.map((x) => [x.id, x.at, x.pages.length, x.found, x.invoice.total?.value, x.invoice.currency])).toEqual([
      ["pile/a", 1, 2, true, 4600, "CNY"],
      ["pile/c", 3, 1, false, 449.1, "CNY"],
      ["pile/d", 4, 1, true, 60, "CNY"],
    ]);
    expect(list[1]!.currencies.slice(0, 2)).toEqual(["CNY", "TWD"]);
  });
});
