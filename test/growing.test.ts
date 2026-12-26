/** Fields of several lines grow while you type. On Android that takes `useGrowing` (src/ui/growing.ts): a field without it stays a slit. */
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const files = ["app", "src"].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`)).filter((f) => f.endsWith(".tsx") && !f.startsWith("app/dev/"));
const fields = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/<TextInput\b[^]*?\/>/g)].map((m) => ({ file, code: m[0] })));

it("every field of several lines grows with what is typed", () => {
  const several = fields.filter((f) => /\bmultiline\b/.test(f.code));
  expect(several.length).toBeGreaterThan(4);
  expect(several.filter((f) => !/onContentSizeChange=\{.*\.onContentSizeChange/.test(f.code)).map((f) => f.file)).toEqual([]);
});
