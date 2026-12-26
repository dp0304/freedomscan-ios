/**
 * Hidden console for on-device inference (`src/native/inference.ts`):
 *
 *   freedomscan://dev/inference?files=<uri,uri>         reads the text of pictures: times, lines
 *       &repeat=3   again (the first run loads the networks)
 *       &threads=2  lines side by side
 *       &save=1     quads, tokens and map as files, for `modules/fs-inference/scripts/compare.ts`
 *   freedomscan://dev/inference?run=<json>              one `runModel` call; "source" loads the network first
 *   freedomscan://dev/inference?check=<uri>             errors, cancelling, progress, on this picture
 *
 * Results are shown and logged as `FSINFER {json}` lines (logcat, ReactNativeJS). Opens in
 * development builds and in release builds made with `EXPO_PUBLIC_DEV_TOOLS=1`; anywhere else the
 * link goes home.
 */
import { decodeCtc, lineCrop, lineWidth, regionsFromMap } from "@freedomscan/ocr";
import { Directory, File, Paths } from "expo-file-system";
import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
// Not part of the package's API; the engine page has its own copy inside `createOcrEngine`.
import { DICTIONARY } from "../../freedomscan/packages/ocr/src/dictionary.ts";
import { detectText, InferenceError, inferenceStatus, isAvailable, loadModel, recognizeText, releaseAll, runModel, type LoadOptions, type RunOptions } from "../../src/native/inference.ts";
import { Button, Txt } from "../../src/ui/kit.tsx";
import { pageInset, useTheme } from "../../src/ui/theme.ts";

const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";

export default function Inference() {
  if (!DEV_TOOLS) return <Redirect href="/" />;
  return <InferenceScreen />;
}

type Log = (row: Record<string, unknown>) => void;
const round = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v as number)]));
const charset = ["", ...Array.from(DICTIONARY), " "];

/** One page as the app will read it: find lines, read them. */
async function readPage(uri: string, log: Log, options: { threads?: number; save: boolean }): Promise<void> {
  const t0 = performance.now();
  const map = await detectText({ image: uri });
  const t1 = performance.now();
  const quads = regionsFromMap(map).map((r) => lineCrop(r.quad).sample);
  const t2 = performance.now();
  let steps = 0;
  const { lines, ms } = await recognizeText({ image: uri, quads, threads: options.threads, onProgress: () => steps++ });
  const t3 = performance.now();
  const text = lines.map((l, i) => decodeCtc(l, charset, lineWidth(quads[i]!)).text);
  const name = uri.split("/").pop()!;
  log({ name, total: Math.round(t3 - t0), detect: Math.round(t1 - t0), boxes: Math.round(t2 - t1), recognize: Math.round(t3 - t2), detectMs: round(map.ms), recognizeMs: round(ms), map: `${map.width}×${map.height}`, lines: lines.length, characters: text.join("").length, progressEvents: steps, text: text.slice(0, 3) });
  if (!options.save) return;
  const dir = new Directory(Paths.cache, "inference");
  dir.create({ intermediates: true, idempotent: true });
  const files = { map: new File(dir, `${name}.map.u8`), result: new File(dir, `${name}.json`) };
  for (const f of Object.values(files)) f.create({ overwrite: true });
  files.map.write(map.data);
  files.result.write(JSON.stringify({ uri, map: { ...map, data: undefined }, quads, lines }));
  log({ saved: files.result.uri });
}

