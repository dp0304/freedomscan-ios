/** Notifications of the phone: Android's own alarms (`modules/fs-remind`), Apple's on the iPhone. Every call fails soft. */
import { requireOptionalNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";
import type { Upcoming } from "../lib/reminders.ts";
import { isoDateTimeLocal } from "../lib/time.ts";
import { openSystemSettings } from "./platform.ts";

/** What the system says. "ask": it has not decided, or would ask once more. */
export type Allowed = "yes" | "ask" | "blocked";

interface Phone {
  /** `name`: what the reminders are called, in the app's language. */
  setUp: (name: string) => void;
  allowed: (ask: boolean) => Promise<Allowed>;
  /** The system's page with the switch. */
  settings: () => void;
  plan: (list: readonly Upcoming[]) => Promise<void>;
  /** The screen of the notification that was tapped last, once. */
  opened: () => unknown;
  onTapped: (look: () => void) => { remove: () => void } | undefined;
}

/** Names and answers of `FsRemindModule.kt`. */
declare class FsRemind extends NativeModule<{ tapped: () => void }> {
  name(name: string): void;
  permission(ask: boolean): Promise<Allowed>;
  settings(): void;
  plan(items: { at: string; title: string; body: string; late: string; url: string }[]): Promise<void>;
  opened(): string | null;
}

function android(): Phone {
  const M = requireOptionalNativeModule<FsRemind>("FsRemind");
  return {
    setUp: (name) => M?.name(name),
    allowed: async (ask) => (await M?.permission(ask)) ?? "blocked",
    settings: () => M?.settings(),
    // By the clock on the wall: nine o'clock is nine o'clock in another time zone, too.
    plan: async (list) => M?.plan(list.map(({ at, title, body, late, url }) => ({ at: isoDateTimeLocal(at).slice(0, 16), title, body, late, url }))),
    opened: () => M?.opened(),
    onTapped: (look) => M?.addListener("tapped", look),
  };
}

function iphone(N: typeof import("expo-notifications")): Phone {
  let ready = false;
  return {
    setUp: () => {
      if (ready) return;
      ready = true;
      N.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
    },
    allowed: async (ask) => {
      const p = await (ask ? N.requestPermissionsAsync() : N.getPermissionsAsync());
      return p.granted ? "yes" : p.canAskAgain ? "ask" : "blocked";
    },
    settings: openSystemSettings,
    plan: async (list) => {
      await N.cancelAllScheduledNotificationsAsync();
      for (const { at, title, body, url } of list) await N.scheduleNotificationAsync({ content: { title, body, data: { url } }, trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: at } });
    },
    opened: () => {
      const url = N.getLastNotificationResponse()?.notification.request.content.data?.url;
      N.clearLastNotificationResponse();
      return url;
    },
    onTapped: (look) => N.addNotificationResponseReceivedListener(look),
  };
}

// Left out of the Android app, whose expo-notifications would bring Google's push service (`package.json`, autolinking).
const phone: Phone = Platform.OS === "ios" ? iphone(require("expo-notifications")) : android();

export function setUpNotifications(name: string): void {
  try {
    phone.setUp(name);
  } catch {
    // Reminders stay in the app.
  }
}
export const notificationState = (): Promise<Allowed> => phone.allowed(false).catch(() => "blocked");
export const requestNotifications = async (): Promise<boolean> => (await phone.allowed(true).catch(() => "blocked")) === "yes";
/** Where the user switches them on when the system no longer asks. */
export function openNotificationSettings(): void {
  try {
    phone.settings();
  } catch {
    openSystemSettings();
  }
}
/** These and no others: what was planned before is forgotten. */
export const planNotifications = (list: readonly Upcoming[]): Promise<void> => phone.plan(list).catch(() => undefined);

/** Calls back with the screen of a tapped notification, also the one that started the app. */
export function onNotificationOpened(open: (url: string) => void): () => void {
  const look = () => {
    const url = phone.opened();
    if (typeof url === "string" && url.startsWith("/")) open(url);
  };
  try {
    look();
    const sub = phone.onTapped(look);
    return () => sub?.remove();
  } catch {
    return () => undefined;
  }
}
