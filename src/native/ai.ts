/**
 * AI with the user's own account, or a model on their own computer. The app has no account and no
 * server in between: keys lie in the phone's secure store, calls go straight to the service.
 *
 *   const ai = useAi();
 *   const r = await ai.run("summarize", { pages, sources: [source(doc)] }, { onPartial: setPartial });
 *   if (r) show(r.summary);          // null: the user said no, or stopped it
 *
 * What goes where is said before the first send, and every time for sensitive documents. Without an
 * account `ai.account` is null; `ai.handOff(task, input)` then gives the same request to an AI app
 * that is already on the phone.
 */
import {
  aiFeatures,
  createAiClient,
  explainError,
  readAnswer,
  SensitiveDeviceOnlyError,
  type AiClient,
  type AiFeatureFlags,
  type AiImage,
  type AiInputs,
  type AiOutputs,
  type AiProblem,
  type AiSource,
  type AiTaskName,
  type AnswerTask,
  type SendPreview,
  type TaskOptions,
  type WithMeta,
} from "@freedomscan/ai";
import type { Edition, Locale } from "@freedomscan/schema";
import { File } from "expo-file-system";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeAccount, AI_PREF, connectionOf, countUse, keyName, parseAi, type AiAccount, type AiSettings } from "../lib/ai/accounts.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import { networkAllowed } from "../lib/onboarding.ts";
import type { AppSettings } from "../lib/settings.ts";
import { useApp } from "../state/app.tsx";
import { askToSend } from "../ui/ai-consent.tsx";
import { toast } from "../ui/toast.tsx";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";
import { handOff } from "./hand-off.ts";
import { netFetch } from "./net.ts";

export type { AiAccount, AiSettings } from "../lib/ai/accounts.ts";

/** `fetch` that can stream, in the shape the AI package expects. */
export const aiFetch = netFetch as unknown as typeof globalThis.fetch;

/** What went wrong, in words for the user and with what to do about it (`AiProblemCard` shows it). */
export class AiFailure extends Error {
  override name = "AiFailure";
  readonly problem: AiProblem;
  constructor(problem: AiProblem) {
    super(problem.title);
    this.problem = problem;
  }
}

// Keys ------------------------------------------------------------------------------------------

const keys = new Map<string, string | null>();

