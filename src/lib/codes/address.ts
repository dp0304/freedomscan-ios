/**
 * Where a link really goes, before anybody opens it. Codes stuck over other codes are a common trap:
 * the site stands large on the screen, and what often goes wrong with addresses is said in words.
 * Nothing is looked up online.
 */

export type AddressWarning =
  /** Not a page of the web: a script, a file, a command for the phone. Never opened. */
  | "blocked"
  /** A well-known name stands in front, but the site is another one. */
  | "disguise"
  /** Letters of another alphabet, or digits, that look like the ones of a well-known name. */
  | "lookalike"
  /** `known.com@other.com`: everything before the @ is decoration. */
  | "userinfo"
  /** Numbers instead of a name. */
  | "ip"
  /** Loads a program. */
  | "program"
  /** A short link: only opening it shows where it leads. */
  | "short"
  /** Not encrypted. */
  | "http";

export interface AddressFacts {
  url: string;
  /** Before the site: `www.` */
  before: string;
  /** What somebody has registered: `example.com.tw`. */
  site: string;
  /** After the site: path and query, as people read it. */
  after: string;
  /** Worst first. */
  warnings: AddressWarning[];
}

/** Second levels that belong to a registry, not to a company. */
const REGISTRY = new Set(["com", "net", "org", "gov", "edu", "mil", "co", "ac", "go", "or", "ne", "ad", "ed", "gr", "lg", "re", "pe", "id", "idv", "game", "ebiz", "club", "gob", "gouv", "govt", "asso", "nom", "ltd", "plc", "me", "sch", "nhs", "police", "firm", "gen", "ind", "nic", "res", "in", "web", "my", "biz", "info", "art", "asn", "k12", "gx"]);
/** Places where everybody can have a page: the name in front says whose it is. */
const SHARED = new Set(["github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "web.app", "firebaseapp.com", "blogspot.com", "herokuapp.com", "azurewebsites.net", "azurestaticapps.net", "windows.net", "cloudfront.net", "amazonaws.com", "onrender.com", "fly.dev", "glitch.me", "wixsite.com", "weebly.com", "webflow.io", "myshopify.com", "wordpress.com", "square.site", "ngrok.io", "ngrok-free.app", "trycloudflare.com", "surge.sh", "repl.co", "replit.app", "r2.dev"]);
const SHORT = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "is.gd", "ow.ly", "buff.ly", "cutt.ly", "rb.gy", "t.ly", "shorturl.at", "s.id", "v.gd", "tiny.cc", "rebrand.ly", "bl.ink", "short.io", "qrco.de", "l.ead.me", "me-qr.com", "scan.page", "qr.link", "urlz.fr", "tny.im",
  "reurl.cc", "lihi.cc", "lihi1.cc", "lihi2.cc", "lihi3.cc", "pse.is", "psee.io", "ppt.cc", "myppt.cc", "risu.io", "supr.link", "lin.ee", "maac.io", "user1.in", "4fun.tw", "ibit.ly",
  "t.cn", "url.cn", "dwz.cn", "suo.im", "m.tb.cn", "0x9.me", "u.nu", "c1ick.cc",
]);
/** Names that are often faked. The sites that belong to them. */
const KNOWN: Record<string, readonly string[]> = {
  paypal: ["paypal.com", "paypal.me"], google: ["google.com", "google.com.tw", "google.com.hk", "google.co.jp", "goo.gl"], apple: ["apple.com", "icloud.com"], icloud: ["icloud.com"], amazon: ["amazon.com", "amazon.co.jp", "amazon.co.uk", "amazon.de", "amazonaws.com"],
  microsoft: ["microsoft.com", "live.com", "office.com"], facebook: ["facebook.com", "fb.com"], instagram: ["instagram.com"], whatsapp: ["whatsapp.com", "wa.me"], netflix: ["netflix.com"], telegram: ["telegram.org", "t.me"],
  shopee: ["shopee.tw", "shopee.com"], ruten: ["ruten.com.tw"], momoshop: ["momoshop.com.tw"], jkopay: ["jkopay.com"], alipay: ["alipay.com"], taobao: ["taobao.com"], wechat: ["wechat.com"], weixin: ["weixin.qq.com", "weixin.com"], tmall: ["tmall.com"], unionpay: ["unionpay.com"],
  cathaybk: ["cathaybk.com.tw"], esunbank: ["esunbank.com.tw", "esunbank.com"], ctbcbank: ["ctbcbank.com"], fubon: ["fubon.com"], etax: ["etax.nat.gov.tw"], fedex: ["fedex.com"],
};
const PROGRAM = /\.(apk|aab|xapk|exe|msi|bat|cmd|scr|jar|dmg|pkg|vbs|ps1|hta|mobileconfig)$/i;

