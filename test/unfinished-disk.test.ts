/** Scans that wait, on the phone's disk (`native/unfinished.ts`): cut off at every step, no page is lost or shows another page's photo. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureSession, SessionPage } from "../src/lib/session.ts";
import type { Cut, Disk } from "./helpers/expo-files.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("react", () => ({ useSyncExternalStore: (_: unknown, get: () => unknown) => get() }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) } }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b ?? new Uint8Array());

/** The app starts on what lies on the disk. */
async function start(disk: Disk | null = null) {
  vi.resetModules();
  const { phone, Disk: New } = (await import("expo-file-system")) as unknown as typeof import("./helpers/expo-files.ts");
  phone.disk = disk ?? new New();
  phone.disk.dirs.add("/cache/a").add("/cache/b");
  const { sessionStore } = await import("../src/lib/session.ts");
  const { unfinished } = await import("../src/native/unfinished.ts");
  unfinished.open();
  return { disk: phone.disk, store: sessionStore, scans: unfinished };
}
type App = Awaited<ReturnType<typeof start>>;

/** A page whose files say what they show. Photos picked from two folders can have one name. */
function photo({ disk }: App, folder: string, what: string): SessionPage {
  const put = (name: string, shows: string) => {
    disk.files.set(`/cache/${folder}/${name}`, new TextEncoder().encode(shows));
    return `file:///cache/${folder}/${name}`;
  };
  return { id: what, captureId: what, sourceUri: put("IMG_1.jpg", what), fullUri: put("IMG_1-full.jpg", `${what} full`), outputUri: put("out.jpg", `${what} page`), thumbUri: null, blankUri: null, blankThumbUri: null, full: null, status: "ready" } as unknown as SessionPage;
}
const seen = (disk: Disk, s: CaptureSession | undefined) => (s?.pages ?? []).map((p) => [p.sourceUri, p.fullUri, p.outputUri].map((u) => text(disk.files.get(decodeURIComponent((u ?? "").replace("file://", ""))))).join(", "));

const PAGES = ["contract, contract full, contract page", "receipt, receipt full, receipt page"];

async function withScan(): Promise<App> {
  const app = await start();
  app.store.start({ id: "scan", mode: "document", purpose: "library", source: "photos", startedAt: "2026-12-24T10:00:00" });
  app.store.addPage(photo(app, "a", "contract"));
  app.store.addPage(photo(app, "b", "receipt"));
  vi.advanceTimersByTime(1000);
  return app;
}

describe("a scan that waits", () => {
  const scenes: Record<string, (app: App) => void | Promise<void>> = {
    "is put aside": (app) => app.scans.putAside(),
    "is changed": (app) => {
      app.store.setTitle("Lease");
      vi.advanceTimersByTime(1000);
    },
    "is found at the next start": async (app) => void (await start(app.disk)),
  };
  it.each(Object.entries(scenes))("%s", async (_, run) => {
    const whole = await withScan();
    const from = whole.disk.steps.length;
    await run(whole);
    const steps = whole.disk.steps.slice(from);
    expect(steps.length).toBeGreaterThan(2);
    const bad: string[] = [];
    for (const how of ["off", "full", "once"] as Cut["how"][]) {
      for (let i = 0; i < steps.length; i++) {
        const app = await withScan();
        app.disk.cut = { how, after: app.disk.steps.length + i };
        await (async () => run(app))().catch(() => undefined);
        app.disk.restart();
        const next = await start(app.disk);
        const shown = seen(next.disk, next.scans.list()[0]);
        if (JSON.stringify(shown) !== JSON.stringify(PAGES)) bad.push(`${how} at ${steps[i]}: ${JSON.stringify(shown)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("stays when its note can't be read just now", async () => {
    const app = await withScan();
    app.scans.putAside();
    app.disk.unreadable = "/documents/scans/scan.json";
    expect((await start(app.disk)).scans.list()).toHaveLength(0);
    app.disk.unreadable = null;
    const next = await start(app.disk);
    expect(seen(next.disk, next.scans.list()[0])).toEqual(PAGES);
  });

  it("does not come back once it is over", async () => {
    const app = await withScan();
    // The replacement of its note was cut off before.
    app.disk.files.set("/documents/scans/scan.json.old", app.disk.files.get("/documents/scans/scan.json")!);
    app.store.clear();
    vi.advanceTimersByTime(1000);
    expect((await start(app.disk)).scans.list()).toHaveLength(0);
  });
});
