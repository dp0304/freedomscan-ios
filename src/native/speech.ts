/**
 * Reading aloud with the phone's own voices, sentence by sentence, so that a screen can show where
 * it is. Android can't pause: going on starts the sentence again. No text leaves the phone for it (`voiceIn`).
 */
import { requireOptionalNativeModule } from "expo";
import { startActivityAsync } from "expo-intent-launcher";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import type { Sentence } from "../lib/read/sentences.ts";
import { voiceIn } from "../lib/read/voices.ts";

type Speech = typeof import("expo-speech");
/** Missing in a build from before the module was added: the buttons are not shown then. */
export const canSpeak = requireOptionalNativeModule("ExpoSpeech") !== null;
const speech = (): Speech => require("expo-speech") as Speech;

type Voice = Awaited<ReturnType<Speech["getAvailableVoicesAsync"]>>[number];
let voices: Promise<Voice[]> | null = null;
const allVoices = (): Promise<Voice[]> =>
  (voices ??= speech()
    .getAvailableVoicesAsync()
    .catch(() => []));

const voiceFor = async (language: string): Promise<Voice | undefined> => voiceIn(await allVoices(), language);

export type Speaking = "off" | "on" | "paused";

export interface Speaker {
  state: Speaking;
  /** Index of the sentence that is read or was read last. */
  at: number;
  start: (at?: number) => void;
  pause: () => void;
  stop: () => void;
}

/** One screen reads at a time; leaving it stops the voice. `onMissing`: there is no voice for this language. `onEnd`: the last sentence is over. */
export function useSpeaker(list: readonly Sentence[], text: string, rate: number, on: { onMissing: (language: string) => void; onEnd?: () => void }): Speaker {
  const [state, setState] = useState<Speaking>("off");
  const [at, setAt] = useState(0);
  const now = useRef({ list, text, rate, ...on });
  now.current = { list, text, rate, ...on };
  /** What belongs to an older start keeps quiet. */
  const run = useRef(0);

  const say = async (n: number, mine: number, missed: ReadonlySet<string> = new Set()): Promise<void> => {
    const { list: all, text: from } = now.current;
    const s = all[n];
    if (mine !== run.current) return;
    if (!s) {
      setState("off");
      // Not one sentence had a voice.
      if (missed.size > 0 && all.every((x) => missed.has(x.language))) now.current.onMissing([...missed][0]!);
      else now.current.onEnd?.();
      return;
    }
    const voice = await voiceFor(s.language);
    if (mine !== run.current) return;
    if (!voice && (await allVoices()).length > 0) return say(n + 1, mine, new Set([...missed, s.language]));
    setAt(n);
    const next = (): void => void say(n + 1, mine, missed);
    speech().speak(from.slice(s.start, s.end).replace(/\s+/g, " "), {
      language: s.language.split("-")[0]!,
      ...(voice ? { voice: voice.identifier } : {}),
      rate: now.current.rate,
      onDone: next,
      onError: next,
    });
  };
  const start = (n = 0) => {
    const mine = ++run.current;
    void speech()
      .stop()
      .then(() => {
        setState("on");
        void say(Math.min(Math.max(0, n), Math.max(0, now.current.list.length - 1)), mine);
      });
  };
  const halt = (to: Speaking) => {
    run.current++;
    setState(to);
    if (canSpeak) void speech().stop();
  };
  useEffect(
    () => () => {
      run.current++;
      if (canSpeak) void speech().stop();
    },
    [],
  );
  // Another speed counts at once, not only for the next sentence.
  const last = useRef(rate);
  useEffect(() => {
    if (last.current === rate) return;
    last.current = rate;
    if (state === "on") start(at);
  }, [rate]);
  return useMemo(() => ({ state, at, start, pause: () => halt("paused"), stop: () => halt("off") }), [state, at]);
}

/** One word or sentence, without following it (phrases of a translation). */
export async function speakOnce(text: string, language: string): Promise<boolean> {
  const voice = await voiceFor(language);
  if (!voice && (await allVoices()).length > 0) return false;
  await speech().stop();
  speech().speak(text, { language: language.split("-")[0]!, ...(voice ? { voice: voice.identifier } : {}) });
  return true;
}

/** Stops whatever is being said. */
export async function hush(): Promise<void> {
  if (canSpeak) await speech().stop();
}

/** Where the phone's voices are downloaded. */
export async function openVoiceSettings(): Promise<void> {
  voices = null;
  if (Platform.OS !== "android") return;
  await startActivityAsync("com.android.settings.TTS_SETTINGS").catch(() => startActivityAsync("android.settings.ACCESSIBILITY_SETTINGS"));
}
