/**
 * First-run flow as a pure state machine (§8.1, journeys J1 and J14, §13.1, §13.2, §13.16).
 *
 *   [consent (cn only)] → welcome → uses → storage → camera → firstScan → done
 *
 * - CN edition: step 0 is the privacy-policy consent. Before a decision nothing is collected and no
 *   permission is requested (`permissionsAllowed` = false). "Disagree" enters basic mode: local
 *   scanning only, no network, storage fixed to this device (the storage step is skipped).
 * - Uses: multi-select in selection order, or skip (generic home + document mode).
 * - Storage: provider cards from the region profile, nothing preselected; "Later" = this device.
 * - Camera: after permission the first scan starts right away in the use-based mode.
 * - Notifications are NOT a step: they are asked only after the first saved document
 *   (`shouldAskNotifications`).
 */
import type { StorageKind, UseCase } from "@freedomscan/schema";

export type OnboardingStep = "consent" | "welcome" | "uses" | "storage" | "camera" | "firstScan" | "done";
export type ConsentState = "agreed" | "declined" | "not_required";

export interface OnboardingState {
  step: OnboardingStep;
  /** Visited steps, for BACK. */
  history: OnboardingStep[];
  requiresConsent: boolean;
  consent: ConsentState | null;
  consentAt: string | null;
  /** CN "disagree": local scanning only, no network, no optional permissions. */
  basicMode: boolean;
  /** Selected uses in selection order (§3.1: first 4 shortcuts follow this order). */
  uses: UseCase[];
  /** Shown once more from the settings: the uses named before. Skipping the question keeps them. */
  usesBefore: UseCase[] | null;
  usesSkipped: boolean;
  storage: StorageKind | null;
  storageChosenLater: boolean;
  camera: "unknown" | "granted" | "denied";
  firstDocumentSaved: boolean;
}

export type OnboardingEvent =
  | { type: "AGREE"; at: string }
  | { type: "DISAGREE"; at: string }
  | { type: "START" }
  | { type: "TOGGLE_USE"; use: UseCase }
  | { type: "CONFIRM_USES" }
  | { type: "SKIP_USES" }
  | { type: "CHOOSE_STORAGE"; kind: StorageKind; allowed?: readonly StorageKind[] }
  | { type: "STORAGE_LATER" }
  | { type: "CAMERA_RESULT"; granted: boolean }
  | { type: "SKIP_CAMERA" }
  | { type: "FIRST_SCAN_SAVED" }
  | { type: "SKIP_FIRST_SCAN" }
  | { type: "BACK" };

export function initialOnboarding(opts: { requiresConsent: boolean }): OnboardingState {
  return {
    step: opts.requiresConsent ? "consent" : "welcome",
    history: [],
    requiresConsent: opts.requiresConsent,
    consent: opts.requiresConsent ? null : "not_required",
    consentAt: null,
    basicMode: false,
    uses: [],
    usesBefore: null,
    usesSkipped: false,
    storage: null,
    storageChosenLater: false,
    camera: "unknown",
    firstDocumentSaved: false,
  };
}

/**
 * The welcome pages once more. The uses stay marked: they choose the tools on home and the mode of the camera,
 * and who only wants to look at the pages again must not find another home afterwards.
 */
export function onboardingAgain(state: OnboardingState): OnboardingState {
  return { ...initialOnboarding({ requiresConsent: state.requiresConsent }), uses: state.uses, usesBefore: state.uses };
}

function go(state: OnboardingState, step: OnboardingStep, patch: Partial<OnboardingState> = {}): OnboardingState {
  if (state.step === step) return { ...state, ...patch };
  return { ...state, ...patch, step, history: [...state.history, state.step] };
}

/** Step that follows "uses": basic mode has only one storage option, so it is skipped. */
function afterUses(state: OnboardingState): OnboardingStep {
  return state.basicMode ? "camera" : "storage";
}

