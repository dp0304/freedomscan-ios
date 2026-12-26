/** Addresses the app opens in the browser. */
export const SOURCE_URL = "https://github.com/dp0304/freedomscan";

const decoded = (s: string): string => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
};

/**
 * An address the app was opened with from outside. A screen shows the picture that is named in its address (`photo`, `image`):
 * a file of the phone may be named there, nothing on the network, or a link on any web page could make the app ask a server.
 */
export function fromOutside(address: string): string {
  // Whoever takes the address apart later leaves these out, wherever they stand.
  const path = address.replace(/[\t\n\r]/g, "");
  const at = path.indexOf("?");
  if (at < 0) return path;
  const kept = path
    .slice(at + 1)
    .split("&")
    .filter((part) => {
      const [name = "", ...value] = part.split("=");
      return !/^(photo|image)$/.test(decoded(name)) || /^(file|content):\/\//i.test(decoded(value.join("=")));
    });
  return path.slice(0, at) + (kept.length ? `?${kept.join("&")}` : "");
}
