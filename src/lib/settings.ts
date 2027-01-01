/**
 * Persisted app settings (JSON in `.freedomscan/settings/app.json` on device). Parsing is
 * tolerant: unknown or broken values fall back to defaults so an old file never blocks start-up.
 */
import { LOCALES, StorageKind, UseCase, type Locale } from "@freedomscan/schema";
import type { GoogleLeft } from "./google/left.ts";
import { initialOnboarding, type OnboardingState, type OnboardingStep } from "./onboarding.ts";

export type ThemePref = "system" | "light" | "dark";
export type AfterCapture = "review" | "save";
/** How the Documents tab lays out documents (remembered, spec › Mobile screens › Documents). */
export type DocumentsView = "grid" | "list";

/** What the camera screen remembers from the last time. */
export interface CameraPrefs {
  flash: "off" | "on" | "auto" | "torch";
  /** Largest photos the phone can take; off: faster and smaller. */
  hd: boolean;
  grid: boolean;
  /** Take the picture by itself when the page lies still. */
  auto: boolean;
  /** Several pages into one document, or one page and done. */
  multi: boolean;
  /** Look of new pages; null: what suits the page. */
  look: string | null;
  sound: boolean;
  /** Says the tips aloud. */
  voice: boolean;
}
export const DEFAULT_CAMERA_PREFS: CameraPrefs = { flash: "off", hd: true, grid: false, auto: true, multi: true, look: null, sound: true, voice: false };

/** Folder on the phone that exported files go to (Android's folder picker). */
export interface SaveFolder {
  uri: string;
  name: string;
}
/** Folder that keeps a second copy of every PDF (`src/native/mirror.ts`). */
export interface MirrorSettings extends SaveFolder {
  /** Sensitive documents too: other apps can read that folder. */
  sensitive: boolean;
}

export interface AppSettings {
  version: 1;
  onboarding: OnboardingState;
  locale: "system" | Locale;
  theme: ThemePref;
  afterCapture: AfterCapture;
  documentsView: DocumentsView;
  appLock: { enabled: boolean; timeoutSec: number };
  writeSidecars: boolean;
  /** `granted`: reminders ring. `muted`: switched off in the app, whatever the system allows. */
  notifications: { asked: boolean; granted: boolean; muted: boolean };
  firstDocumentSavedAt: string | null;
  /** Fixed when the library is first created, so changing the UI language never moves it. */
  libraryRootName: string | null;
  /** Cloud sync target (null = this device only, the default). Credentials live in the keychain. */
  sync: SyncSettings | null;
  /** Google Drives that were left with "Stop syncing": the same account goes on in the same folder. */
  googleLeft: GoogleLeft[];
  camera: CameraPrefs;
  saveFolder: SaveFolder | null;
  mirror: MirrorSettings | null;
  /** Tools on the home screen, chosen by the user; null: by what they use the app for. */
  homeTools: string[] | null;
  /** Ask for the fingerprint before the ID wallet opens. */
  walletLock: boolean;
  /** Android: other apps' file picker shows the library (never with the app lock on). */
  inPicker: boolean;
  /** What was looked for lately, newest first. */
  recentSearches: string[];
  /** Last choices of the tools ("compress.target", "translate.to"…), see `usePref`. */
  prefs: Record<string, unknown>;
}

export interface SyncSettings {
  targetId: string;
  kind: StorageKind;
  /** Library folder inside the provider, e.g. "/Freedomscan". */
  rootPath: string;
  accountLabel: string;
  connectedAt: string;
  lastSyncAt: string | null;
  /** Existing documents were queued for the first upload. */
  adopted: boolean;
  /** Google Drive: whose it is and which folder. Not with the keys, so that both are known when those are lost. */
  google?: { accountId: string; folderId: string };
}

export const APP_LOCK_TIMEOUTS = [0, 60, 300] as const;

