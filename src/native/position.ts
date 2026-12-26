/** Asks the phone where it is: Android's own system (`modules/fs-place`), Apple's on the iPhone. What to make of the answers: `src/lib/pictures/position.ts`. */
import { requireOptionalNativeModule } from "expo";
import { PermissionsAndroid, Platform } from "react-native";
import type { PageLang } from "../lib/pictures/lang.ts";
import { fromAndroid, type AndroidAddress, type PhoneAddress } from "../lib/pictures/place.ts";
import type { Fix, Phone } from "../lib/pictures/position.ts";

export interface PlacePhone extends Phone {
  /** From the phone's own map service, which may ask the network; null where there is none. */
  address: (at: { lat: number; lon: number }, lang: PageLang) => Promise<PhoneAddress | null>;
}

/** Names and answers of `FsPlaceModule.kt`. */
interface FsPlace {
  enabled(): boolean;
  sources(): string[];
  known(): Promise<Fix[]>;
  ask(look: number, source: string): Promise<Fix | null>;
  stop(look: number): void;
  address(lat: number, lon: number, language: string): Promise<AndroidAddress | null>;
}

function android(): PlacePhone {
  const M = requireOptionalNativeModule<FsPlace>("FsPlace");
  const { ACCESS_FINE_LOCATION: FINE, ACCESS_COARSE_LOCATION: COARSE } = PermissionsAndroid.PERMISSIONS;
  const given = async () => ((await PermissionsAndroid.check(FINE)) ? "exact" : (await PermissionsAndroid.check(COARSE)) ? "rough" : null);
  let looks = 0;
  return {
    // Both at once: the system then lets its owner choose between the exact place and the approximate one. Whoever chose is not asked again.
    leave: async (ask) => {
      const now = await given();
      if (now || !ask) return now;
      await PermissionsAndroid.requestMultiple([FINE, COARSE]);
      return given();
    },
    enabled: async () => M?.enabled() ?? false,
    known: async () => (await M?.known()) ?? [],
    measure: () => {
      const look = ++looks;
      return { answers: M ? M.sources().map((s) => M.ask(look, s)) : [], stop: () => M?.stop(look) };
    },
    // With a country, or Chinese comes in the characters of the other side.
    address: async (at, lang) => {
      const a = await M?.address(at.lat, at.lon, { "zh-Hant": "zh-TW", "zh-Hans": "zh-CN", en: "en" }[lang]);
      return a ? fromAndroid(a) : null;
    },
  };
}

function iphone(Location: typeof import("expo-location")): PlacePhone {
  type Found = import("expo-location").LocationObject;
  const fix = (p: Found): Fix => ({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, at: p.timestamp });
  return {
    leave: async (ask) => {
      const p = await (ask ? Location.requestForegroundPermissionsAsync() : Location.getForegroundPermissionsAsync());
      return !p.granted ? null : p.ios?.accuracy === "reduced" ? "rough" : "exact";
    },
    enabled: () => Location.hasServicesEnabledAsync(),
    known: async () => {
      const p = await Location.getLastKnownPositionAsync();
      return p ? [fix(p)] : [];
    },
    // Apple mixes its sources itself, and stops by itself.
    measure: () => ({ answers: [Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).then(fix)], stop: () => undefined }),
    address: async (at) => (await Location.reverseGeocodeAsync({ latitude: at.lat, longitude: at.lon }))[0] ?? null,
  };
}

// Left out of the Android app, whose expo-location would ask a closed library of Google's (`package.json`, autolinking).
export const phone: PlacePhone = Platform.OS === "ios" ? iphone(require("expo-location")) : android();
