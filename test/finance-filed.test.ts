import type { Invoice } from "@freedomscan/ocr";
import type { Filed } from "@freedomscan/ocr/finance";
import { describe, expect, it } from "vitest";
import { fillIn } from "../src/lib/finance/filed.ts";
import type { PageSize } from "../src/lib/finance/types.ts";

const size: PageSize = { width: 1000, height: 2000, rotation: 0 };
const nothing: Invoice = { kind: "invoice", currency: "USD", seller: {}, buyer: {}, items: [], checks: [], confidence: 0.4 };
const good: Invoice = { ...nothing, kind: "receipt", currency: "TWD", total: { value: 120, text: "120", confidence: 0.95, page: 1, source: "text" } };
const filed: Filed = {
  type: "receipt",
  fields: [
    { key: "vendor", value: "ООО «Продукты у дома»", confidence: 0.85, page: 1 },
    { key: "total", value: 536.8, currency: "RUB", confidence: 0.9, page: 2, box: [0.5, 0.5, 0.75, 0.55] },
  ],
};
const known = (id: string) => (id === "ru" ? filed : undefined);

describe("what filing knows of an invoice", () => {
  it("fills in a paper of two photos in a language the reader doesn't know", () => {
    const pages = [{ docId: "tw", size }, { docId: "ru", size }, { docId: "ru", size }];
    const [first, second] = fillIn([{ invoice: good, pages: [0] }, { invoice: nothing, pages: [1, 2] }], pages, known);
    expect(first!.invoice).toBe(good);
    expect(second!.invoice).toMatchObject({ kind: "receipt", currency: "RUB", seller: { name: { value: "ООО «Продукты у дома»", page: 1 } }, total: { value: 536.8, page: 2, box: [500, 1000, 750, 1100] } });
  });

  it("goes to the one that was found, not to a page without any, and counts from its first page", () => {
    const pages = [{ docId: "ru", size }, { docId: "ru", size }];
    const [cover, paper] = fillIn([{ invoice: nothing, pages: [0] }, { invoice: { ...nothing, number: { value: "A-7", text: "A-7", confidence: 0.9, page: 1, source: "text" } }, pages: [1] }], pages, known);
    expect(cover!.invoice).toBe(nothing);
    expect(paper!.invoice).toMatchObject({ total: { value: 536.8, page: 1, box: [500, 1000, 750, 1100] } });
    // The shop stands on the other page.
    expect(paper!.invoice.seller.name).toBeUndefined();
  });

  it("leaves a pile in one document alone", () => {
    const pages = [{ docId: "ru", size }, { docId: "ru", size }];
    const pile = [{ invoice: good, pages: [0] }, { invoice: { ...good, total: undefined, number: { value: "B-1", text: "B-1", confidence: 0.9, page: 1, source: "text" as const } }, pages: [1] }];
    expect(fillIn(pile, pages, known).map((r) => r.invoice)).toEqual(pile.map((r) => r.invoice));
  });
});
