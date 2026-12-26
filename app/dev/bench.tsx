/**
 * Hidden engine console, for measuring and testing on a device:
 *
 *   freedomscan://dev/bench                      times the scan chain on the current session's photos
 *   freedomscan://dev/bench?files=<uri,uri>      … on these pictures
 *   freedomscan://dev/bench?call=<json>          runs one engine task: {"m","p","lane"}
 *
 * Results are shown and logged as `FSBENCH {json}` lines (logcat, ReactNativeJS).
 * Not part of the shipped app: it only opens in development builds, or in a release build made
 * with `EXPO_PUBLIC_DEV_TOOLS=1` (inlined at build time). Anywhere else the link goes home.
 */
import type { CaptureMode } from "@freedomscan/schema";
import type { FilterMode } from "@freedomscan/imaging";
import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { DEFAULT_SESSION_OPTIONS, sessionStore } from "../../src/lib/session.ts";
import { byCapture, capturePhoto, forgetAllPages, renderFull, renderPreview } from "../../src/native/capture.ts";
import { engine, type EngineMethod } from "../../src/native/engine/index.ts";
import type { Lane } from "../../src/native/engine/protocol.ts";
import { Button, Txt } from "../../src/ui/kit.tsx";
import { pageInset, useTheme } from "../../src/ui/theme.ts";

/** Dev builds, or release builds made with EXPO_PUBLIC_DEV_TOOLS=1. */
const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";

export default function Bench() {
  if (!DEV_TOOLS) return <Redirect href="/" />;
  return <BenchScreen />;
}

const LOOKS: FilterMode[] = ["auto", "color", "enhance", "bw", "grayscale"];

function BenchScreen() {
  const { c } = useTheme();
  const { files, call, mode: modeParam } = useLocalSearchParams<{ files?: string; call?: string; mode?: string }>();
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const log = (row: Record<string, unknown>) => {
    const s = JSON.stringify(row);
    console.log(`FSBENCH ${s}`);
    setLines((l) => [...l, s]);
  };

  const chain = async (uri: string, mode: CaptureMode) => {
    const options = sessionStore.get()?.options ?? DEFAULT_SESSION_OPTIONS;
    const name = uri.split("/").pop();
    let steps: Record<string, number> = {};
    let t0 = Date.now();
    const pages = await capturePhoto({ uri }, mode, options, (s) => (steps = s));
    log({ name, mode, stage: "capture+preview", ms: Date.now() - t0, steps, status: pages[0]?.status, error: pages[0]?.error });
    const looks: Record<string, number> = {};
    for (const f of LOOKS) {
      t0 = Date.now();
      await renderPreview(mode, options, [{ ...pages[0]!, filter: f }]);
      looks[f] = Date.now() - t0;
    }
    log({ name, stage: "filters", ms: looks });
    t0 = Date.now();
    const full = await renderFull(mode, options, pages, { onSteps: (s) => (steps = s) });
    log({ name, stage: "full", ms: Date.now() - t0, steps, size: `${full[0]?.full?.width}×${full[0]?.full?.height}` });
  };

  const run = async () => {
    setBusy(true);
    setLines([]);
    try {
      if (call) {
        const { m, p, lane } = JSON.parse(call) as { m: EngineMethod; p: never; lane?: Lane };
        const t0 = Date.now();
        const v = await engine.call(m, p, { lane });
        log({ call: m, ms: Date.now() - t0, value: v });
        return;
      }
      const mode = (modeParam ?? sessionStore.get()?.mode ?? "document") as CaptureMode;
      const uris = files ? files.split(",") : byCapture(sessionStore.get()?.pages ?? []).map((g) => g[0]!.fullUri!);
      for (const uri of uris) await chain(uri, mode);
      forgetAllPages();
    } catch (e) {
      log({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      log({ done: true });
      setBusy(false);
    }
  };

  useEffect(() => {
    if (started.current || (!files && !call)) return;
    started.current = true;
    void run();
  });

  return (
    <ScrollView contentContainerStyle={{ padding: pageInset, gap: 12, paddingBottom: 48 }} style={{ backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: "Engine" }} />
      <Button title="Run" loading={busy} onPress={() => void run()} />
      {lines.map((l, i) => (
        <Txt key={i} v="footnote" color={c.textSecondary}>
          {l}
        </Txt>
      ))}
    </ScrollView>
  );
}
