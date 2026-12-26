/**
 * `<PageStage>`: the page editor's canvas (@freedomscan/studio/stage) in a visible WebView.
 *
 *   const [state, setState] = useState<StageState>({ image, layers: [], selected: null, tool: { tool: "select" }, … });
 *   <PageStage ref={stage} state={state} style={{ flex: 1 }} onEvent={(e) => {
 *     if (e.type === "layers") setState((s) => ({ ...s, layers: e.layers }));     // one event = one undo step
 *     else if (e.type === "select") setState((s) => ({ ...s, selected: e.id }));
 *     else if (e.type === "edit-text") openTextSheet(e.id);
 *   }} />
 *
 *   // New layer from the tool bar, in the middle of what is visible (@freedomscan/studio/create):
 *   const l = placeLayer(defaultLayer("text", { text }), stage.current.visible(), state.layers);
 *   setState((s) => ({ ...s, layers: [...s.layers, l], selected: l.id, tool: defaultTool("select") }));
 *
 *   // Another page picture (erased, enhanced, undone): change it in one setState with what goes with it.
 *   setState((s) => ({ ...s, image, mask: undefined }));     // the veil goes when the new picture is there
 *
 * The app owns the state; the stage reports what the user did and waits for nothing: a layer that
 * was dragged is already where it belongs when the event arrives. Only what changed is sent. If the
 * system kills the page, a new one gets the whole state again. Until the page has drawn, a native
 * picture shows the same image at the same place, so the screen never flashes.
 */
import type { Layer, PageArea, StageEvent, StageState, ZoomTarget } from "@freedomscan/studio/types";
import { fitPage } from "@freedomscan/studio/fit";
import { File, Paths } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import WebView from "react-native-webview";
import { applyLayers, diffState, mergeLayers, type FromStage, type ToStage } from "../../engine/stage/protocol.ts";
import { appFile, stays } from "./app-files.ts";
import { engineDir } from "./engine/index.ts";

export type { PageArea, ZoomTarget };

/** What a toolbar can ask of the stage without changing its state. */
export interface PageStageRef {
  /** Zoom to a layer, an area in page units (x, y, w, h) or a factor (1 = the whole page). Animated. */
  zoomTo(target: ZoomTarget): void;
  /** Back to the whole page. */
  fit(): void;
  /** The part of the page between the app's bars, in page units: where new layers go (`placeLayer`). */
  visible(): PageArea;
  /** `compare.mode: "hold"`: true while a button in the app's bar is held, false when it is let go. */
  peek(on: boolean): void;
  /** Page and layers as a JPEG in the cache, `width` px wide (default 1080): thumbnails, quick shares. */
  snapshot(options?: { width?: number }): Promise<{ uri: string; width: number; height: number }>;
}

export interface PageStageProps {
  state: StageState;
  onEvent: (e: StageEvent) => void;
  style?: StyleProp<ViewStyle>;
  ref?: Ref<PageStageRef>;
  /** Play the phone's motor on `haptic` events. Default true. */
  haptics?: boolean;
  /** Read by screen readers for the whole canvas, e.g. "Page 3 of 8". */
  accessibilityLabel?: string;
  /** Frame times and other measurements (developer page). */
  onPerf?: (p: unknown) => void;
  /** Let a desktop browser attach to the page (developer page). */
  debug?: boolean;
}

const PAGE = require("../../assets/engine/stage.html") as number;

/** The page's file, copied out of the app bundle once per launch. */
let pageUri: string | null = null;
let pageFile: Promise<string> | null = null;
function stagePage(): Promise<string> {
  pageFile ??= appFile(PAGE).then((at) => (pageUri = at));
  return pageFile;
}

/** Call when an editor is likely to open soon (page viewer mounted): saves the file copy later. */
export function prepareStage(): void {
  void stagePage().catch(() => (pageFile = null));
}

function tick(kind: Extract<StageEvent, { type: "haptic" }>["kind"]): void {
  const done =
    Platform.OS === "android"
      ? Haptics.performAndroidHapticsAsync(kind === "snap" ? Haptics.AndroidHaptics.Segment_Tick : kind === "limit" ? Haptics.AndroidHaptics.Reject : Haptics.AndroidHaptics.Context_Click)
      : kind === "limit"
        ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid)
        : kind === "select"
          ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
          : Haptics.selectionAsync();
  void done.catch(() => undefined);
}

interface Shot {
  resolve(v: { uri: string; width: number; height: number }): void;
  reject(e: Error): void;
}

