/**
 * App state: settings, region profile, i18n, the on-device library and theme.
 * CN edition: nothing is opened or requested before the consent step (§8.1 step 0).
 */
import type { RegionProfile } from "@freedomscan/regions";
import type { Locale, RegionCode, SyncState, UseProfile } from "@freedomscan/schema";
import { getLocales } from "expo-localization";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState as RNAppState, useColorScheme } from "react-native";
import { backupState, needsLook } from "../lib/backup-words.ts";
import { buildUseProfile } from "../lib/home.ts";
import { createAppI18n, negotiateAppLocale, type AppI18n } from "../lib/i18n/index.ts";
import { libraryChanges } from "../lib/library/changes.ts";
import { purgeExpiredTrash, type DocumentDeps } from "../lib/library/documents.ts";
import { libraryRootName } from "../lib/library/files.ts";
import { ensureDefaultFolders, type FolderNamer } from "../lib/library/folders.ts";
import { allowNetwork, reachable } from "../lib/network.ts";
import { networkAllowed, onboardingReducer, type OnboardingEvent, type OnboardingState } from "../lib/onboarding.ts";
import { availableLocales, loadRegionProfile, resolveRegionCode } from "../lib/region.ts";
import { sessionStore } from "../lib/session.ts";
import { defaultSettings, parseSettings, shouldLock, type AppSettings } from "../lib/settings.ts";
import type { Library } from "../native/library.ts";
import { openOnce, type DocsContext, type OpenLibrary } from "../native/open-docs.ts";
import { syncController, type SyncStatus } from "../native/sync.ts";
import { hideInRecents, shareLibrary } from "../native/entry.ts";
import { notificationState, setUpNotifications } from "../native/notifications.ts";
import { authenticate, hasNoScreenLock } from "../native/platform.ts";
import { scheduleReminders } from "../native/reminders.ts";
import { libraryThere, readSettingsJson, writeSettingsJson } from "../native/settings-file.ts";
import { setCjkText } from "../ui/kit.tsx";
import { ThemeContext, themeFor, type Scheme } from "../ui/theme.ts";

export interface AppContextValue {
  settings: AppSettings;
  update(fn: (s: AppSettings) => AppSettings): void;
  onboard(e: OnboardingEvent): void;
  i18n: AppI18n;
  t: AppI18n["t"];
  locale: Locale;
  region: RegionCode;
  profile: RegionProfile;
  library: Library | null;
  /** Set when the library could not be opened (the storage is full…): tries again. */
  reopen: (() => void) | null;
  deps: DocumentDeps | null;
  namer: FolderNamer;
  useProfile: UseProfile;
  /** The library was changed: lists look again (`useLibraryQuery`). */
  refresh(): void;
  scheme: Scheme;
  locked: boolean;
  unlock(): Promise<void>;
  syncReminders(granted?: boolean): Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(AppContext);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(syncController.subscribe, syncController.get);
}

let backupTrouble = false;
/** The backup needs a look. Keeps its answer while the next pass tries, so that the dot on the tab does not blink with every try. */
export function useBackupTrouble(): boolean {
  return useSyncExternalStore(syncController.subscribe, () => {
    const s = syncController.get();
    if (!s.running) backupTrouble = needsLook(backupState(s));
    return backupTrouble;
  });
}

/** The state of one document; null without a cloud. A list draws a row again only when its own state changes. */
export function useSyncState(documentId: string): SyncState | null {
  return useSyncExternalStore(syncController.subscribe, () => {
    const s = syncController.get();
    return s.state === "off" ? null : (s.states[documentId] ?? "local");
  });
}

/** How far the pass is that runs now; null while there is nothing to fetch or to send. */
export function useSyncProgress(): SyncStatus["progress"] {
  return useSyncExternalStore(syncController.subscribe, () => syncController.get().progress);
}

/** A phone that was just connected to a full cloud folder; one or two files are not worth a word. */
export function useArriving(): boolean {
  return useSyncExternalStore(syncController.subscribe, () => {
    const p = syncController.get().progress;
    return p !== null && p.direction === "down" && p.total > 3;
  });
}

export function useSession() {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.get);
}

/** Library access is allowed once CN consent was answered (agree or basic mode). */
export function libraryAllowed(o: OnboardingState): boolean {
  return !o.requiresConsent || o.consent !== null;
}

const region = resolveRegionCode(process.env.EXPO_PUBLIC_REGION);
const profile = loadRegionProfile(region);

