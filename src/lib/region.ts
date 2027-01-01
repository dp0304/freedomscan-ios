/**
 * Region / edition (§4). The build-time env `EXPO_PUBLIC_REGION` (intl-us default, intl-eu, cn)
 * selects the region profile from @freedomscan/regions. Everything edition-specific in the app
 * (consent-first onboarding, storage options, login methods, prices, locales) reads this profile.
 */
import { RegionCode, type Locale } from "@freedomscan/schema";
import { getRegionProfile, type RegionProfile, type StorageProviderInfo } from "@freedomscan/regions";
import { isCredentialKind, isGoogle } from "./sync/targets.ts";

export type { RegionProfile, StorageProviderInfo };

export const DEFAULT_REGION: RegionCode = "intl-us";

/** `EXPO_PUBLIC_REGION` → RegionCode. Unknown / empty → intl-us. Accepts "us", "eu", "intl" shorthands. */
export function resolveRegionCode(raw: string | null | undefined): RegionCode {
  const v = (raw ?? "").trim().toLowerCase();
  const aliases: Record<string, RegionCode> = { us: "intl-us", intl: "intl-us", eu: "intl-eu", china: "cn", "zh-cn": "cn" };
  const candidate = aliases[v] ?? v;
  const parsed = RegionCode.safeParse(candidate);
  return parsed.success ? parsed.data : DEFAULT_REGION;
}

export const loadRegionProfile = (code: RegionCode): RegionProfile => getRegionProfile(code);

export type DevicePlatform = "ios" | "android" | "web";

export interface StorageOptionGroups {
  main: StorageProviderInfo[];
  advanced: StorageProviderInfo[];
}

/**
 * Storage cards for onboarding (§8.1, §13.2) and Me › Storage (§13.10), in profile order.
 * Apple-only providers (iCloud) are hidden on Android. Nothing is preselected (decision #3).
 */
export function storageOptions(profile: RegionProfile, platform: DevicePlatform): StorageOptionGroups {
  const visible = profile.storage.filter((s) => !(s.appleOnly && platform !== "ios"));
  return { main: visible.filter((s) => !s.advanced), advanced: visible.filter((s) => s.advanced) };
}

/**
 * Places of the user's own that the app can back up to, in the order they are shown. Google Drive is first: signing in
 * with Google is the only account the app itself offers. The others are storage or a server people run or rent
 * themselves. (An edition without Google has none in its profile.)
 */
export function backupOptions(profile: RegionProfile): StorageProviderInfo[] {
  const places = profile.storage.filter((s) => isGoogle(s.kind) || isCredentialKind(s.kind) || s.kind === "self_hosted");
  return [...places.filter((s) => isGoogle(s.kind)), ...places.filter((s) => !isGoogle(s.kind))];
}

/** Locales offered in the language picker for this edition (cn: zh-Hans + en, §4.1). */
export function availableLocales(profile: RegionProfile): Locale[] {
  return profile.locales.length > 0 ? profile.locales : ["en"];
}