export function PageStage({ state, onEvent, style, ref, haptics = true, accessibilityLabel, onPerf, debug = false }: PageStageProps) {
  const web = useRef<WebView<object>>(null);
  const [uri, setUri] = useState(pageUri);
  const [generation, setGeneration] = useState(0);
  const [shown, setShown] = useState(false);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);

  /** State the page has; null until it asked for it. */
  const sent = useRef<StageState | null>(null);
  const rev = useRef(0);
  const alive = useRef(false);
  /** Last reported; before that the whole page is visible. */
  const seen = useRef<PageArea | null>(null);
  const latest = useRef(state);
  latest.current = state;
  const handler = useRef({ onEvent, onPerf, haptics });
  handler.current = { onEvent, onPerf, haptics };
  const shots = useRef(new Map<number, Shot>());
  const nextShot = useRef(1);

  useEffect(() => {
    if (uri) return;
    let live = true;
    void stagePage().then(
      (u) => live && setUri(u),
      (e: unknown) => handler.current.onEvent({ type: "error", message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [uri]);

  const post = useCallback((m: ToStage) => {
    // JSON is valid JavaScript apart from two line separators older engines reject in strings.
    web.current?.injectJavaScript(`window.__stage(${JSON.stringify(m).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")});true;`);
  }, []);

  const sync = useCallback(() => {
    if (!alive.current) return;
    const patch = diffState(sent.current, latest.current);
    if (!patch) return;
    sent.current = latest.current;
    if (patch.layers) rev.current++;
    post({ k: "set", p: patch, rev: rev.current });
  }, [post]);

  useLayoutEffect(sync, [state, sync]);

  useImperativeHandle(
    ref,
    (): PageStageRef => ({
      zoomTo: (to) => post({ k: "zoom", to }),
      fit: () => post({ k: "fit" }),
      visible: () => {
        const { width, height } = latest.current.image;
        return seen.current ?? [0, 0, 1000, (1000 * height) / Math.max(1, width)];
      },
      peek: (on) => post({ k: "peek", on }),
      snapshot: (o) =>
        new Promise((resolve, reject) => {
          if (!alive.current) {
            reject(new Error("The page is not on screen yet"));
            return;
          }
          const id = nextShot.current++;
          shots.current.set(id, { resolve, reject });
          post({ k: "shot", id, ...(o?.width ? { width: o.width } : {}) });
        }),
    }),
    [post],
  );

  const failShots = useCallback((message: string) => {
    for (const s of shots.current.values()) s.reject(new Error(message));
    shots.current.clear();
  }, []);
  useEffect(() => () => failShots("The stage was closed"), [failShots]);

  /** The system took the page's memory: start a new page, which asks for the state again. */
  const crashed = useCallback(() => {
    alive.current = false;
    sent.current = null;
    seen.current = null;
    failShots("The stage was restarted");
    setShown(false);
    setGeneration((g) => g + 1);
  }, [failShots]);

  const receive = useCallback(
    (raw: string) => {
      const nl = raw.indexOf("\n");
      const m = JSON.parse(nl < 0 ? raw : raw.slice(0, nl)) as FromStage;
      const { onEvent: emit, onPerf: perf, haptics: buzz } = handler.current;
      switch (m.k) {
        case "hello":
          alive.current = true;
          sent.current = null;
          sync();
          return;
        case "layers": {
          const base = sent.current ?? latest.current;
          const crossed = m.rev !== rev.current;
          const layers: Layer[] = crossed ? mergeLayers(base.layers, m.p) : applyLayers(base.layers, m.p);
          // After a crossing nobody knows what the page has: the next sync sends all layers again.
          sent.current = { ...base, layers: crossed ? [] : layers };
          emit({ type: "layers", layers, reason: m.reason });
          return;
        }
        case "ev":
          // The stage has already applied these: remember them, so they are not sent back.
          if (sent.current && m.e.type === "select") sent.current = { ...sent.current, selected: m.e.id };
          else if (sent.current && m.e.type === "mask") sent.current = { ...sent.current, mask: m.e.mask };
          else if (m.e.type === "view") seen.current = m.e.visible;
          else if (m.e.type === "haptic" && buzz) tick(m.e.kind);
          else if (m.e.type === "ready") setShown(true);
          emit(m.e);
          return;
        case "shot": {
          const s = shots.current.get(m.id);
          shots.current.delete(m.id);
          if (!s) return;
          const file = new File(engineDir(), `stage-${Date.now().toString(36)}${m.id}.jpg`);
          Promise.resolve()
            .then(() => {
              if (!file.exists) file.create();
              return file.write(raw.slice(nl + 1), { encoding: "base64" });
            })
            .then(
              () => s.resolve({ uri: file.uri, width: m.width, height: m.height }),
              (e: unknown) => s.reject(e instanceof Error ? e : new Error(String(e))),
            );
          return;
        }
        case "shotFailed":
          shots.current.get(m.id)?.reject(new Error(m.message));
          shots.current.delete(m.id);
          return;
        case "perf":
          perf?.(m.p);
      }
    },
    [sync],
  );

  const still = box && !shown ? fitPage(box.width, box.height, state.insets, state.image) : null;

  return (
    <View
      style={[styles.box, { backgroundColor: state.theme.background }, style]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setBox((b) => (b && b.width === width && b.height === height ? b : { width, height }));
      }}
    >
      {uri ? (
        <WebView<object>
          key={generation}
          ref={web}
          source={{ uri }}
          {...stays}
          allowFileAccess
          allowFileAccessFromFileURLs
          allowUniversalAccessFromFileURLs
          allowingReadAccessToURL={Paths.document.parentDirectory.uri}
          javaScriptEnabled
          cacheEnabled={false}
          setSupportMultipleWindows={false}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          setBuiltInZoomControls={false}
          setDisplayZoomControls={false}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          textInteractionEnabled={false}
          allowsLinkPreview={false}
          textZoom={100}
          forceDarkOn={false}
          webviewDebuggingEnabled={debug}
          accessibilityLabel={accessibilityLabel}
          onMessage={(e) => receive(e.nativeEvent.data)}
          onRenderProcessGone={crashed}
          onContentProcessDidTerminate={crashed}
          style={styles.page}
          containerStyle={styles.page}
        />
      ) : null}
      {still ? (
        <Image cachePolicy="memory"
          source={{ uri: state.image.uri }}
          style={{ position: "absolute", left: still.x, top: still.y, width: still.w, height: still.h, backgroundColor: "#FFFFFF" }}
          contentFit="fill"
          pointerEvents="none"
          accessible={false}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: "hidden" },
  page: { flex: 1, backgroundColor: "transparent" },
});
