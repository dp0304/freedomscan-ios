import type { FormField } from "@freedomscan/pdf";
import { describe, expect, it } from "vitest";
import { fieldsOn, printOnly } from "../src/lib/forms/fields.ts";

// The rest of filling in is tested with its packages: core (forms, cards, sheet), ocr (blanks), studio (forms).
describe("the fields of a PDF on the pages of a document", () => {
  const at = (page: number, box: [number, number, number, number]) => ({ page, box });
  const FIELDS: FormField[] = [
    { name: "f1_01", kind: "text", value: "Anna", places: [at(1, [0.2, 0.1, 0.5, 0.12]), at(2, [0.2, 0.05, 0.5, 0.07])] },
    { name: "f1_02", kind: "text", places: [at(1, [0.2, 0.2, 0.5, 0.22])] },
    { name: "c1", kind: "checkbox", value: true, places: [at(2, [0.1, 0.3, 0.12, 0.32])] },
  ];

  it("are where their page is now, moved and turned", () => {
    const [a, b] = fieldsOn(FIELDS, { pdfPage: 0, pdfRotate: 90 }, 5);
    expect(a!.places!.map((p) => p.page)).toEqual([5, 0]);
    // The upper left of the page is its upper right after a turn to the right.
    expect(a!.places![0]!.box.map((v) => Math.round(v * 100) / 100)).toEqual([0.88, 0.2, 0.9, 0.5]);
    expect(b!.name).toBe("f1_02");
    expect(fieldsOn(FIELDS, { pdfPage: 1 }, 1).filter((f) => f.places!.some((p) => p.page === 1)).map((f) => f.name)).toEqual(["f1_01", "c1"]);
    // A photo among the pages, and a page of another file.
    expect(fieldsOn(FIELDS, {}, 1)).toEqual([]);
    expect(fieldsOn(FIELDS, { pdfPage: 0, pdfSource: "other.pdf" }, 1)).toEqual([]);
  });

  it("their words are no print of the form", () => {
    const word = (t: string, box: [number, number, number, number]) => ({ text: t, box });
    const ocr = { text: "Name Anna", words: [word("Name", [0.1, 0.1, 0.18, 0.12]), word("Anna", [0.21, 0.1, 0.27, 0.12])] };
    expect(printOnly(ocr as never, FIELDS, 1).words.map((w) => w.text)).toEqual(["Name"]);
    expect(printOnly(ocr as never, FIELDS, 3)).toBe(ocr);
  });
});
