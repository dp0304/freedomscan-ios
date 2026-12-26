/** "Export everything" is what people take along to the next phone: what is not in it has to be said. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { exportLibrary } from "../src/native/deliver.ts";
import { bindDocs } from "../src/native/docs.ts";
import type { Library } from "../src/native/library.ts";
import { scan } from "./helpers/histories.ts";
import { newPhone, type Phone } from "./helpers/phone.ts";

const out = vi.hoisted(() => ({ paths: [] as string[], shared: 0 }));
vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("expo-intent-launcher", () => ({ startActivityAsync: async () => undefined }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("../src/native/fs-share.ts", () => ({
  canCopyToTree: true,
  zip: async (files: readonly { path: string }[], uri: string) => ((out.paths = files.map((f) => f.path)), { uri, bytes: 1 }),
  shareMany: async () => void out.shared++,
}));

let p: Phone;
let library: Library;
beforeEach(async () => {
  Object.assign(out, { paths: [], shared: 0 });
  p = await newPhone();
  bindDocs(p.docs);
  library = { repo: p.repo, files: p.files, rootName: "Library" } as unknown as Library;
});
afterEach(async () => {
  p.engine.fail = null;
  await p.quiet();
  p.docs.close();
  bindDocs(null);
});

it("says which documents are not in it, because their PDF can't be made", async () => {
  await scan(p, "Lease", ["one"]);
  await p.docs.settle();
  p.engine.fail = new Error("out of memory");
  await scan(p, "Will", ["two"]);
  expect(await exportLibrary(library, "Export")).toEqual(["Will"]);
  expect(out.paths.map((x) => x.split("/").pop())).toEqual(["Lease.pdf"]);
  expect(out.shared).toBe(1);
  p.engine.fail = null;
  expect(await exportLibrary(library, "Export")).toEqual([]);
  expect(out.paths).toHaveLength(2);
});

it("does not hand over an empty archive", async () => {
  p.engine.fail = new Error("out of memory");
  await scan(p, "Will", ["two"]);
  expect(await exportLibrary(library, "Export")).toEqual(["Will"]);
  expect(out.shared).toBe(0);
});
