/**
 * The scanning camera on its own, for trying and measuring it on a device:
 *
 *   freedomscan://dev/camera                                 the camera with its switches
 *   …?detect=page|card|none&auto=1&flash=torch&codes=1&quality=max&aspect=16:9&guide=0.7071
 *   …?files=<uri,uri>&repeat=50                              the live finder on pictures instead
 *
 * Events, photos and (every two seconds) the numbers of `cameraStats()` are logged as
 * `FSBENCH {json}` lines (logcat, ReactNativeJS). Not part of the shipped app, see `bench.tsx`.
 */
import type { Quad } from "@freedomscan/imaging";
import { useCameraPermissions } from "expo-camera";
import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Polygon } from "react-native-svg";
import { analyzeFrame, cameraStats, type FrameAnalysis, liveScan, type QuadEvent, ScanCamera, type ScanCameraRef, type ScanDetect, type ScanFlash, type ScannedBarcode, type ScanPhoto } from "../../src/native/scan-camera.tsx";
import { Press } from "../../src/ui/press.tsx";

/** Dev builds, or release builds made with EXPO_PUBLIC_DEV_TOOLS=1. */
const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";

export default function CameraPage() {
  const { files } = useLocalSearchParams<{ files?: string }>();
  if (!DEV_TOOLS) return <Redirect href="/" />;
  return files ? <FilesScreen files={files.split(",").filter(Boolean)} /> : <CameraScreen />;
}

const log = (row: Record<string, unknown>) => console.log(`FSBENCH ${JSON.stringify(row)}`);
const round = (v: number, digits = 2) => Number(v.toFixed(digits));
const numbers = (q: Quad | null) => q?.map((p) => [round(p.x, 4), round(p.y, 4)]) ?? null;

function CameraScreen() {
  const p = useLocalSearchParams<{ detect?: string; auto?: string; flash?: string; codes?: string; quality?: string; aspect?: string; guide?: string }>();
  const insets = useSafeAreaInsets();
  const [permission, ask] = useCameraPermissions();
  const cam = useRef<ScanCameraRef>(null);
  const [active, setActive] = useState(true);
  const [detect, setDetect] = useState<ScanDetect>((p.detect as ScanDetect | undefined) ?? "page");
  const [auto, setAuto] = useState(p.auto === "1");
  const [flash, setFlash] = useState<ScanFlash>((p.flash as ScanFlash | undefined) ?? "off");
  const [codes, setCodes] = useState(p.codes === "1");
  const [best, setBest] = useState(p.quality === "max");
  const [front, setFront] = useState(false);
  const [quad, setQuad] = useState<QuadEvent | null>(null);
  const [zoom, setZoom] = useState(0);
  const [ratio, setRatio] = useState(1);
  const [seen, setSeen] = useState<ScannedBarcode[]>([]);
  const [photo, setPhoto] = useState<ScanPhoto | null>(null);
  const [state, setState] = useState("starting");
  const [stats, setStats] = useState<Record<string, number>>({});

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void ask();
  }, [permission, ask]);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      const now = cameraStats();
      if (!now) return;
      const tidy = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, round(v)]));
      setStats(tidy);
      log({ stats: tidy });
    }, 2000);
    return () => clearInterval(timer);
  }, [active]);

  const shoot = async (by: string) => {
    const start = Date.now();
    try {
      const shot = await cam.current!.takePicture({ quality: 0.92, shutterSound: true });
      setPhoto(shot);
      log({ photo: by, ms: Date.now() - start, uri: shot.uri, width: shot.width, height: shot.height, quad: numbers(shot.quad), confidence: round(shot.confidence) });
    } catch (e) {
      log({ photo: by, error: String(e) });
    }
  };

  const switches: [string, boolean, () => void][] = [
    [active ? "running" : "stopped", active, () => setActive(!active)],
    [`find: ${detect}`, detect !== "none", () => setDetect(detect === "page" ? "card" : detect === "card" ? "none" : "page")],
    ["auto", auto, () => setAuto(!auto)],
    [`flash: ${flash}`, flash !== "off", () => setFlash(flash === "off" ? "auto" : flash === "auto" ? "on" : flash === "on" ? "torch" : "off")],
    ["codes", codes, () => setCodes(!codes)],
    [best ? "max" : "balanced", best, () => setBest(!best)],
    [front ? "front" : "back", front, () => setFront(!front)],
    [`zoom: ${round(zoom)}`, zoom > 0, () => setZoom(zoom >= 0.99 ? 0 : zoom + 1 / 3)],
  ];

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style="light" />
      <ScanCamera
        ref={cam}
        style={styles.fill}
        active={active}
        facing={front ? "front" : "back"}
        flash={flash}
        quality={best ? "max" : "balanced"}
        aspect={p.aspect === "16:9" ? "16:9" : "4:3"}
        detect={detect}
        autoCapture={auto}
        guide={p.guide ? Number(p.guide) : null}
        zoom={zoom}
        barcodes={codes}
        onCameraReady={(e) => {
          setState("ready");
          log({ ready: e });
        }}
        onMountError={(e) => {
          setState(`${e.code}: ${e.message}`);
          log({ error: e });
        }}
        onQuad={(e) => {
          setQuad(e);
          log({ quad: numbers(e.view), hint: e.hint, confidence: round(e.confidence), stability: round(e.stability), progress: round(e.progress) });
        }}
        onAutoCapture={(e) => {
          log({ auto: numbers(e.view) });
          void shoot("auto");
        }}
        onBarcodes={(c) => {
          setSeen(c);
          log({ codes: c.map((x) => ({ type: x.type, text: x.text, view: numbers(x.view) })) });
        }}
        onZoom={(e) => {
          setZoom(e.zoom);
          setRatio(e.ratio);
          log({ zoom: round(e.zoom), ratio: round(e.ratio) });
        }}
        onPreviewLayout={(e) => log({ layout: e })}
      />
      <View pointerEvents="none" style={[styles.top, { top: insets.top + 8 }]}>
        <Text style={styles.hint}>
          {liveScan ? (quad?.hint ?? state) : "fallback camera"}
          {quad && quad.progress > 0 ? ` ${Math.round(quad.progress * 100)} %` : ""}
        </Text>
        {stats.analysisFps ? (
          <Text style={styles.small}>
            {`${stats.analysisFps} fps · finder ${stats.finderMsP50} / ${stats.finderMsP95} ms · seen ${Math.round(100 * (stats.detectionRate ?? 0))} % · result ${stats.exposureToOutlineMs ?? "?"} ms · pinched to ${round(ratio)}×`}
          </Text>
        ) : null}
        {seen.map((c) => (
          <Text key={c.type + c.text} style={styles.small}>{`${c.type}: ${c.text}`}</Text>
        ))}
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 12 }]}>
        {photo ? <Shot photo={photo} onPress={() => setPhoto(null)} /> : null}
        <View style={styles.row}>
          {switches.map(([label, on, press]) => (
            <Press key={label} onPress={press} style={[styles.chip, on && styles.on]} accessibilityLabel={label}>
              <Text style={styles.label}>{label}</Text>
            </Press>
          ))}
        </View>
        <Press onPress={() => void shoot("button")} style={styles.shutter} accessibilityLabel="Take a picture">
          <View />
        </Press>
      </View>
    </View>
  );
}

