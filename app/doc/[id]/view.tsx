/** One page at a time on black: swipe, zoom, and the things people do with a single page. */
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDocs, type PageState } from "../../../src/native/docs.ts";
import { shareFile } from "../../../src/native/platform.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument, usePageUri } from "../../../src/state/docs.ts";
import { DarkScreen } from "../../../src/ui/dark.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Icon, type IconName } from "../../../src/ui/icons.tsx";
import { IconButton, Txt } from "../../../src/ui/kit.tsx";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { Press } from "../../../src/ui/press.tsx";
import { alpha, camera, onCamera, touchTarget } from "../../../src/ui/theme.ts";
import { ZoomPager, ZoomPaper } from "../../../src/ui/zoom.tsx";

const TOP = 52;
const BOTTOM = 68;

export default function PageViewer() {
  const { id, page: first } = useLocalSearchParams<{ id: string; page?: string }>();
  const { t } = useApp();
  const docs = useDocs();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const open = useDocument(id);
  const pages = open?.state.pages ?? [];
  const [key, setKey] = useState(first ?? "");
  const [bars, setBars] = useState(true);
  const shown = useSharedValue(1);
  useEffect(() => {
    shown.value = withTiming(bars ? 1 : 0, { duration: 180 });
  }, [bars]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));

  useEffect(() => {
    if (open === null) goBack();
  }, [open === null]);
  if (!open || pages.length === 0) return <DarkScreen>{null}</DarkScreen>;
  const index = Math.max(0, pages.findIndex((p) => p.key === key));
  const page = pages[index] as PageState;
  const pad = { top: insets.top + TOP, bottom: insets.bottom + BOTTOM, left: 0, right: 0 };
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      toastError(t, e);
    }
  };
  const actions: { icon: IconName; label: string; onPress: () => void }[] = [
    { icon: "rotate", label: t("vw.rotate"), onPress: () => void run(() => docs.rotatePages(id, [page.key], 90)) },
    { icon: "filter", label: t("vw.look"), onPress: () => router.push(`/doc/${id}/enhance?page=${page.key}` as never) },
    { icon: "edit", label: t("vw.edit"), onPress: () => router.push(`/doc/${id}/edit?page=${page.key}` as never) },
    { icon: "text", label: t("vw.text"), onPress: () => router.push(`/doc/${id}/text?page=${page.key}` as never) },
    { icon: "share", label: t("vw.share"), onPress: () => void run(async () => shareFile((await docs.ensurePageImage(id, page.key)).uri, "image/jpeg", open.doc.title)) },
  ];
  return (
    <DarkScreen>
      <Stack.Screen options={{ animation: "fade" }} />
      <ZoomPager
        items={pages}
        index={index}
        onIndex={(i) => setKey(pages[i]?.key ?? "")}
        width={width}
        height={height}
        render={(p, i, more) => (
          <Page docId={id} page={p} width={width} height={height} pad={pad} active={more.active} onZoomed={more.onZoomed} onTap={() => setBars((b) => !b)} label={t("common.pageOf", { page: i + 1, total: pages.length })} />
        )}
      />
      <Animated.View pointerEvents={bars ? "box-none" : "none"} style={[{ position: "absolute", left: 0, right: 0, top: 0, paddingTop: insets.top, backgroundColor: alpha(camera.background, 0.72) }, fade]}>
        <View style={{ height: TOP, flexDirection: "row", alignItems: "center", paddingHorizontal: 6 }}>
          <IconButton icon="close" label={t("common.close")} onPress={goBack} color={onCamera} size={44} />
          <Txt v="headline" center tabular color={onCamera} lines={1} style={{ flex: 1, marginRight: 44 }}>
            {pages.length > 1 ? `${index + 1} / ${pages.length}` : open.doc.title}
          </Txt>
        </View>
      </Animated.View>
      <Animated.View pointerEvents={bars ? "box-none" : "none"} style={[{ position: "absolute", left: 0, right: 0, bottom: 0, paddingBottom: insets.bottom, backgroundColor: alpha(camera.background, 0.72) }, fade]}>
        <View style={{ height: BOTTOM, flexDirection: "row", alignItems: "center", paddingHorizontal: 6 }}>
          {actions.map((a) => (
            <Press key={a.label} accessibilityRole="button" accessibilityLabel={a.label} onPress={a.onPress} ripple="borderless" style={{ flex: 1, minHeight: touchTarget, alignItems: "center", justifyContent: "center", gap: 4 }}>
              <Icon name={a.icon} size={24} color={onCamera} />
              <Txt v="caption" lines={1} color={alpha(onCamera, 0.78)} style={{ letterSpacing: 0 }}>
                {a.label}
              </Txt>
            </Press>
          ))}
        </View>
      </Animated.View>
    </DarkScreen>
  );
}

function Page({ docId, page, width, height, pad, active, onZoomed, onTap, label }: { docId: string; page: PageState; width: number; height: number; pad: { top: number; right: number; bottom: number; left: number }; active: boolean; onZoomed: (z: boolean) => void; onTap: () => void; label: string }) {
  const docs = useDocs();
  const uri = usePageUri(docId, page, "image");
  return (
    <ZoomPaper
      uri={uri}
      placeholder={page.thumb ? docs.uri(page.thumb) : null}
      aspect={page.width / page.height}
      width={width}
      height={height}
      pad={pad}
      onTap={onTap}
      onZoomed={active ? onZoomed : undefined}
      resetKey={active}
      seed={page.key}
      accessibilityLabel={label}
    />
  );
}
