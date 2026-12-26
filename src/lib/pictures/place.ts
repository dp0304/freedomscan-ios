/** An address from the phone as one line, in the order people write it. */
export interface PhoneAddress {
  region?: string | null;
  city?: string | null;
  district?: string | null;
  subregion?: string | null;
  street?: string | null;
  streetNumber?: string | null;
  name?: string | null;
  formattedAddress?: string | null;
}

/** The same as Android names the parts (`android.location.Address`, by way of `modules/fs-place`). */
export interface AndroidAddress {
  adminArea: string | null;
  subAdminArea: string | null;
  locality: string | null;
  subLocality: string | null;
  thoroughfare: string | null;
  subThoroughfare: string | null;
  featureName: string | null;
  lines: string[];
}
export const fromAndroid = (a: AndroidAddress): PhoneAddress => ({
  region: a.adminArea,
  subregion: a.subAdminArea,
  city: a.locality,
  district: a.subLocality,
  street: a.thoroughfare,
  streetNumber: a.subThoroughfare,
  name: a.featureName,
  formattedAddress: a.lines.join(", "),
});

const clean = (s: string | null | undefined): string => (s ?? "").trim();
/** What is there, each name once. */
const once = (parts: (string | null | undefined)[]): string[] => parts.map(clean).filter((x, i, all) => x !== "" && all.indexOf(x) === i);
/** In Taiwan a 里, a few streets, stands where elsewhere the town is. */
const isVillage = (s: string): boolean => /[里村]$|\bVillage$/.test(s);

/**
 * What of an address is known when the position may be `accuracy` metres off: the phone's service always names a house, also
 * for a place that is only right by a kilometre or two.
 */
export function certain(a: PhoneAddress, accuracy: number | null): PhoneAddress {
  const off = accuracy ?? 500;
  if (off <= 50) return a;
  const { region, subregion, city, district, street } = a;
  if (off <= 200) return { region, subregion, city, district, street };
  const [largest, next, ...rest] = once([region, subregion, city, district]).filter((x) => !isVillage(x));
  return off <= 1000 && rest.length > 0 ? { region: largest, subregion: next, city: rest[0], district: rest[1] } : { region: largest, city: next };
}

export function placeName(a: PhoneAddress, lang: "zh-Hant" | "zh-Hans" | "en"): string {
  const street = clean(a.street);
  const number = clean(a.streetNumber);
  if (lang === "en") {
    const town = isVillage(clean(a.city)) ? clean(a.subregion) || clean(a.city) : clean(a.city) || clean(a.subregion);
    return once([number && street ? `${number} ${street}` : street || clean(a.name), street ? "" : a.district, town, a.region]).join(", ") || clean(a.formattedAddress);
  }
  // Large to small, nothing twice: "台北市" is region and city at once.
  let out = "";
  for (const part of once([a.region, a.subregion, a.city, a.district, street])) if (!out.includes(part)) out += part;
  if (number && street) out += /號$|号$/.test(number) ? number : /^\d+$/.test(number) ? `${number}${lang === "zh-Hant" ? "號" : "号"}` : number;
  else if (!street && clean(a.name) && !out.includes(clean(a.name)) && !/^[\d.,\s-]+$/.test(clean(a.name))) out += clean(a.name);
  return out || clean(a.formattedAddress);
}

/** "25.03396, 121.56447" and back. */
export const coordsText = (c: { lat: number; lon: number }): string => `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`;
export function parseCoords(text: string): { lat: number; lon: number } | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,，\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const [lat, lon] = [Number(m[1]), Number(m[2])];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
