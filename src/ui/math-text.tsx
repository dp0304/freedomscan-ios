/**
 * Text with formulas (`$\frac{1}{2}$`), and solutions as numbered steps. Without a formula it is
 * ordinary text; with one, a single small page shows it, as tall as its content. Until that page is
 * there, the same text stands in ordinary characters, so nothing jumps from empty to full.
 */
import { File } from "expo-file-system";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import WebView from "react-native-webview";
import { hasMath, plainMath } from "../lib/ai/math.ts";
import { appFile, stays } from "../native/app-files.ts";
import { engine } from "../native/engine/index.ts";
import { useApp } from "../state/app.tsx";
import { Surface } from "./ground.tsx";
import { Txt } from "./kit.tsx";
import { RichText } from "./rich-text.tsx";
import { textStyle, useTheme, type TextVariant } from "./theme.ts";

export interface MathStep {
  title?: string;
  text: string;
}

const PAGE = require("../../assets/engine/formulas.html") as number;
let page: Promise<string> | null = null;
const pageFile = () =>
  (page ??= appFile(PAGE).catch((e: unknown) => {
    page = null;
    throw e;
  }));

/** Set already: going back and forth does not set the same text again. */
const done = new Map<string, string>();
const KEEP = 60;

async function setAll(texts: readonly string[]): Promise<string[]> {
  const open = [...new Set(texts.filter((s) => !done.has(s)))];
  if (open.length) {
    const html = await engine.call("math.html", { texts: open }, { lane: "ui" });
    open.forEach((s, i) => done.set(s, html[i] ?? ""));
    for (const k of done.keys()) {
      if (done.size <= Math.max(KEEP, texts.length)) break;
      if (!texts.includes(k)) done.delete(k);
    }
  }
  return texts.map((s) => done.get(s) ?? "");
}

/** The style sheet and fonts of the formulas, for pages that are printed. */
export async function mathStyle(): Promise<string> {
  const at = await pageFile();
  // From the file system in the finished app, from the development server otherwise.
  const html = at.startsWith("file:") ? await new File(at).text() : await (await fetch(at)).text();
  return /<style id="katex">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
}
export const mathToHtml = setAll;

export function MathText({ text, steps, first = 1, v = "body", color }: { text?: string; /** Numbered, each with a short title. */ steps?: readonly MathStep[]; /** Number of the first step. */ first?: number; v?: TextVariant; color?: string }) {
  const { c } = useTheme();
  const { locale } = useApp();
  const list = useMemo(() => (steps ? steps.flatMap((s) => [s.title ?? "", s.text]) : [text ?? ""]), [steps, text]);
  const maths = useMemo(() => list.some(hasMath), [list]);
  const [html, setHtml] = useState<{ of: readonly string[]; html: string } | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [height, setHeight] = useState(0);
  const web = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(0);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (!maths) return;
    let live = true;
    void Promise.all([setAll(list), pageFile()]).then(
      ([parts, file]) => {
        if (!live) return;
        const body = steps
          ? steps.map((s, i) => `<section class="st"><span class="no">${first + i}</span><div>${s.title ? `<div class="tt">${parts[i * 2]}</div>` : ""}${parts[i * 2 + 1]}</div></section>`).join("")
          : (parts[0] ?? "");
        setUri(file);
        setHtml({ of: list, html: body });
      },
      // Without the page the plain version stays; it says the same.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [list, maths, first]);

  const style = textStyle(v);
  const css = {
    "--size": `${style.fontSize}px`,
    "--line": `${style.lineHeight}px`,
    "--weight": String(style.fontWeight),
    "--ink": color ?? c.text,
    "--rule": c.borderStrong,
    "--disc": c.primarySubtle,
    "--disc-ink": c.primaryText,
  };
  const show = html ? JSON.stringify({ html: html.html, css, lang: locale === "zh-Hant" ? "zh-Hant-TW" : locale === "zh-Hans" ? "zh-Hans-CN" : "en" }).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") : null;
  useEffect(() => {
    if (ready && show) web.current?.injectJavaScript(`window.__show(${show});true;`);
  }, [ready, show]);

  const plain = steps ? (
    <View style={{ gap: 18 }}>
      {steps.map((s, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 12 }}>
          <Surface style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c.primarySubtle, alignItems: "center", justifyContent: "center" }}>
            <Txt v="footnote" weight="700" color={c.primaryText} tabular>
              {first + i}
            </Txt>
          </Surface>
          <View style={{ flex: 1, gap: 3 }}>
            {s.title ? (
              <Txt v={v} weight="600" color={color}>
                {plainMath(s.title)}
              </Txt>
            ) : null}
            <RichText text={plainMath(s.text)} />
          </View>
        </View>
      ))}
    </View>
  ) : v === "body" && !color ? (
    <RichText text={plainMath(text ?? "")} />
  ) : (
    <Txt v={v} color={color} selectable>
      {plainMath(text ?? "")}
    </Txt>
  );
  if (!maths) return plain;

  const shown = height > 0;
  return (
    <View accessible accessibilityLabel={list.filter(Boolean).map(plainMath).join("\n")} style={shown ? { height } : undefined}>
      {shown ? null : plain}
      {uri && html ? (
        <WebView<object>
          key={run}
          ref={web}
          source={{ uri }}
          {...stays}
          allowFileAccess
          javaScriptEnabled
          domStorageEnabled={false}
          cacheEnabled={false}
          setSupportMultipleWindows={false}
          scrollEnabled={false}
          overScrollMode="never"
          setBuiltInZoomControls={false}
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          forceDarkOn={false}
          importantForAccessibility="no-hide-descendants"
          onMessage={(e) => {
            const m = JSON.parse(e.nativeEvent.data) as { h?: number; hello?: boolean };
            if (m.hello) setReady((n) => n + 1);
            if (m.h !== undefined && Math.abs(m.h - height) > 0.5) setHeight(m.h);
          }}
          onRenderProcessGone={() => {
            setHeight(0);
            setReady(0);
            setRun((n) => n + 1);
          }}
          style={styles.page}
          containerStyle={shown ? StyleSheet.absoluteFill : styles.waiting}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "transparent" },
  // Laid out at full width to be measured, without taking room.
  waiting: { position: "absolute", left: 0, right: 0, top: 0, height: 1, opacity: 0 },
});
