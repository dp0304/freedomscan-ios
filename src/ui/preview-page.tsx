/** Looking at a file before it is saved: a page of Word or PowerPoint, text, a web page. */
import { useMemo } from "react";
import { Platform, ScrollView, View } from "react-native";
import WebView from "react-native-webview";
import type { OfficePreview } from "../lib/office/types.ts";
import { stays } from "../native/app-files.ts";
import type { PageState } from "../native/docs.ts";
import { usePageUri } from "../state/docs.ts";
import { ActivityIndicator, Surface, Text } from "./ground.tsx";
import { radius, useTheme } from "./theme.ts";
import { ZoomPaper } from "./zoom.tsx";

const PAD = { top: 8, bottom: 50, left: 24, right: 24 };

/** The page as it will be in the file; until that is drawn, and while `original` is on, the page itself. */
export function PreviewPage({ docId, page, preview, original, active, onZoomed, width, height }: { docId: string; page: PageState; preview: OfficePreview | undefined; original: boolean; active: boolean; onZoomed: (z: boolean) => void; width: number; height: number }) {
  const { c, shadow } = useTheme();
  const own = usePageUri(docId, page, "image");
  const made = original ? undefined : preview;
  return (
    <View style={{ width, height }}>
      <ZoomPaper uri={made?.uri ?? own} placeholder={own} aspect={made ? made.width / made.height : page.width / page.height} width={width} height={height} pad={PAD} onZoomed={onZoomed} resetKey={`${active}${original}`} seed={page.key} />
      {preview || original ? null : (
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: PAD.bottom - PAD.top, alignItems: "center", justifyContent: "center" }}>
          <Surface style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, boxShadow: shadow.md }}>
            <ActivityIndicator color={c.primary} />
          </Surface>
        </View>
      )}
    </View>
  );
}

const SHOWN = 20_000;
const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

export function TextPreview({ text, mono, width, height, more }: { text: string; mono: boolean; width: number; height: number; /** Under the last line when there is more of it. */ more: string }) {
  const { shadow, c } = useTheme();
  const cut = text.length > SHOWN;
  // Text on Android gives a tab hardly any room: cells of a table would run into each other.
  const shown = useMemo(() => (cut ? text.slice(0, text.lastIndexOf("\n", SHOWN) + 1 || SHOWN) : text).replace(/\t/g, "    "), [text]);
  return (
    <Surface style={{ width, height, borderRadius: radius.md, backgroundColor: c.paper, boxShadow: shadow.paper, overflow: "hidden" }}>
      <ScrollView nestedScrollEnabled contentContainerStyle={{ padding: 18, paddingBottom: 56 }}>
        <Text selectable style={{ fontSize: mono ? 12.5 : 14.5, lineHeight: mono ? 20 : 24, color: "#1F2937", ...(mono ? { fontFamily: MONO } : {}) }}>
          {shown}
        </Text>
        {cut ? <Text style={{ marginTop: 12, fontSize: 12, textAlign: "center", color: "#6B7489" }}>{more}</Text> : null}
      </ScrollView>
    </Surface>
  );
}

/** Our own file, without scripts and without a way out to the network. */
export function WebPreview({ uri, width, height }: { uri: string; width: number; height: number }) {
  const { shadow, c } = useTheme();
  return (
    <Surface style={{ width, height, borderRadius: radius.md, backgroundColor: c.paper, boxShadow: shadow.paper }}>
      <View style={{ flex: 1, borderRadius: radius.md, overflow: "hidden" }}>
        <WebView {...stays} source={{ uri }} allowFileAccess javaScriptEnabled={false} domStorageEnabled={false} setSupportMultipleWindows={false} style={{ flex: 1, backgroundColor: "#FFFFFF" }} />
      </View>
    </Surface>
  );
}
