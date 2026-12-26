/** The engine's hidden page. Mounted once, at the root, above every screen. */
import { Paths } from "expo-file-system";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import WebView from "react-native-webview";
import { appFile, stays } from "../app-files.ts";
import { sweepOldRuns, watchScans } from "../leftovers.ts";
import { unfinished } from "../unfinished.ts";
import { engine } from "./client.ts";
import { ENGINE_FILES, PAGE } from "./files.ts";

export function EngineHost() {
  const ref = useRef<WebView<object>>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const page = useMemo(() => ({ generation }), [generation]);

  useEffect(() => {
    let live = true;
    void appFile(PAGE).then((at) => live && setUri(at));
    // Before anything of an earlier run is swept away.
    unfinished.open();
    const t = setTimeout(() => sweepOldRuns(ENGINE_FILES), 5000);
    const unwatch = watchScans();
    return () => {
      live = false;
      clearTimeout(t);
      unwatch();
    };
  }, []);

  useEffect(() => {
    engine.attach(
      page,
      (js) => ref.current?.injectJavaScript(js),
      () => setGeneration((g) => g + 1),
    );
  }, [page]);

  if (!uri) return null;
  return (
    <View style={styles.host} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WebView<object>
        key={generation}
        ref={ref}
        source={{ uri }}
        {...stays}
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        allowingReadAccessToURL={Paths.document.parentDirectory.uri}
        javaScriptEnabled
        cacheEnabled={false}
        setSupportMultipleWindows={false}
        onMessage={(e) => engine.onMessage(page, e.nativeEvent.data)}
        onRenderProcessGone={() => engine.crashed(page)}
        onContentProcessDidTerminate={() => engine.crashed(page)}
        style={styles.page}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute", width: 2, height: 2, left: 0, top: 0, opacity: 0.01, overflow: "hidden" },
  page: { width: 2, height: 2, backgroundColor: "transparent" },
});