export function defaultSettings(requiresConsent: boolean): AppSettings {
  return {
    version: 1,
    onboarding: initialOnboarding({ requiresConsent }),
    locale: "system",
    theme: "system",
    afterCapture: "review",
    documentsView: "grid",
    appLock: { enabled: false, timeoutSec: 0 },
    writeSidecars: false,
    notifications: { asked: false, granted: false, muted: false },
    firstDocumentSavedAt: null,
    libraryRootName: null,
    sync: null,
    googleLeft: [],
    camera: { ...DEFAULT_CAMERA_PREFS },
    saveFolder: null,
    mirror: null,
    homeTools: null,
    walletLock: false,
    inPicker: true,
    recentSearches: [],
    prefs: {},
  };
}

const STEPS: OnboardingStep[] = ["consent", "welcome", "uses", "storage", "camera", "firstScan", "done"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strings = (v: readonly unknown[]): string[] => v.filter((x): x is string => typeof x === "string");
const usesIn = (raw: unknown): UseCase[] | null => (Array.isArray(raw) ? raw.filter((u): u is UseCase => UseCase.safeParse(u).success) : null);

function parseOnboarding(raw: unknown, fallback: OnboardingState): OnboardingState {
  if (!isObj(raw)) return fallback;
  const step = STEPS.includes(raw.step as OnboardingStep) ? (raw.step as OnboardingStep) : fallback.step;
  const consent = raw.consent;
  const storage = StorageKind.safeParse(raw.storage);
  const camera = raw.camera === "granted" || raw.camera === "denied" ? raw.camera : "unknown";
  return {
    ...fallback,
    step,
    history: Array.isArray(raw.history) ? (raw.history.filter((s) => STEPS.includes(s as OnboardingStep)) as OnboardingStep[]) : [],
    requiresConsent: bool(raw.requiresConsent, fallback.requiresConsent),
    consent:
      consent === "agreed" || consent === "declined" || consent === "not_required" ? consent : fallback.consent,
    consentAt: str(raw.consentAt),
    basicMode: bool(raw.basicMode, false),
    uses: usesIn(raw.uses) ?? [],
    usesBefore: usesIn(raw.usesBefore),
    usesSkipped: bool(raw.usesSkipped, false),
    storage: storage.success ? storage.data : null,
    storageChosenLater: bool(raw.storageChosenLater, false),
    camera,
    firstDocumentSaved: bool(raw.firstDocumentSaved, false),
  };
}

export function parseSettings(raw: unknown, requiresConsent: boolean): AppSettings {
  const d = defaultSettings(requiresConsent);
  if (!isObj(raw)) return d;
  const locale = raw.locale === "system" || LOCALES.includes(raw.locale as Locale) ? (raw.locale as AppSettings["locale"]) : d.locale;
  const theme = raw.theme === "light" || raw.theme === "dark" || raw.theme === "system" ? raw.theme : d.theme;
  const lock = isObj(raw.appLock) ? raw.appLock : {};
  const timeout = Number(lock.timeoutSec);
  const notif = isObj(raw.notifications) ? raw.notifications : {};
  const onboarding = parseOnboarding(raw.onboarding, d.onboarding);
  // A CN build must never skip consent because of a settings file from another edition.
  if (requiresConsent && onboarding.consent === "not_required") {
    return { ...d, locale, theme };
  }
  return {
    version: 1,
    onboarding,
    locale,
    theme,
    afterCapture: raw.afterCapture === "save" ? "save" : "review",
    documentsView: raw.documentsView === "list" ? "list" : "grid",
    appLock: {
      enabled: bool(lock.enabled, false),
      timeoutSec: (APP_LOCK_TIMEOUTS as readonly number[]).includes(timeout) ? timeout : 0,
    },
    writeSidecars: bool(raw.writeSidecars, false),
    notifications: { asked: bool(notif.asked, false), granted: bool(notif.granted, false), muted: bool(notif.muted, false) },
    firstDocumentSavedAt: str(raw.firstDocumentSavedAt),
    libraryRootName: str(raw.libraryRootName),
    sync: parseSync(raw.sync),
    googleLeft: Array.isArray(raw.googleLeft) ? raw.googleLeft.flatMap(parseLeft) : [],
    camera: parseCamera(raw.camera),
    saveFolder: parseFolder(raw.saveFolder),
    mirror: isObj(raw.mirror) && parseFolder(raw.mirror) ? { ...parseFolder(raw.mirror)!, sensitive: bool(raw.mirror.sensitive, false) } : null,
    homeTools: Array.isArray(raw.homeTools) ? strings(raw.homeTools) : null,
    walletLock: bool(raw.walletLock, false),
    inPicker: bool(raw.inPicker, true),
    recentSearches: Array.isArray(raw.recentSearches) ? strings(raw.recentSearches).slice(0, 8) : [],
    prefs: isObj(raw.prefs) ? raw.prefs : {},
  };
}

function parseFolder(raw: unknown): SaveFolder | null {
  const uri = isObj(raw) ? str(raw.uri) : null;
  return uri ? { uri, name: str((raw as Record<string, unknown>).name) ?? "" } : null;
}

function parseCamera(raw: unknown): CameraPrefs {
  const d = DEFAULT_CAMERA_PREFS;
  if (!isObj(raw)) return { ...d };
  return {
    flash: raw.flash === "on" || raw.flash === "auto" || raw.flash === "torch" ? raw.flash : "off",
    hd: bool(raw.hd, d.hd),
    grid: bool(raw.grid, d.grid),
    auto: bool(raw.auto, d.auto),
    multi: bool(raw.multi, d.multi),
    look: str(raw.look),
    sound: bool(raw.sound, d.sound),
    voice: bool(raw.voice, d.voice),
  };
}

function parseSync(raw: unknown): SyncSettings | null {
  if (!isObj(raw)) return null;
  const kind = StorageKind.safeParse(raw.kind);
  const targetId = str(raw.targetId);
  const rootPath = str(raw.rootPath);
  if (!kind.success || kind.data === "device" || !targetId || !rootPath) return null;
  const google = isObj(raw.google) ? { accountId: str(raw.google.accountId), folderId: str(raw.google.folderId) } : null;
  return {
    targetId,
    kind: kind.data,
    rootPath,
    accountLabel: str(raw.accountLabel) ?? "",
    connectedAt: str(raw.connectedAt) ?? new Date(0).toISOString(),
    lastSyncAt: str(raw.lastSyncAt),
    adopted: bool(raw.adopted, false),
    ...(google?.accountId && google.folderId ? { google: { accountId: google.accountId, folderId: google.folderId } } : {}),
  };
}

function parseLeft(raw: unknown): GoogleLeft[] {
  if (!isObj(raw)) return [];
  const [accountId, folderId, targetId] = [str(raw.accountId), str(raw.folderId), str(raw.targetId)];
  return accountId && folderId && targetId ? [{ accountId, folderId, targetId }] : [];
}

/** App lock (§9): lock again when the app was in the background longer than the timeout. */
export function shouldLock(
  lock: AppSettings["appLock"],
  state: { backgroundedAt: number | null; now: number; unlocked: boolean },
): boolean {
  if (!lock.enabled) return false;
  if (!state.unlocked) return true;
  if (state.backgroundedAt === null) return false;
  const away = state.now - state.backgroundedAt;
  // Less than nothing: the clock was set back, and nobody knows for how long the app was away.
  return away < 0 || away >= lock.timeoutSec * 1000;
}

/**
 * All there is to do before a locked app is to unlock it: so it asks by itself, once each time somebody comes to it.
 * After "cancel" it waits for the button. On older phones the question is a screen of the system, and the app is in the
 * background for it: whoever cancels there would be asked again and again, if that counted as having been away.
 */
export function lockAsker(ask: () => Promise<void>): { /** Somebody is in front of the app. */ front: () => void; /** They have left it. */ away: () => void } {
  let asked = false;
  let asking = false;
  return {
    front: () => {
      if (asked) return;
      asked = asking = true;
      void ask().finally(() => (asking = false));
    },
    away: () => {
      if (!asking) asked = false;
    },
  };
}