export async function readKey(accountId: string): Promise<string | null> {
  if (!keys.has(accountId)) keys.set(accountId, await SecureStore.getItemAsync(keyName(accountId)).catch(() => null));
  return keys.get(accountId) ?? null;
}
/** Stays on this phone: not in backups, not in the library that is synced. */
export async function writeKey(accountId: string, key: string): Promise<void> {
  await SecureStore.setItemAsync(keyName(accountId), key, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  keys.set(accountId, key);
}
export async function deleteKey(accountId: string): Promise<void> {
  keys.delete(accountId);
  await SecureStore.deleteItemAsync(keyName(accountId)).catch(() => undefined);
}

export const aiSettings = (s: AppSettings, now = new Date()): AiSettings => parseAi(s.prefs[AI_PREF], now);
export const withAi = (fn: (a: AiSettings) => AiSettings) => (s: AppSettings): AppSettings => ({ ...s, prefs: { ...s.prefs, [AI_PREF]: fn(aiSettings(s)) } });

// What is sent ----------------------------------------------------------------------------------

/** Says where the content comes from; without it nobody is asked before an ID card is sent. */
export const source = (doc: Pick<DocumentRecord, "id" | "title" | "type" | "sensitivity">): AiSource => ({ documentId: doc.id, title: doc.title, type: doc.type, sensitive: doc.sensitivity === "sensitive" });

const SEND_SIDE = 1600;

/** Any picture file as the services take it: a JPEG of at most 1600 px. */
export async function aiPicture(uri: string, page = 1, signal?: AbortSignal): Promise<AiImage> {
  const [r] = (await engine.call("image.convert", { uris: [uri], format: "jpg", maxSide: SEND_SIDE, quality: 0.84, name: "ai" }, { signal })) as { uri: string; width: number; height: number }[];
  if (!r) throw new Error("no picture");
  const file = new File(r.uri);
  const base64 = await file.base64();
  try {
    file.delete();
  } catch {
    // The cache is emptied by the system.
  }
  return { mime: "image/jpeg", base64, width: r.width, height: r.height, page };
}

/** Pages of a document as pictures, in order; `page` is the 1-based number. */
export async function aiPages(docId: string, pages: readonly { key: string; page: number }[], signal?: AbortSignal): Promise<AiImage[]> {
  const out: AiImage[] = [];
  for (const p of pages) {
    signal?.throwIfAborted();
    out.push(await aiPicture((await docs.ensurePageImage(docId, p.key)).uri, p.page, signal));
  }
  return out;
}

// The client ------------------------------------------------------------------------------------

/** One client per account and language: it remembers what it learned about the service. */
let client: { id: string; made: AiClient } | null = null;

function clientFor(account: AiAccount, key: string | null, o: { locale: Locale; edition: Edition; never: boolean }): AiClient {
  const id = JSON.stringify([account.id, account.baseUrl, account.models, account.learned, key, o]);
  if (client?.id !== id) client = { id, made: createAiClient({ connection: connectionOf(account, key), fetch: aiFetch, locale: o.locale, edition: o.edition, sensitivePolicy: o.never ? "device_only" : "ask" }) };
  return client.made;
}

export interface Ai {
  /** The account in use; null: none set up. */
  account: AiAccount | null;
  settings: AiSettings;
  /** What this edition allows (`solve`, `grade`). Hints for an exercise are always allowed. */
  features: AiFeatureFlags;
  /** Something is being asked right now. */
  busy: boolean;
  /**
   * Asks the user when needed, then runs the task. Null: they said no or stopped it. Rejects with an
   * `AiFailure`, whose `problem` says what to do.
   */
  run<K extends AiTaskName>(task: K, input: AiInputs[K], options?: TaskOptions<AiOutputs[K]>): Promise<WithMeta<AiOutputs[K]> | null>;
  stop(): void;
  /** What `run` would send, and where. Null without an account. */
  preview<K extends AiTaskName>(task: K, input: AiInputs[K]): Promise<SendPreview | null>;
  /** The same request for an AI app on the phone: share sheet and clipboard. False: they went back, or it is a paper that goes to no AI (that is said). */
  handOff<K extends AiTaskName>(task: K, input: AiInputs[K]): Promise<boolean>;
  /** What was copied in that app, read as the result of the same request. Null: the clipboard holds no answer to it. */
  answer<K extends AnswerTask>(task: K, input: AiInputs[K]): Promise<AiOutputs[K] | null>;
}

export function useAi(): Ai {
  const app = useApp();
  const { settings, update, locale, profile } = app;
  const edition = profile.edition;
  const raw = settings.prefs[AI_PREF];
  const mine = useMemo(() => parseAi(raw), [raw]);
  const [busy, setBusy] = useState(0);
  const running = useRef(new Set<AbortController>());
  const alive = useRef(true);
  const now = useRef({ mine, locale, online: true });
  now.current = { mine, locale, online: networkAllowed(settings.onboarding) };

  const stop = useCallback(() => {
    for (const c of running.current) c.abort();
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop();
    };
  }, []);

  return useMemo<Ai>(() => {
    const open = async () => {
      const account = activeAccount(now.current.mine);
      if (!account) return null;
      return { account, client: clientFor(account, await readKey(account.id), { locale: now.current.locale, edition, never: now.current.mine.sensitive === "never" }) };
    };
    return {
      account: activeAccount(mine),
      settings: mine,
      features: aiFeatures(edition),
      busy: busy > 0,
      stop,
      async preview(task, input) {
        const c = await open();
        return c ? c.client.preview(task, input) : null;
      },
      async run(task, input, options = {}) {
        const stopper = new AbortController();
        const outer = options.signal;
        const follow = () => stopper.abort();
        if (outer?.aborted) return null;
        outer?.addEventListener("abort", follow);
        running.current.add(stopper);
        setBusy((n) => n + 1);
        try {
          if (!now.current.online) throw new AiFailure({ kind: "offline", title: app.t("m.basic.title"), message: app.t("m.basic.d"), action: "none" });
          const c = await open();
          if (!c) throw new AiFailure({ kind: "bad_key", title: app.t("aix.none"), message: app.t("aix.none.d"), action: "check_key" });
          const what = c.client.preview(task, input, { ...(options.quality ? { quality: options.quality } : {}), ...(options.locale ? { locale: options.locale } : {}) });
          if (what.blocked) throw new AiFailure(what.blocked);
          let consent = options.consentSensitive ?? false;
          // The package does not ask when the model is in the user's own network; a private paper leaves the phone all the same.
          const ask = what.sensitive;
          if (!what.offline && !consent && (ask || !c.account.told)) {
            const yes = await askToSend({ kind: "send", preview: { ...what, needsConsent: ask }, pictures: picturesOf(input), first: !c.account.told });
            if (!yes || stopper.signal.aborted) return null;
            consent = ask;
            if (!c.account.told) update(withAi((a) => ({ ...a, accounts: a.accounts.map((x) => (x.id === c.account.id ? { ...x, told: true } : x)) })));
          }
          const result = await c.client.run(task, input, {
            ...options,
            signal: stopper.signal,
            consentSensitive: consent,
            // An answer that arrives after the screen is gone, or after a stop, is not shown.
            onPartial: options.onPartial && ((p) => alive.current && !stopper.signal.aborted && options.onPartial?.(p)),
            onProgress: options.onProgress && ((d, n) => alive.current && !stopper.signal.aborted && options.onProgress?.(d, n)),
          });
          if (result.meta.usage.calls > 0) update(withAi((a) => countUse(a, result.meta.usage)));
          return stopper.signal.aborted ? null : result;
        } catch (e) {
          if (stopper.signal.aborted) return null;
          if (e instanceof AiFailure) throw e;
          const problem = explainError(e, now.current.locale);
          if (problem.kind === "cancelled") return null;
          throw new AiFailure(problem);
        } finally {
          outer?.removeEventListener("abort", follow);
          running.current.delete(stopper);
          if (alive.current) setBusy((n) => n - 1);
        }
      },
      handOff: (task, input) =>
        handOff(task, input, { locale: now.current.locale, edition, never: now.current.mine.sensitive === "never" }).catch((e: unknown) => {
          if (!(e instanceof SensitiveDeviceOnlyError)) throw e;
          // Said here for every screen: whoever hands something over isn't waiting for an answer.
          toast(explainError(e, now.current.locale).message, { tone: "warning", action: { label: app.t("aix.fix.settings"), onPress: () => router.push("/me/ai" as never) } });
          return false;
        }),
      answer: async (task, input) => readAnswer(task, input, await Clipboard.getStringAsync()),
    };
  }, [mine, edition, busy > 0, stop, app.t]);
}

const picturesOf = (input: object): AiImage[] => ("images" in input && Array.isArray(input.images) ? (input.images as AiImage[]) : []);
