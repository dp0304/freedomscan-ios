import { describe, expect, it } from "vitest";
import { walletShows } from "../src/lib/wallet-gate.ts";

describe("the lock of the ID wallet", () => {
  it("keeps the cards back until the phone said yes, and again once the app was put away", () => {
    expect(walletShows({ lock: true, screenLock: true, opened: false })).toBe(false);
    expect(walletShows({ lock: true, screenLock: true, opened: true })).toBe(true);
  });

  it("shows nothing while it is not known what the phone can ask for", () => {
    expect(walletShows({ lock: true, screenLock: null, opened: false })).toBe(false);
  });

  it("does not lock the owner out when the phone has no lock any more", () => {
    expect(walletShows({ lock: true, screenLock: false, opened: false })).toBe(true);
  });

  it("is no matter without the lock", () => {
    for (const screenLock of [null, true, false]) expect(walletShows({ lock: false, screenLock, opened: false })).toBe(true);
  });
});