export function onboardingReducer(state: OnboardingState, event: OnboardingEvent): OnboardingState {
  if (state.step === "done") return state;
  switch (event.type) {
    case "AGREE":
      if (state.step !== "consent") return state;
      return go(state, "welcome", { consent: "agreed", consentAt: event.at, basicMode: false });
    case "DISAGREE":
      if (state.step !== "consent") return state;
      return go(state, "welcome", {
        consent: "declined",
        consentAt: event.at,
        basicMode: true,
        storage: "device",
        storageChosenLater: false,
      });
    case "START":
      if (state.step !== "welcome") return state;
      return go(state, "uses");
    case "TOGGLE_USE": {
      if (state.step !== "uses") return state;
      const has = state.uses.includes(event.use);
      const uses = has ? state.uses.filter((u) => u !== event.use) : [...state.uses, event.use];
      return { ...state, uses, usesSkipped: false };
    }
    case "CONFIRM_USES":
      if (state.step !== "uses") return state;
      if (state.uses.length === 0) return go(state, afterUses(state), { usesSkipped: true });
      return go(state, afterUses(state), { usesSkipped: false });
    case "SKIP_USES":
      if (state.step !== "uses") return state;
      return go(state, afterUses(state), { uses: state.usesBefore ?? [], usesSkipped: true });
    case "CHOOSE_STORAGE":
      if (state.step !== "storage") return state;
      if (event.allowed && !event.allowed.includes(event.kind)) return state;
      return go(state, "camera", { storage: event.kind, storageChosenLater: false });
    case "STORAGE_LATER":
      if (state.step !== "storage") return state;
      return go(state, "camera", { storage: "device", storageChosenLater: true });
    case "CAMERA_RESULT":
      if (state.step !== "camera") return state;
      if (event.granted) return go(state, "firstScan", { camera: "granted" });
      return { ...state, camera: "denied" };
    case "SKIP_CAMERA":
      if (state.step !== "camera") return state;
      return go(state, "done");
    case "FIRST_SCAN_SAVED":
      if (state.step !== "firstScan") return state;
      return go(state, "done", { firstDocumentSaved: true });
    case "SKIP_FIRST_SCAN":
      if (state.step !== "firstScan") return state;
      return go(state, "done");
    case "BACK": {
      const prev = state.history[state.history.length - 1];
      if (!prev) return state;
      return { ...state, step: prev, history: state.history.slice(0, -1) };
    }
  }
}

export function canGoBack(state: OnboardingState): boolean {
  return state.step !== "done" && state.history.length > 0;
}

/** CN: no permission prompts before consent; basic mode only allows what scanning needs (camera). */
export function permissionsAllowed(state: OnboardingState, permission: "camera" | "photos" | "notifications"): boolean {
  if (state.requiresConsent && state.consent === null) return false;
  if (state.basicMode) return permission === "camera" || permission === "photos";
  return true;
}

/** Basic mode (CN "disagree") and pre-consent: no network at all. */
export function networkAllowed(state: OnboardingState): boolean {
  if (state.requiresConsent && state.consent !== "agreed") return false;
  return !state.basicMode;
}

export function isOnboardingComplete(state: OnboardingState): boolean {
  return state.step === "done";
}

/** Effective storage once onboarding is done: "Later" and basic mode mean this device. */
export function effectiveStorage(state: OnboardingState): StorageKind {
  return state.storage ?? "device";
}

/** Ordered list of visible steps, for a progress indicator ("Step 2 of 5"). */
export function visibleSteps(state: OnboardingState): OnboardingStep[] {
  const steps: OnboardingStep[] = [];
  if (state.requiresConsent) steps.push("consent");
  steps.push("welcome", "uses");
  if (!state.basicMode) steps.push("storage");
  steps.push("camera", "firstScan");
  return steps;
}

export interface NotificationPromptInput {
  onboarding: OnboardingState;
  firstDocumentSavedAt: string | null;
  notificationsAsked: boolean;
}

/** §8.1 step 5: ask "remind you before documents expire?" only after the first saved document. */
export function shouldAskNotifications(input: NotificationPromptInput): boolean {
  if (input.notificationsAsked) return false;
  if (!input.firstDocumentSavedAt) return false;
  return permissionsAllowed(input.onboarding, "notifications");
}

/** Settings › Privacy (CN): withdrawing consent drops to basic mode (local scanning only). */
export function withdrawConsent(s: OnboardingState, at: string): OnboardingState {
  if (!s.requiresConsent) return s;
  return { ...s, consent: "declined", consentAt: at, basicMode: true };
}

/** Settings › Privacy (CN): agreeing later leaves basic mode. */
export function grantConsent(s: OnboardingState, at: string): OnboardingState {
  if (!s.requiresConsent) return s;
  return { ...s, consent: "agreed", consentAt: at, basicMode: false };
}
