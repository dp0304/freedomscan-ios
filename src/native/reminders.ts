/** Reminders of saved documents: changing them, the permission they need, and the notifications that come of them. */
import type { ReminderSpec } from "@freedomscan/schema";
import type { AppI18n } from "../lib/i18n/index.ts";
import { updateDocumentMeta } from "../lib/library/documents.ts";
import type { LibraryRepository } from "../lib/library/types.ts";
import { upcoming } from "../lib/reminders.ts";
import type { AppContextValue } from "../state/app.tsx";
import { notificationState, openNotificationSettings, planNotifications, requestNotifications } from "./notifications.ts";

type App = Pick<AppContextValue, "library" | "deps" | "settings" | "update" | "refresh" | "syncReminders">;

/**
 * Lets reminders ring; the system is asked when it has not decided yet. False: this phone stays silent.
 * `again`: the user pressed a button that says so. Then what was switched off in the app comes back, and the system's
 * settings open where it no longer asks.
 */
export async function allowReminders(app: App, again = false): Promise<boolean> {
  if (app.settings.notifications.muted && !again) return false;
  const state = await notificationState();
  const granted = state === "yes" || (state === "ask" && (await requestNotifications()));
  app.update((s) => ({ ...s, notifications: { asked: true, granted, muted: false } }));
  if (granted) await app.syncReminders(true);
  else if (state === "blocked" && again) openNotificationSettings();
  return granted;
}

/** No reminder rings until the user switches them on again. */
export async function muteReminders(app: App): Promise<void> {
  app.update((s) => ({ ...s, notifications: { asked: true, granted: false, muted: true } }));
  await running;
  scheduled = "";
  await planNotifications([]);
}

/** Gives a document other reminders; `change` gets the ones it has. They are part of the document, so they go with it to the cloud. */
export async function changeReminders(app: App, docId: string, change: (now: ReminderSpec[]) => ReminderSpec[]): Promise<void> {
  const doc = await app.library?.repo.getDocument(docId);
  if (!doc || !app.deps) return;
  await updateDocumentMeta(docId, { reminders: change(doc.meta.reminders) }, app.deps);
  app.refresh();
  await app.syncReminders();
}

let running: Promise<void> | null = null;
let again: (() => Promise<void>) | null = null;
/** What the last pass of this run scheduled: the same once more is no work. */
let scheduled = "";

/** Schedules all notifications anew when something about them changed. One pass at a time: two at once would ring twice. */
export function scheduleReminders(repo: LibraryRepository, i18n: AppI18n, discreet: boolean): Promise<void> {
  const pass = () => scheduleAll(repo, i18n, discreet);
  if (running) {
    again = pass;
    return running;
  }
  running = (async () => {
    await pass();
    while (again) {
      const next = again;
      again = null;
      await next();
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

async function scheduleAll(repo: LibraryRepository, i18n: AppI18n, discreet: boolean): Promise<void> {
  const list = await upcoming(repo, i18n, new Date(), discreet);
  const mark = JSON.stringify(list);
  if (mark === scheduled) return;
  scheduled = "";
  await planNotifications(list);
  scheduled = mark;
}
