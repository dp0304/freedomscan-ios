/** Hands what stands in a text to the app that can do something with it. Nothing is called, sent or saved by itself. */
import { startActivityAsync } from "expo-intent-launcher";
import { Linking, Platform } from "react-native";
import type { Entity } from "../lib/read/entities.ts";

/** Resolves to false when no app on the phone takes it. */
export async function doWith(e: Entity, o: { title: string; locale: string }): Promise<boolean> {
  const open = (url: string): Promise<boolean> =>
    Linking.openURL(url).then(
      () => true,
      () => false,
    );
  switch (e.kind) {
    case "phone":
      return open(`tel:${e.value}`);
    case "email":
      return open(`mailto:${e.value}`);
    case "link":
      return open(e.value);
    case "address": {
      const q = encodeURIComponent(e.value);
      return (Platform.OS === "android" && (await open(`geo:0,0?q=${q}`))) || open(`https://www.google.com/maps/search/?api=1&query=${q}`);
    }
    case "parcel": {
      const lang = o.locale === "zh-Hant" ? "zh-tw" : o.locale === "zh-Hans" ? "zh-cn" : "en";
      return open(`https://t.17track.net/${lang}#nums=${encodeURIComponent(e.value)}`);
    }
    case "date": {
      const [y, m, d] = e.value.split("-").map(Number) as [number, number, number];
      // A whole day is counted from midnight in Greenwich.
      const begin = Date.UTC(y, m - 1, d);
      return startActivityAsync("android.intent.action.INSERT", { type: "vnd.android.cursor.item/event", extra: { title: o.title, beginTime: begin, endTime: begin + 86_400_000, allDay: true } }).then(
        () => true,
        () => false,
      );
    }
  }
}
