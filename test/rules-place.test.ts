/** When the filing rules are brought together with the place the library is synced with (`rules-server.ts`). */
import { initLibrary, MemoryProvider } from "@freedomscan/sync";
import { ruleConditions, NOTHING_ASKED } from "@freedomscan/core";
import type { FilingRule, StorageKind } from "@freedomscan/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RULES_FILE } from "../src/lib/rules.ts";
import type { SyncSettings } from "../src/lib/settings.ts";
import { bindDocs } from "../src/native/docs.ts";
import { rules } from "../src/native/rules.ts";
import { shareRules } from "../src/native/rules-server.ts";
import { newPhone, type Phone } from "./helpers/phone.ts";

/** The passes of the app, and the place they go to. */
const sync = vi.hoisted(() => ({ now: { running: false, error: null as string | null }, heard: new Set<() => void>(), place: null as unknown, asked: [] as string[] }));
vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("../src/native/platform.ts", () => ({ deviceName: "test" }));
vi.mock("../src/native/sync.ts", () => ({
  loadCredentials: async () => ({ url: "https://nas.example.org", baseUrl: "https://example.org", accessToken: "x" }),
  buildProvider: () => sync.place,
  serverFetch: async (url: string) => (sync.asked.push(new URL(url).pathname), { ok: true, status: 200, headers: new Headers(), text: async () => "[]" }),
  syncController: { get: () => sync.now, subscribe: (fn: () => void) => (sync.heard.add(fn), () => sync.heard.delete(fn)) },
}));

let p: Phone;
let place: MemoryProvider;
beforeEach(async () => {
  p = await newPhone();
  rules.bind({ library: { repo: p.repo, files: p.files }, deps: p.deps, settings: { walletLock: false } } as never);
  sync.place = place = new MemoryProvider();
  sync.asked.length = 0;
  await initLibrary(place, "/Freedomscan", "en");
});
afterEach(async () => {
  await p.quiet();
  p.docs.close();
  bindDocs(null);
});

const target = (kind: StorageKind) => ({ kind, targetId: "t1", rootPath: "/Freedomscan" }) as SyncSettings;
const rule = (id: string): FilingRule => ({ id, name: "", order: 0, enabled: true, match: "all", conditions: ruleConditions({ ...NOTHING_ASKED, senders: [id] }), action: { addTags: ["x"] } });
const there = async () => ((await place.stat(`/Freedomscan/${RULES_FILE}`)) ? new TextDecoder().decode(await place.read(`/Freedomscan/${RULES_FILE}`)) : "");
const pass = (error: string | null = null) => {
  for (const now of [{ running: true, error: null }, { running: false, error }]) {
    sync.now = now;
    for (const fn of sync.heard) fn();
  }
};

it("goes to a place that keeps files after each pass that worked, and with every change", async () => {
  await rules.save(rule("a"), null);
  const end = shareRules(target("webdav"));
  pass("the library folder is gone");
  await new Promise((r) => setTimeout(r, 20));
  expect(await there()).toBe("");
  pass();
  await vi.waitFor(async () => expect(await there()).toContain('"a"'));
  await rules.save(rule("b"), null);
  await vi.waitFor(async () => expect(await there()).toContain('"b"'));
  // Disconnected: from now on nothing goes there.
  end();
  await rules.save(rule("c"), null);
  pass();
  await new Promise((r) => setTimeout(r, 20));
  expect(await there()).not.toContain('"c"');
  expect(sync.asked).toEqual([]);
});

it("asks a server for its rules, and leaves no file there", async () => {
  await rules.save(rule("a"), null);
  const end = shareRules(target("self_hosted"));
  pass();
  await vi.waitFor(() => expect(sync.asked).toContain("/v1/rules"));
  end();
  expect(await there()).toBe("");
});