/** Things that must fail, and how. */
async function check(uri: string, log: Log): Promise<void> {
  const fails = async (name: string, work: () => Promise<unknown>) => {
    const t = performance.now();
    try {
      await work();
      log({ check: name, ok: false, got: "no error" });
    } catch (e) {
      log({ check: name, ok: e instanceof InferenceError, code: e instanceof InferenceError ? e.code : String(e), message: (e as Error).message.slice(0, 120), ms: Math.round(performance.now() - t) });
    }
  };
  await fails("missing picture", () => detectText({ image: "file:///nowhere/a.jpg" }));
  await fails("remote picture", () => detectText({ image: "https://example.org/a.jpg" }));
  await fails("unknown model", () => detectText({ image: uri, model: "nothing" }));
  await fails("wrong type of argument", () => detectText({ image: uri, side: "large" as unknown as number }));
  await fails("damaged model", () => loadModel("broken", uri));
  await fails("bytes do not fill the shape", () => runModel({ id: "ppocrv6-det", inputs: { x: { data: new Float32Array(10), dims: [1, 3, 32, 32] } }, outputs: { any: { as: "raw" } } }));
  await fails("already cancelled", () => detectText({ image: uri, signal: AbortSignal.abort() }));

  const map = await detectText({ image: uri });
  const quads = regionsFromMap(map).map((r) => lineCrop(r.quad).sample);
  const whole = await recognizeText({ image: uri, quads });
  await fails("cancelled in the middle", () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    return recognizeText({ image: uri, quads, signal: stop.signal });
  });
  // The next call has to wait for the cancelled one: this shows how long that took to stop.
  const next = await recognizeText({ image: uri, quads: quads.slice(0, 1) });
  log({ check: "stopped", ok: next.ms.wait < whole.ms.run / 2, waited: Math.round(next.ms.wait), wholePage: Math.round(whole.ms.run) });

  const progress: number[] = [];
  const again = await recognizeText({ image: uri, quads, onProgress: (p) => progress.push(p) });
  log({ check: "progress", ok: progress.at(-1) === 1 && progress.every((p, i) => i === 0 || p > progress[i - 1]!), events: progress.length });
  log({ check: "same result twice", ok: JSON.stringify(again.lines) === JSON.stringify(whole.lines) });
  log({ check: "status", ok: true, ...(await inferenceStatus()) });
  await releaseAll();
  const free = await inferenceStatus();
  log({ check: "released", ok: free.models.length === 0, ...free });
}

function InferenceScreen() {
  const { c } = useTheme();
  const params = useLocalSearchParams<{ files?: string; run?: string; check?: string; repeat?: string; threads?: string; save?: string }>();
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const log: Log = (row) => {
    const s = JSON.stringify(row);
    console.log(`FSINFER ${s}`);
    setLines((l) => [...l, s]);
  };

  const start = async () => {
    setBusy(true);
    setLines([]);
    try {
      log({ available: isAvailable, ...(isAvailable ? await inferenceStatus() : {}) });
      if (params.check) await check(params.check, log);
      if (params.run) {
        const { source, load, ...options } = JSON.parse(params.run) as RunOptions & { source?: string; load?: LoadOptions };
        if (source) log({ loaded: await loadModel(options.id, source, load) });
        const r = await runModel({ ...options, onProgress: (p) => log({ progress: p }) });
        log({ ms: round(r.ms), views: r.views, outputs: Object.fromEntries(Object.entries(r.outputs).map(([k, v]) => [k, "data" in v ? { ...v, data: Array.from(v.data.slice(0, 8) as ArrayLike<number | bigint>, String), length: v.data.length } : v])) });
      }
      for (let i = 0; i < Number(params.repeat ?? 1); i++) {
        for (const uri of params.files?.split(",") ?? []) await readPage(uri, log, { threads: params.threads ? Number(params.threads) : undefined, save: params.save === "1" && i === 0 });
      }
    } catch (e) {
      log({ error: e instanceof Error ? e.message : String(e), code: (e as { code?: string }).code });
    } finally {
      log({ done: true });
      setBusy(false);
    }
  };

  useEffect(() => {
    if (started.current || !(params.files || params.run || params.check)) return;
    started.current = true;
    void start();
  });

  return (
    <ScrollView contentContainerStyle={{ padding: pageInset, gap: 12, paddingBottom: 48 }} style={{ backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: "Inference" }} />
      <Button title="Run" loading={busy} onPress={() => void start()} />
      {lines.map((l, i) => (
        <Txt key={i} v="footnote" color={c.textSecondary}>
          {l}
        </Txt>
      ))}
    </ScrollView>
  );
}
