import { describe, expect, it } from "vitest";
import {
  canGoBack,
  effectiveStorage,
  initialOnboarding,
  isOnboardingComplete,
  networkAllowed,
  onboardingAgain,
  onboardingReducer as reduce,
  permissionsAllowed,
  shouldAskNotifications,
  visibleSteps,
  type OnboardingEvent,
  type OnboardingState,
} from "../src/lib/onboarding.ts";
import { parseSettings } from "../src/lib/settings.ts";

const run = (s: OnboardingState, ...events: OnboardingEvent[]) => events.reduce(reduce, s);
const at = "2026-12-21T09:00:00+08:00";

describe("onboarding (international)", () => {
  it("welcome → uses → storage → camera → first scan → done", () => {
    let s = initialOnboarding({ requiresConsent: false });
    expect(s.step).toBe("welcome");
    expect(permissionsAllowed(s, "camera")).toBe(true);
    s = run(s, { type: "START" }, { type: "TOGGLE_USE", use: "study" }, { type: "TOGGLE_USE", use: "household" });
    expect(s.uses).toEqual(["study", "household"]);
    s = run(s, { type: "TOGGLE_USE", use: "study" }, { type: "TOGGLE_USE", use: "study" }, { type: "CONFIRM_USES" });
    expect(s.step).toBe("storage");
    expect(s.storage).toBeNull(); // nothing preselected (decision #3)
    s = run(s, { type: "CHOOSE_STORAGE", kind: "google_drive" });
    expect(s.step).toBe("camera");
    expect(effectiveStorage(s)).toBe("google_drive");
    s = run(s, { type: "CAMERA_RESULT", granted: false });
    expect(s.step).toBe("camera"); // denied: stay, offer settings / skip
    s = run(s, { type: "CAMERA_RESULT", granted: true });
    expect(s.step).toBe("firstScan");
    s = run(s, { type: "FIRST_SCAN_SAVED" });
    expect(isOnboardingComplete(s)).toBe(true);
    expect(s.firstDocumentSaved).toBe(true);
  });

  it("skipping uses and choosing later keeps documents on this device", () => {
    const s = run(initialOnboarding({ requiresConsent: false }), { type: "START" }, { type: "SKIP_USES" }, { type: "STORAGE_LATER" });
    expect(s.usesSkipped).toBe(true);
    expect(s.uses).toEqual([]);
    expect(s.storageChosenLater).toBe(true);
    expect(effectiveStorage(s)).toBe("device");
    expect(s.step).toBe("camera");
  });

  it("shown again from the settings, the uses stay as they were until somebody chooses others", () => {
    const first = run(initialOnboarding({ requiresConsent: false }), { type: "START" }, { type: "TOGGLE_USE", use: "work" }, { type: "CONFIRM_USES" });
    const again = onboardingAgain({ ...first, step: "done" });
    expect(again.step).toBe("welcome");
    // Home and the camera go by this list, already while the pages are open.
    expect(again.uses).toEqual(["work"]);
    expect(run(again, { type: "START" }, { type: "SKIP_USES" }).uses).toEqual(["work"]);
    expect(run(again, { type: "START" }, { type: "TOGGLE_USE", use: "study" }, { type: "SKIP_USES" }).uses).toEqual(["work"]);
    const other = run(again, { type: "START" }, { type: "TOGGLE_USE", use: "work" }, { type: "TOGGLE_USE", use: "study" }, { type: "CONFIRM_USES" });
    expect(other.uses).toEqual(["study"]);
    // The settings file knows it, too: the app may be closed between two pages.
    const file = JSON.parse(JSON.stringify({ onboarding: run(again, { type: "START" }) })) as unknown;
    expect(run(parseSettings(file, false).onboarding, { type: "SKIP_USES" }).uses).toEqual(["work"]);
  });

  it("back goes to the previous step", () => {
    const s = run(initialOnboarding({ requiresConsent: false }), { type: "START" }, { type: "SKIP_USES" });
    expect(canGoBack(s)).toBe(true);
    expect(run(s, { type: "BACK" }).step).toBe("uses");
  });
});

describe("onboarding (China edition)", () => {
  it("asks for consent before anything, and nothing is allowed before it", () => {
    const s = initialOnboarding({ requiresConsent: true });
    expect(s.step).toBe("consent");
    expect(visibleSteps(s)[0]).toBe("consent");
    expect(permissionsAllowed(s, "camera")).toBe(false);
    expect(permissionsAllowed(s, "photos")).toBe(false);
    expect(permissionsAllowed(s, "notifications")).toBe(false);
    expect(networkAllowed(s)).toBe(false);
    expect(canGoBack(s)).toBe(false);
  });

  it("agree → normal flow", () => {
    const s = run(initialOnboarding({ requiresConsent: true }), { type: "AGREE", at });
    expect(s.step).toBe("welcome");
    expect(s.consent).toBe("agreed");
    expect(s.consentAt).toBe(at);
    expect(permissionsAllowed(s, "camera")).toBe(true);
    expect(networkAllowed(s)).toBe(true);
  });

  it("disagree → basic mode: offline, this device only, no storage step", () => {
    let s = run(initialOnboarding({ requiresConsent: true }), { type: "DISAGREE", at });
    expect(s.basicMode).toBe(true);
    expect(networkAllowed(s)).toBe(false);
    expect(permissionsAllowed(s, "camera")).toBe(true);
    expect(permissionsAllowed(s, "notifications")).toBe(false);
    expect(effectiveStorage(s)).toBe("device");
    expect(visibleSteps(s)).not.toContain("storage");
    s = run(s, { type: "START" }, { type: "SKIP_USES" });
    expect(s.step).toBe("camera");
  });
});

describe("notification prompt", () => {
  it("is asked only after the first saved document, once", () => {
    const done = run(initialOnboarding({ requiresConsent: false }), { type: "START" }, { type: "SKIP_USES" }, { type: "STORAGE_LATER" }, { type: "SKIP_CAMERA" });
    expect(shouldAskNotifications({ onboarding: done, firstDocumentSavedAt: null, notificationsAsked: false })).toBe(false);
    expect(shouldAskNotifications({ onboarding: done, firstDocumentSavedAt: at, notificationsAsked: false })).toBe(true);
    expect(shouldAskNotifications({ onboarding: done, firstDocumentSavedAt: at, notificationsAsked: true })).toBe(false);
  });
});
