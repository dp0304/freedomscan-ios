/** What tasks leave in the cache shows IDs, letters and contracts: the next start takes it away. */
import { expect, it, vi } from "vitest";
import { Disk, phone } from "./helpers/expo-files.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("expo-image", () => ({ Image: { clearDiskCache: async () => true } }));
vi.mock("../src/native/app-files.ts", () => ({ sweepAppFiles: () => undefined }));
const waits = vi.hoisted(() => ({ uri: "file:///cache/scan-camera/waits.jpg" }));
vi.mock("../src/native/unfinished.ts", () => ({ unfinished: { list: () => [{}] } }));
vi.mock("../src/lib/unfinished.ts", () => ({ picturesOf: (s: unknown) => (s ? [waits.uri] : []) }));

it("goes when it is from an earlier run, except what a waiting scan needs or another app may still read", async () => {
  const now = Date.now();
  const { sweepOldRuns } = await import("../src/native/leftovers.ts");
  const disk = (phone.disk = new Disk());
  const lay = (at: string, minutesAgo: number) => {
    for (let i = at.indexOf("/", 1); i > 0; i = at.indexOf("/", i + 1)) disk.dirs.add(at.slice(0, i));
    disk.put(at, new Uint8Array([1]), false);
    disk.times.set(at, now - minutesAgo * 60_000);
  };
  for (const f of ["/cache/engine/page.jpg", "/cache/scan-camera/taken.jpg", "/cache/received/passport.pdf", "/cache/freedomscan/hand-off/a/page-1.jpg", "/cache/Print/letter.pdf"]) lay(f, 600);
  for (const f of ["/cache/scan-camera/waits.jpg", "/cache/freedomscan/export/list.xlsx", "/cache/Print/paper.pdf"]) lay(f, 30);
  vi.useFakeTimers();
  try {
    sweepOldRuns([]);
    await vi.runAllTimersAsync();
  } finally {
    vi.useRealTimers();
  }
  expect([...disk.files.keys()].sort()).toEqual(["/cache/Print/paper.pdf", "/cache/freedomscan/export/list.xlsx", "/cache/scan-camera/waits.jpg"]);
});
