/**
 * The long picture while its options are chosen: drawn from thumbnails after the plan the engine
 * uses, so it changes at once and shows where a very long one is cut.
 */
import { planLongImage } from "@freedomscan/studio/compose/long-image";
import { useMemo, useState } from "react";
import { Image, ScrollView } from "react-native";
import type { PageState } from "../native/docs.ts";
import { usePageUri } from "../state/docs.ts";
import { Surface, Text, View } from "./ground.tsx";
import { PaperLines } from "./paper.tsx";
import { useTheme } from "./theme.ts";

export interface LongLook {
  look: "plain" | "gap" | "paper";
  width: number;
  /** Share of the width. */
  gap: number;
  pageNumbers: boolean;
}
export const longPlan = (pages: readonly { width: number; height: number }[], o: LongLook) => planLongImage(pages, o);

// Colours of the picture itself, the same in dark mode.
const GROUND = { plain: "#FFFFFF", gap: "#FFFFFF", paper: "#E9ECF2" } as const;
const SOFT = "#5D677C";

export function LongPreview({ docId, pages, look, width, height, top, cut }: { docId: string; pages: readonly PageState[]; look: LongLook; width: number; height: number; top: number; /** Says which picture begins at a cut: "Picture 2". */ cut: (n: number) => string }) {
  const { c, shadow } = useTheme();
  const shape = pages.map((p) => `${p.key}:${p.width}x${p.height}`).join();
  const plan = useMemo(() => longPlan(pages, look), [shape, look.look, look.width, look.gap, look.pageNumbers]);
  const w = Math.round(Math.min(width - 72, Math.max(200, width * 0.62), 420));
  const k = w / plan.width;
  const [seen, setSeen] = useState(0);
  // Only the pages around the ones in view hold a picture.
  const near = (y: number, h: number) => y + h > seen - height && y < seen + height * 2;
  return (
    <ScrollView
      style={{ width, height }}
      contentContainerStyle={{ alignItems: "center", paddingTop: top, paddingBottom: 56 }}
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={64}
      onScroll={(e) => {
        const y = e.nativeEvent.contentOffset.y - top;
        if (Math.abs(y - seen) > height / 3) setSeen(y);
      }}
    >
      <View style={{ width: w, height: plan.height * k, backgroundColor: GROUND[look.look], boxShadow: shadow.paper, borderRadius: 2 }}>
        {pages.map((p, i) => {
          const b = plan.pages[i];
          if (!b || !near(b.y * k, b.h * k)) return null;
          const between = i > 0 && look.look === "gap" && !look.pageNumbers ? (b.y + plan.pages[i - 1]!.y + plan.pages[i - 1]!.h) / 2 : null;
          return (
            <View key={p.key} style={{ position: "absolute", left: 0, top: 0, right: 0 }}>
              {between === null ? null : <View style={{ position: "absolute", left: w * 0.07, right: w * 0.07, top: between * k, height: 1, backgroundColor: SOFT, opacity: 0.28 }} />}
              <LongPage docId={docId} page={p} box={{ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k }} shadowed={look.look === "paper"} />
              {look.pageNumbers ? (
                look.look === "plain" ? (
                  <View style={{ position: "absolute", right: w * 0.024, top: (b.y + b.h) * k - w * 0.022 - 15, borderRadius: 8, paddingHorizontal: 5, backgroundColor: "rgba(255,255,255,0.86)" }}>
                    <Text allowFontScaling={false} style={{ fontSize: 8, lineHeight: 15, color: SOFT }}>{`${i + 1} / ${pages.length}`}</Text>
                  </View>
                ) : (
                  <Text allowFontScaling={false} style={{ position: "absolute", left: 0, right: 0, textAlign: "center", top: (b.y + b.h) * k + w * 0.013, fontSize: Math.max(6, w * 0.0225), color: SOFT }}>{`${i + 1} / ${pages.length}`}</Text>
                )
              ) : null}
            </View>
          );
        })}
        {plan.parts.slice(1).map((p, i) => (
          <View key={p.y} style={{ position: "absolute", left: -16, right: -16, top: p.y * k - 0.75, flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, borderTopWidth: 1.5, borderStyle: "dashed", borderColor: c.primary }} />
            <View style={{ position: "absolute", left: 0, right: 0, alignItems: "center" }}>
              <View style={{ borderRadius: 10, paddingHorizontal: 8, backgroundColor: c.accent }}>
                <Text style={{ fontSize: 11, lineHeight: 20, fontWeight: "600", color: c.onAccent }}>{cut(i + 2)}</Text>
              </View>
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function LongPage({ docId, page, box, shadowed }: { docId: string; page: PageState; box: { x: number; y: number; w: number; h: number }; shadowed: boolean }) {
  const uri = usePageUri(docId, page, "thumb");
  return (
    <Surface style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, backgroundColor: "#FFFFFF", ...(shadowed ? { boxShadow: "0 1px 5px rgba(30,40,66,0.22)" } : {}) }}>
      {uri ? <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="stretch" accessibilityIgnoresInvertColors /> : <PaperLines width={box.w} height={box.h} seed={page.key} />}
    </Surface>
  );
}