/** The photo with the live outline carried over to it. */
function Shot({ photo, onPress }: { photo: ScanPhoto; onPress: () => void }) {
  const height = 190;
  const width = (height * photo.width) / photo.height;
  return (
    <Press onPress={onPress} style={[styles.shot, { width, height }]} accessibilityLabel="Hide the photo">
      <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} resizeMethod="resize" />
      <Outline quad={photo.quad} width={photo.width} height={photo.height} />
    </Press>
  );
}

function Outline({ quad, width, height }: { quad: Quad | null; width: number; height: number }) {
  if (!quad) return null;
  return (
    <Svg style={StyleSheet.absoluteFill} viewBox={`0 0 ${width} ${height}`}>
      <Polygon points={quad.map((q) => `${q.x},${q.y}`).join(" ")} fill="rgba(100,132,255,0.18)" stroke="#6484FF" strokeWidth={width / 120} />
    </Svg>
  );
}

/** The live finder on picture files, the size of a camera frame, `repeat` times each for timing. */
function FilesScreen({ files }: { files: string[] }) {
  const p = useLocalSearchParams<{ repeat?: string; detect?: string; guide?: string }>();
  const insets = useSafeAreaInsets();
  const { width: screen } = useWindowDimensions();
  const [results, setResults] = useState<{ uri: string; r: FrameAnalysis | null; error?: string }[]>([]);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      for (const uri of files) {
        try {
          const r = await analyzeFrame(uri, { detect: (p.detect as ScanDetect | undefined) ?? "page", guide: p.guide ? Number(p.guide) : null, repeat: Number(p.repeat ?? 1) });
          setResults((l) => [...l, { uri, r }]);
          log({ file: uri.split("/").pop(), ms: r && round(r.ms), confidence: r && round(r.confidence), quad: numbers(r?.image ?? null), luma: r && round(r.luma, 0), sharpness: r && round(r.sharpness, 1) });
        } catch (e) {
          setResults((l) => [...l, { uri, r: null, error: String(e) }]);
          log({ file: uri, error: String(e) });
        }
      }
      log({ done: "files", n: files.length });
    })();
  }, []);

  const tile = (screen - 36) / 2;
  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.tiles, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style="light" />
      {results.map(({ uri, r, error }) => (
        <View key={uri} style={{ width: tile }}>
          <View style={{ width: tile, height: r ? (tile * r.height) / r.width : tile }}>
            <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMethod="resize" />
            {r ? <Outline quad={r.image?.map((q) => ({ x: q.x * r.width, y: q.y * r.height })) as Quad | null} width={r.width} height={r.height} /> : null}
          </View>
          <Text style={styles.small}>{error ?? (r ? `${uri.split("/").pop()} · ${r.image ? round(r.confidence) : "nothing"} · ${round(r.ms)} ms` : "no module")}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: "#000" },
  top: { position: "absolute", left: 12, right: 12, alignItems: "center", gap: 6 },
  hint: { color: "#fff", fontSize: 17, fontWeight: "600", backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16, overflow: "hidden" },
  small: { color: "#fff", fontSize: 11, backgroundColor: "rgba(0,0,0,0.5)", paddingHorizontal: 8, paddingVertical: 3 },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", gap: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, paddingHorizontal: 12 },
  chip: { backgroundColor: "rgba(0,0,0,0.55)", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  on: { backgroundColor: "#2E5BFF" },
  label: { color: "#fff", fontSize: 13 },
  shutter: { width: 68, height: 68, borderRadius: 34, backgroundColor: "#fff", borderWidth: 4, borderColor: "rgba(0,0,0,0.35)" },
  shot: { alignSelf: "flex-start", marginLeft: 12, borderWidth: 1, borderColor: "#fff", backgroundColor: "#222" },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingHorizontal: 12 },
});