/** One `xn--` label back into its letters (RFC 3492). */
function punycode(label: string): string {
  if (!/^xn--/i.test(label)) return label;
  const s = label.slice(4);
  const cut = s.lastIndexOf("-");
  const out = cut > 0 ? Array.from(s.slice(0, cut), (c) => c.codePointAt(0) as number) : [];
  let [n, i, bias] = [128, 0, 72];
  for (let at = cut > 0 ? cut + 1 : 0; at < s.length; ) {
    const from = i;
    for (let w = 1, k = 36; ; k += 36) {
      const c = s.charCodeAt(at++);
      const digit = c >= 48 && c <= 57 ? c - 22 : c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 97 : -1;
      if (digit < 0) return label;
      i += digit * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      w *= 36 - t;
    }
    let delta = from === 0 ? Math.floor((i - from) / 700) : (i - from) >> 1;
    delta += Math.floor(delta / (out.length + 1));
    let k = 0;
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
    bias = k + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    if (n > 0x10ffff) return label;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

/** Letters of other alphabets that pass for Latin ones. */
const TWINS: Record<string, string> = Object.fromEntries([..."аaеeоoрpсcуyхxіiјjѕsԁdԛqԝwһhӏlвbкkмmнhтtгrαaοoρpνvτtυuιiκkηnɡgɩiօoսuոnհhᴀa"].reduce<[string, string][]>((all, c, i, s) => (i % 2 === 0 ? [...all, [c, s[i + 1] as string]] : all), []));
const DIGITS: Record<string, string> = { "0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b" };
const latin = (s: string): string => [...s.toLowerCase()].map((c) => TWINS[c] ?? c).join("");
const undigit = (s: string): string => [...s].map((c) => DIGITS[c] ?? c).join("").replace(/rn/g, "m").replace(/vv/g, "w");

/** How many labels at the end belong together. */
function siteLabels(labels: readonly string[]): number {
  const n = labels.length;
  if (n <= 2) return n;
  const last2 = labels.slice(-2).join(".");
  if (SHARED.has(last2)) return 3;
  return (labels[n - 1] as string).length === 2 && REGISTRY.has(labels[n - 2] as string) ? 3 : 2;
}

const readable = (s: string): string => {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};

export function inspectAddress(url: string): AddressFacts {
  const s = url.trim();
  const m = /^(https?):\/\/(?:([^/?#]*)@)?(\[[0-9a-f:.]+\]|[^/?#:]*)(?::(\d+))?([/?#].*)?$/i.exec(s);
  if (!m || !m[3]) return { url: s, before: "", site: s.length > 80 ? `${s.slice(0, 80)}…` : s, after: "", warnings: ["blocked"] };
  const warnings: AddressWarning[] = [];
  const rest = m[5] ?? "";
  const raw = m[3].toLowerCase().replace(/\.$/, "");
  const port = m[4] ? `:${m[4]}` : "";
  const after = rest === "/" ? "" : readable(rest);
  const isIp = raw.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) || /^(0x[0-9a-f]+|\d+)$/.test(raw);
  if (isIp) {
    warnings.push("ip");
    if (m[2] !== undefined) warnings.unshift("userinfo");
    if (PROGRAM.test(rest.split(/[?#]/)[0] ?? "")) warnings.push("program");
    if (m[1]?.toLowerCase() === "http") warnings.push("http");
    return { url: s, before: "", site: raw + port, after, warnings };
  }
  const labels = raw.split(".").map(punycode);
  const n = siteLabels(labels);
  const site = labels.slice(-n).join(".");
  const front = labels.slice(0, -n);
  const name = labels[labels.length - n] ?? "";
  const twin = latin(name);
  const owned = (brand: string) => (KNOWN[brand] ?? []).some((d) => site === d || raw === d || raw.endsWith(`.${d}`));
  // `paypal.com.account-check.xyz`, `apple-id.verify.top`
  const acts = front.some((l, i) => KNOWN[l] !== undefined && !owned(l) && i < front.length) || /(^|\.)[\w-]+\.(com|net|org|gov)\./.test(`${front.join(".")}.`);
  if (acts) warnings.push("disguise");
  const plain = undigit(twin);
  // Only whole names or parts between hyphens: "pineapple" has nothing to do with "apple".
  const words = [plain, ...plain.split("-")];
  const fake = Object.keys(KNOWN).find((b) => words.includes(b) && !owned(b));
  const foreign = [...name].some((c) => TWINS[c] !== undefined) && /^[a-z0-9-]*$/.test(twin);
  if (foreign || (fake !== undefined && (undigit(name) !== name || twin !== name || words.length > 1))) warnings.push("lookalike");
  if (m[2] !== undefined) warnings.push("userinfo");
  if (PROGRAM.test(rest.split(/[?#]/)[0] ?? "")) warnings.push("program");
  if (SHORT.has(site) || SHORT.has(raw)) warnings.push("short");
  if (m[1]?.toLowerCase() === "http") warnings.push("http");
  return { url: s, before: front.length > 0 ? `${front.join(".")}.` : "", site: site + port, after, warnings };
}
