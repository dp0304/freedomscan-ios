/**
 * Codes: read from pictures, remembered on this phone, and handed to whoever can do something with
 * them. Nothing is opened, joined, called or saved by itself.
 */
import { requireOptionalNativeModule } from "expo";
import { scanFromURLAsync } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import { startActivityAsync } from "expo-intent-launcher";
import { useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";
import type { CodeContent, CodeType } from "../lib/codes/content.ts";
import { readRecords, withCode, type CodeRecord } from "../lib/codes/history.ts";
import { nameToSave } from "../lib/codes/names.ts";
import { calendarMs } from "../lib/codes/when.ts";
import { isoDateTimeLocal } from "../lib/time.ts";
import { noteSmall, readSmall } from "./small-files.ts";

export interface ReadCode {
  type: CodeType;
  text: string;
  /** x0,y0 … x3,y3 as fractions of the upright picture; null when unknown. */
  corners: number[] | null;
}

interface Native {
  readCodes?(uri: string, kinds: readonly string[], side: number): Promise<ReadCode[]>;
  joinWifi?(ssid: string, password: string, security: string, hidden: boolean): Promise<"saved" | "no" | "unavailable">;
}
const native = requireOptionalNativeModule<Native>("FsCamera");

export const ALL_CODES: readonly CodeType[] = ["qr", "aztec", "datamatrix", "pdf417", "maxicode", "code128", "code39", "code93", "codabar", "itf14", "ean13", "ean8", "upc_a", "upc_e"];

/** Codes in a picture, the largest first. `side`: how large to look at it; small tells whether it can be read from far away. */
export async function readCodes(uri: string, o: { kinds?: readonly CodeType[]; side?: number } = {}): Promise<ReadCode[]> {
  const kinds = o.kinds ?? ALL_CODES;
  if (native?.readCodes) {
    const found = await native.readCodes(uri, kinds, o.side ?? 3000);
    const size = (c: number[] | null) => (c ? Math.hypot(c[2]! - c[0]!, c[3]! - c[1]!) : 0);
    return [...found].sort((a, b) => size(b.corners) - size(a.corners));
  }
  // An iPhone without the module (Expo Go): QR codes only.
  if (Platform.OS !== "ios" || !kinds.includes("qr")) return [];
  return (await scanFromURLAsync(uri, ["qr"])).map((r) => ({ type: "qr", text: r.data, corners: null }));
}
export const canReadCodes = native?.readCodes !== undefined || Platform.OS === "ios";

// Doing something with one ------------------------------------------------------------------------------

const opens = (url: string): Promise<boolean> =>
  Linking.openURL(url).then(
    () => true,
    () => false,
  );
const starts = (action: string, params: Parameters<typeof startActivityAsync>[1]): Promise<boolean> =>
  Platform.OS !== "android"
    ? Promise.resolve(false)
    : startActivityAsync(action, params).then(
        () => true,
        () => false,
      );

/** The web in the user's own search app. */
export const searchFor = async (words: string): Promise<boolean> => (await starts("android.intent.action.WEB_SEARCH", { extra: { query: words } })) || opens(`https://duckduckgo.com/?q=${encodeURIComponent(words)}`);

/** Where the content can go on: opened, dialled, written, joined, saved. False: no app takes it. */
export async function actOnCode(c: CodeContent): Promise<boolean> {
  switch (c.kind) {
    case "url":
      return opens(c.url);
    case "app":
    case "otp":
      return opens(c.link);
    case "pay":
      return c.link ? opens(c.link) : false;
    case "email": {
      const q = [c.subject && `subject=${encodeURIComponent(c.subject)}`, c.body && `body=${encodeURIComponent(c.body)}`].filter(Boolean).join("&");
      return opens(`mailto:${encodeURIComponent(c.to).replace(/%40/g, "@").replace(/%2C/gi, ",")}${q ? `?${q}` : ""}`);
    }
    case "phone":
      return opens(`tel:${c.number.replace(/#/g, "%23")}`);
    case "sms":
      return opens(`sms:${c.number}${c.body ? `?body=${encodeURIComponent(c.body)}` : ""}`);
    case "place":
      return (Platform.OS === "android" && (await opens(`geo:${c.lat},${c.lon}?q=${c.lat},${c.lon}${c.label ? `(${encodeURIComponent(c.label)})` : ""}`))) || opens(`https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lon}`);
    case "contact": {
      const [phone, second, third] = c.phones;
      const [email, email2] = c.emails;
      // Android's numbers: 2 is a mobile, 3 one at work; for mail and address 2 is work. Without them everything is "home".
      const kind = (n?: string) => (n && c.mobiles ? (c.mobiles.includes(n) ? 2 : 3) : undefined);
      const work = (v?: string) => (v && c.mobiles ? 2 : undefined);
      const kinds = { phone_type: kind(phone), secondary_phone_type: kind(second), tertiary_phone_type: kind(third), email_type: work(email), secondary_email_type: work(email2), postal_type: work(c.address) };
      return starts("android.intent.action.INSERT", {
        type: "vnd.android.cursor.dir/contact",
        extra: Object.fromEntries(
          Object.entries({ name: nameToSave(c), company: c.company === c.name ? undefined : c.company, job_title: c.title, phone, secondary_phone: second, tertiary_phone: third, email, secondary_email: email2, postal: c.address, notes: [c.url, c.note].filter(Boolean).join("\n"), ...kinds }).filter(([, v]) => v),
        ) as Record<string, string | number>,
      });
    }
    case "event": {
      const begin = c.start ? calendarMs(c.start) : Date.now();
      // The calendar wants the morning after for whole days.
      const end = c.allDay ? calendarMs(c.end ?? c.start ?? "") + 86_400_000 : c.end ? calendarMs(c.end) : begin + 3_600_000;
      return starts("android.intent.action.INSERT", { type: "vnd.android.cursor.item/event", extra: { title: c.title, beginTime: begin, endTime: end, allDay: c.allDay, ...(c.place ? { eventLocation: c.place } : {}), ...(c.note ? { description: c.note } : {}) } });
    }
    case "product":
      return searchFor(c.digits);
    case "book":
      return searchFor(`ISBN ${c.isbn}`);
    case "text":
      return searchFor(c.text.slice(0, 300));
    case "wifi":
    case "invoice":
    case "boarding":
      return false;
  }
}

/**
 * `saved`: the system knows the network now and joins it. `copied`: this phone can't be told, so its
 * Wi-Fi settings are open and the password is in the clipboard. `no`: the user said no.
 */
export async function joinWifi(c: Extract<CodeContent, { kind: "wifi" }>): Promise<"saved" | "copied" | "no"> {
  const answer = (await native?.joinWifi?.(c.ssid, c.password ?? "", c.security, c.hidden).catch(() => "unavailable" as const)) ?? "unavailable";
  if (answer !== "unavailable") return answer;
  if (c.password) await Clipboard.setStringAsync(c.password);
  await starts("android.settings.WIFI_SETTINGS", {});
  return "copied";
}

// History -----------------------------------------------------------------------------------------------

const file = () => new File(Paths.document, "codes.json");
let items: readonly CodeRecord[] = [];
let loaded = false;
const listeners = new Set<() => void>();

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    items = readRecords(readSmall(file()) ?? "[]");
  } catch {
    items = [];
  }
}
function set(next: readonly CodeRecord[]): void {
  items = next;
  noteSmall(file(), JSON.stringify(items));
  for (const fn of listeners) fn();
}

let serial = 0;
export function rememberCode(code: { type: CodeType; text: string; more?: string }): void {
  load();
  set(withCode(items, { ...code, at: isoDateTimeLocal() }, `${Date.now().toString(36)}${++serial}`));
}
export const forgetCode = (id: string): void => set(items.filter((r) => r.id !== id));
/** Deleted by mistake: back to its place. */
export const recallCode = (r: CodeRecord): void => set([r, ...items.filter((x) => x.id !== r.id)].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)));
export const forgetCodes = (): void => set([]);
export function useCodeHistory(): readonly CodeRecord[] {
  load();
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => items,
  );
}
