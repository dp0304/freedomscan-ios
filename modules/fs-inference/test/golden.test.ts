import fs from "node:fs";
import { expect, it } from "vitest";
import { GOLDEN, golden } from "../scripts/golden.ts";

it("packages/imaging and packages/ocr still sample pictures like the native side", () => {
  // Fails after a change there: port it to Pixels, Lines or Ocr (.kt and .swift), write the file again
  // (node modules/fs-inference/scripts/golden.ts), run gradlew :fs-inference:testDebugUnitTest and,
  // on a Mac, modules/fs-inference/ios/check/run.sh.
  expect(golden()).toBe(fs.readFileSync(GOLDEN, "utf8"));
});
