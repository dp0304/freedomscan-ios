/** The pages taken so far, in a row; the ones still being worked on show as empty paper. */
import { useEffect, useRef } from "react";
import { ScrollView, View, type ScrollViewInstance } from "react-native";
import Animated, { FadeOut, ZoomIn } from "react-native-reanimated";
import type { SessionPage } from "../../lib/session.ts";
import { useApp } from "../../state/app.tsx";
import { ActivityIndicator } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { isReducedMotion } from "../motion.ts";
import { PaperThumb } from "../paper.tsx";
import { Press } from "../press.tsx";
import { camera, DARK_THEME, onBrand, onCamera } from "../theme.ts";
import { fitBox } from "../zoom.tsx";

export const SHOTS_H = 66;
const W = 44;
const H = 58;

export function Shots({ pages, waiting, onOpen }: { pages: readonly SessionPage[]; waiting: number; onOpen: (id: string) => void }) {
  const { t } = useApp();
  const list = useRef<ScrollViewInstance>(null);
  const c = DARK_THEME.c;
  useEffect(() => {
    const id = setTimeout(() => list.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(id);
  }, [pages.length + waiting]);
  return (
    <ScrollView ref={list} horizontal showsHorizontalScrollIndicator={false} style={{ height: SHOTS_H, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 10, alignItems: "center", flexGrow: 1, justifyContent: "center" }}>
      {pages.map((p, i) => {
        const box = fitBox(p.outputWidth > 0 ? p.outputWidth / p.outputHeight : p.aspect, W, H);
        const look = p.cornersUncertain || p.flaw || p.status === "error";
        return (
          <Animated.View key={p.id} entering={isReducedMotion() ? undefined : ZoomIn.duration(220)} exiting={FadeOut.duration(120)}>
            <Press accessibilityRole="button" accessibilityLabel={t("m.camera.thumbnail", { n: i + 1 })} onPress={() => onOpen(p.id)} ripple={false} scaleOnAndroid style={{ width: W, height: SHOTS_H, alignItems: "center", justifyContent: "center" }}>
              <PaperThumb uri={p.blankThumbUri ?? p.thumbUri} width={box.w} aspect={box.w / box.h} seed={p.id} dim={false} />
              <View style={{ position: "absolute", right: -3, bottom: 1, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: look ? c.warning : camera.chip, alignItems: "center", justifyContent: "center" }}>
                {look ? (
                  <Icon name="warning" size={12} color={onBrand} />
                ) : (
                  <Txt v="label" color={onCamera} tabular style={{ fontSize: 11, lineHeight: 15 }}>
                    {String(i + 1)}
                  </Txt>
                )}
              </View>
            </Press>
          </Animated.View>
        );
      })}
      {Array.from({ length: waiting }, (_, i) => (
        <Animated.View key={`w${pages.length + i}`} entering={isReducedMotion() ? undefined : ZoomIn.duration(180)} style={{ width: W - 3, height: H, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator size="small" color={onCamera} />
        </Animated.View>
      ))}
    </ScrollView>
  );
}