export function AppProvider({ children, splash }: { children: ReactNode; splash: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [open, setOpen] = useState<OpenLibrary | null>(null);
  /** The library could not be opened. */
  const [closed, setClosed] = useState(false);
  const library = open?.library ?? null;
  const [locked, setLocked] = useState(false);
  const backgroundedAt = useRef<number | null>(null);
  const systemScheme = useColorScheme();

  useEffect(() => {
    void (async () => {
      const loaded = parseSettings(await readSettingsJson(), profile.legal.consentBeforeAnything);
      setSettings(loaded);
      setLocked(loaded.appLock.enabled);
    })();
  }, []);

  const update = useCallback((fn: (s: AppSettings) => AppSettings) => {
    setSettings((prev) => {
      const next = fn(prev ?? defaultSettings(profile.legal.consentBeforeAnything));
      if (next !== prev) void writeSettingsJson(next).catch(() => undefined);
      return next;
    });
  }, []);

  const locale: Locale = useMemo(() => {
    const available = availableLocales(profile);
    if (settings && settings.locale !== "system" && available.includes(settings.locale)) return settings.locale;
    return negotiateAppLocale(
      getLocales().map((l) => l.languageTag),
      available,
    );
  }, [settings?.locale]);
  const i18n = useMemo(() => createAppI18n(locale), [locale]);
  useEffect(() => setCjkText(locale.startsWith("zh") || locale === "ja" || locale === "ko"), [locale]);
  const namer: FolderNamer = useMemo(() => ({ folder: (key) => i18n.folder(key) }), [i18n]);

  // While this is drawn, not after it: what is on the screen asks as soon as it is there.
  allowNetwork(settings !== null && networkAllowed(settings.onboarding));

  const allowed = settings ? libraryAllowed(settings.onboarding) : false;
  const chosenRoot = settings?.libraryRootName ?? null;
  const rootName = useMemo(() => {
    if (chosenRoot) return chosenRoot;
    const { latin, zhHant, zhHans } = profile.brand;
    const likely = libraryRootName(locale, profile.brand);
    return libraryThere([likely, latin, zhHant, zhHans]) ?? likely;
  }, [chosenRoot, locale]);

  const context = useRef<DocsContext>(null!);
  context.current = { i18n, locale, region, namer, writeSidecars: settings?.writeSidecars ?? false };

  // Open the library once allowed; the root folder name is fixed on first open.
  const openNow = () => {
    setClosed(false);
    openOnce(rootName, locale, () => context.current).then(setOpen, () => setClosed(true));
  };
  const reopen = useRef(openNow);
  reopen.current = openNow;
  useEffect(() => {
    if (!settings || !allowed || library) return;
    if (!settings.libraryRootName) update((s) => ({ ...s, libraryRootName: rootName }));
    reopen.current();
  }, [allowed, settings === null]);
  // Room was made, or whatever had the files in use is done.
  useEffect(() => {
    if (!closed) return;
    const sub = RNAppState.addEventListener("change", (state) => state === "active" && reopen.current());
    return () => sub.remove();
  }, [closed]);

  const deps: DocumentDeps | null = useMemo(
    () => (open ? { repo: open.library.repo, files: open.library.files, docs: open.docs, reminderTitle: (_s, m) => m.title } : null),
    [open],
  );

  // Default folders for the chosen uses (§7.3), created in the current UI language.
  const uses = settings?.onboarding.uses ?? [];
  const usesKey = uses.join(",");
  const pastUses = settings ? !["consent", "welcome", "uses"].includes(settings.onboarding.step) : false;
  useEffect(() => {
    if (!library || !pastUses) return;
    void ensureDefaultFolders(library.repo, library.files, uses, namer, { year: new Date().getFullYear() })
      .then(libraryChanges.tell)
      .catch(() => undefined);
  }, [library, usesKey, pastUses]);

  // Maintenance: go on with PDFs and text the last run did not finish; empty old trash.
  useEffect(() => {
    if (!open || !deps) return;
    void open.docs.resume().catch(() => undefined);
    void purgeExpiredTrash(deps).then(
      (purged) => purged > 0 && libraryChanges.tellSoon(),
      () => undefined,
    );
  }, [open, deps]);

  // Also right after the permission was given (`granted`): the settings here are still the old ones then.
  const hidden = settings?.appLock.enabled ?? false;
  const syncReminders = useCallback(
    async (granted = settings?.notifications.granted) => {
      if (library && granted) await scheduleReminders(library.repo, i18n, hidden);
    },
    [library, settings?.notifications.granted, i18n, hidden],
  );

  useEffect(() => setUpNotifications(i18n.t("rm.title")), [i18n]);
  // The system's own switch may have been turned while the app was away. What was switched off in the app stays off.
  useEffect(() => {
    if (!library) return;
    const look = async () => {
      const allowed = (await notificationState()) === "yes";
      update((s) => {
        const granted = allowed && !s.notifications.muted;
        return granted === s.notifications.granted ? s : { ...s, notifications: { ...s.notifications, granted } };
      });
    };
    void look();
    const sub = RNAppState.addEventListener("change", (state) => state === "active" && void look());
    return () => sub.remove();
  }, [library, update]);
  // All of them once per start, when the first screen has long been there, and again in another language or with a lock on the app.
  const rings = settings?.notifications.granted ?? false;
  useEffect(() => {
    if (!library || !rings) return;
    const id = setTimeout(() => void syncReminders(), 4000);
    return () => clearTimeout(id);
  }, [library, rings, syncReminders]);
  const plan = useRef(syncReminders);
  plan.current = syncReminders;

  // Cloud sync (§8.9): only when the user connected a target; the device stays the default.
  const syncTarget = settings && reachable(settings);
  useEffect(() => {
    if (!open || !library || !syncTarget) {
      syncController.configure(null);
      return;
    }
    syncController.configure({
      target: syncTarget,
      library,
      region,
      locale,
      onReplaced: (id, sameAs) => open.docs.newPdf(id, sameAs),
      onUnfinished: (id) => open.docs.outdated(id),
      onArrived: libraryChanges.tellSoon,
      onPassDone: (t) => {
        update((s) => (s.sync?.targetId === t.targetId ? { ...s, sync: { ...s.sync, lastSyncAt: t.lastSyncAt, adopted: true } } : s));
        libraryChanges.tellSoon();
        // Documents that came, changed or went have reminders, too.
        void plan.current();
      },
    });
  }, [open, syncTarget?.targetId, syncTarget?.adopted, locale]);
  useEffect(() => {
    if (!library || !syncTarget) return;
    void syncController.syncNow();
    const sub = RNAppState.addEventListener("change", (state) => {
      if (state === "active") void syncController.syncNow();
    });
    return () => sub.remove();
  }, [library, syncTarget?.targetId]);

  // App lock: lock again after the timeout in the background.
  const appLock = settings?.appLock;
  useEffect(() => {
    if (!appLock) return;
    if (!appLock.enabled) return setLocked(false);
    const sub = RNAppState.addEventListener("change", (state) => {
      if (state === "background") {
        backgroundedAt.current = Date.now();
        // That is certain already, and whoever comes back doesn't see for a moment what was open.
        if (appLock.timeoutSec === 0) setLocked(true);
      }
      if (state === "active") {
        if (shouldLock(appLock, { backgroundedAt: backgroundedAt.current, now: Date.now(), unlocked: true })) setLocked(true);
        backgroundedAt.current = null;
      }
    });
    return () => sub.remove();
  }, [appLock?.enabled, appLock?.timeoutSec]);
  useEffect(() => hideInRecents(appLock?.enabled === true), [appLock?.enabled]);

  // What the file picker of the system shows: nothing with a lock before the app, no cards with one before the wallet.
  const inPicker = settings !== null && settings.inPicker && !settings.appLock.enabled;
  const walletLock = settings?.walletLock === true;
  useEffect(() => {
    if (settings === null || (inPicker && !library)) return;
    let alive = true;
    void (async () => {
      const cards = inPicker && walletLock ? await library?.repo.findFolderByKey("ids") : null;
      if (alive) await shareLibrary(inPicker && library ? library.files.rootUri : null, cards ? [cards.path] : []);
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [library, settings === null, inPicker, walletLock]);

  const unlock = useCallback(async () => {
    // Whoever has switched the phone's own lock off must still get to their documents.
    if (!(await hasNoScreenLock()) && !(await authenticate(i18n.t("m.lock.prompt"), i18n.t("common.cancel")))) return;
    // Older phones ask on a screen of the system: the app was in the background for that, and must not lock again.
    backgroundedAt.current = null;
    setLocked(false);
  }, [i18n]);

  const scheme: Scheme = settings?.theme === "light" || settings?.theme === "dark" ? settings.theme : systemScheme === "dark" ? "dark" : "light";
  const theme = useMemo(() => themeFor(scheme), [scheme]);
  const useProfile = useMemo(() => buildUseProfile(uses), [usesKey]);
  const onboard = useCallback((e: OnboardingEvent) => update((s) => ({ ...s, onboarding: onboardingReducer(s.onboarding, e) })), [update]);

  // Every component that knows the app is drawn again when this object changes: only for the things in it.
  const value = useMemo(
    (): AppContextValue | null =>
      settings && {
        settings,
        update,
        onboard,
        i18n,
        t: i18n.t,
        locale,
        region,
        profile,
        library,
        reopen: closed ? () => reopen.current() : null,
        deps,
        namer,
        useProfile,
        refresh: libraryChanges.tell,
        scheme,
        locked: locked && settings.appLock.enabled,
        unlock,
        syncReminders,
      },
    [settings, update, onboard, i18n, locale, library, closed, deps, namer, useProfile, scheme, locked, unlock, syncReminders],
  );
  if (!value) return <>{splash}</>;
  return (
    <ThemeContext.Provider value={theme}>
      <AppContext.Provider value={value}>{children}</AppContext.Provider>
    </ThemeContext.Provider>
  );
}
