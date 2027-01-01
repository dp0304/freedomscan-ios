/**
 * Signing in with Google, on the phone: the browser, the key store and the door to the network for `src/lib/google/`.
 * No library of Google is part of the app. The iPhone shows its own sign-in window (ASWebAuthenticationSession), Android
 * a tab of the browser; what Google answers comes back as an address of the app (`app/+native-intent.ts`).
 */
import { requireOptionalNativeModule } from "expo";
import { CryptoDigestAlgorithm, digest, getRandomBytes } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { AppState } from "react-native";
import { whoIsIt, type GoogleAccount } from "../lib/google/drive.ts";
import { clientIdFor, exchangeCode, GoogleError, newAttempt, readRedirect, redirectFor, revoke, signInAddress, type Attempt, type Chance } from "../lib/google/oauth.ts";
import { GoogleSession, type GoogleKeys } from "../lib/google/session.ts";
import { BasicModeError, mayConnect } from "../lib/network.ts";
import { plainFetch } from "./net.ts";
import { platform } from "./platform.ts";

/** What people can look after themselves: which apps may see something of their Google account. */
export const GOOGLE_ACCESS_URL = "https://myaccount.google.com/connections";

/** Android: what this app is called as it is installed; the development app ends in ".dev" (`modules/fs-entry`). */
const packageName = requireOptionalNativeModule<{ packageName?: string }>("FsEntry")?.packageName ?? "";

/** Named one by one: Expo writes them into the script at build time, and finds them only like this. */
const clientId = clientIdFor(
  {
    android: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_ANDROID,
    androidDev: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_ANDROID_DEV,
    ios: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_IOS,
  },
  platform,
  packageName,
);
/** False in a build without a client ID: then the screens say so. */
export const googleReady = clientId !== null;

const PENDING = "freedomscan.google.pending";
const chance: Chance = {
  random: getRandomBytes,
  sha256: async (text) => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text))),
};

// ---- What came back -------------------------------------------------------------------------------------------------

let answer: string | null = null;
const waiting = new Set<() => void>();
let open: (() => void) | null = null;
let opened = false;
/** An address of Google's came in. The screen that asked takes it; when it is not there, it is opened. */
export function googleAnswered(address: string): void {
  answer = address;
  opened = false;
  for (const fn of [...waiting]) fn();
  openForAnswer();
}
/** Once for each answer. */
function openForAnswer(): void {
  if (answer === null || opened || !open) return;
  opened = true;
  open();
}
/**
 * How to open the screen for an answer nobody took: Android may have ended the app behind the browser, and then the answer
 * can be there before the library is.
 */
export function whenGoogleWaits(fn: () => void): () => void {
  open = fn;
  openForAnswer();
  return () => {
    if (open === fn) open = null;
  };
}
export function takeGoogleAnswer(): string | null {
  const a = answer;
  answer = null;
  return a;
}
export const onGoogleAnswer = (fn: () => void): (() => void) => {
  waiting.add(fn);
  return () => void waiting.delete(fn);
};

// ---- Signing in -----------------------------------------------------------------------------------------------------

/** Resolves when this app is in front again and was not before. */
function returned(): { back: Promise<void>; stop: () => void } {
  let stop = (): void => undefined;
  const back = new Promise<void>((done) => {
    let away = false;
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") away = true;
      else if (away) done();
    });
    stop = () => sub.remove();
  });
  return { back, stop: () => stop() };
}

/**
 * Opens Google's page. The answer comes by way of `onGoogleAnswer`, also much later: a browser that is no tab of this app
 * stays open when somebody looks in here in between. Resolves when the page was left.
 */
export async function openGoogle(hint?: string): Promise<void> {
  if (!clientId) throw new GoogleError("notConfigured");
  if (!mayConnect()) throw new BasicModeError();
  const attempt = newAttempt(chance, clientId, redirectFor(platform, packageName, clientId), Date.now());
  const address = await signInAddress(chance, attempt, hint);
  takeGoogleAnswer();
  await SecureStore.setItemAsync(PENDING, JSON.stringify(attempt));
  if (platform === "ios") {
    const r = await WebBrowser.openAuthSessionAsync(address, attempt.redirectUri);
    if (r.type === "success") googleAnswered(r.url);
    return;
  }
  const { back, stop } = returned();
  try {
    // In this app's own task: Google's answer closes the tab then.
    await WebBrowser.openBrowserAsync(address, { createTask: false, showTitle: true });
    await back;
    // The app comes to the front a moment before the address it was opened with.
    await new Promise((r) => setTimeout(r, 800));
  } catch (e) {
    throw new GoogleError("noBrowser", e instanceof Error ? ((e as { code?: string }).code ?? "") : "");
  } finally {
    stop();
  }
}

export interface GoogleLogin extends GoogleAccount {
  keys: GoogleKeys;
  session: GoogleSession;
}

/** The address that came back, made into a session. */
export async function finishGoogle(address: string): Promise<GoogleLogin> {
  const raw = await SecureStore.getItemAsync(PENDING).catch(() => null);
  const attempt = raw ? (JSON.parse(raw) as Attempt) : null;
  const code = (() => {
    try {
      return readRedirect(address, attempt, Date.now());
    } catch (e) {
      // An address nobody asked for ends nothing: the real one may still come.
      if (!(e instanceof GoogleError && e.trouble === "stale")) void SecureStore.deleteItemAsync(PENDING).catch(() => undefined);
      throw e;
    }
  })();
  const tokens = await exchangeCode(plainFetch, attempt as Attempt, code, Date.now);
  // A code counts once. (Without a network it is still good, and the address can be tried again.)
  await SecureStore.deleteItemAsync(PENDING).catch(() => undefined);
  const keys = { clientId: (attempt as Attempt).clientId, refreshToken: tokens.refreshToken };
  const session = new GoogleSession(plainFetch, keys, { tokens });
  return { ...(await whoIsIt(session.fetch)), keys, session };
}

/** Withdraws the access; false when Google did not confirm it. Nobody waits for long. */
export const withdrawGoogle = (keys: Partial<GoogleKeys>): Promise<boolean> =>
  keys.refreshToken
    ? Promise.race([revoke(plainFetch, keys.refreshToken).catch(() => false), new Promise<boolean>((done) => setTimeout(() => done(false), 8000))])
    : Promise.resolve(false);
