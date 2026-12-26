/** Days for the phone's own calendar. */
import { Platform } from "react-native";
import { calendarFile } from "../lib/reminders.ts";
import { actOnCode } from "./codes.ts";
import { writeCacheFile } from "./files.ts";
import { shareFile } from "./platform.ts";

/** Opens a new entry in the calendar, for the user to save. False: no app takes it. */
export async function addToCalendar(e: { id: string; title: string; day: string; note?: string }): Promise<boolean> {
  if (Platform.OS === "android") return actOnCode({ kind: "event", title: e.title, start: e.day, allDay: true, ...(e.note ? { note: e.note } : {}) });
  await shareFile(await writeCacheFile(calendarFile(e, new Date()), "calendar", `${e.day}.ics`), "text/calendar", e.title);
  return true;
}
