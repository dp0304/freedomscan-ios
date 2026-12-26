/** The networks inside the app are the pinned ones, and the same that the browser apps use. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FACES } from "@freedomscan/vision/models";
import { describe, expect, it } from "vitest";

const sha = (path: string) => createHash("sha256").update(readFileSync(new URL(`../${path}`, import.meta.url))).digest("hex");

describe("networks inside the app", () => {
  it("are those of the shared packages", () => {
    expect(sha("assets/models/yunet.onnx")).toBe(FACES.sha256);
    expect(sha("assets/models/handwriting.onnx")).toBe(sha("freedomscan/packages/vision/nets/handwriting.onnx"));
    expect(sha("assets/models/formula.onnx")).toBe(sha("freedomscan/packages/ocr/src/formula/graph/formula.onnx"));
  });
});
