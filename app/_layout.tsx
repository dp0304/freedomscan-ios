import { useFonts } from "expo-font";
import { router, Stack, usePathname, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useState } from "react";
import { AppState, LogBox, Platform, StyleSheet, useColorScheme, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { reachable } from "../src/lib/network.ts";
import { EngineHost } from "../src/native/engine/index.ts";
import { keepOutOfBackup, nameEntries, now, onMenu } from "../src/native/entry.ts";
import { whenGoogleWaits } from "../src/native/google.ts";
import { onIncoming, takeIncoming } from "../src/native/incoming.ts";
import { mirror } from "../src/native/mirror.ts";
import { organizer } from "../src/native/organize.ts";
import { onNotificationOpened } from "../src/native/notifications.ts";
import { rules } from "../src/native/rules.ts";
import { shareRules } from "../src/native/rules-server.ts";
import { keepInTouch } from "../src/native/server-desk.ts";
import "../src/native/formula-model.ts";
import "../src/native/read-text.ts";
import { syncController } from "../src/native/sync.ts";
import "../src/native/translate-models.ts";
import "../src/native/upright.ts";
import "../src/native/vision-models.ts";
import { AppProvider, useApp } from "../src/state/app.tsx";
import { AiConsentHost } from "../src/ui/ai-consent.tsx";
import { AppLock } from "../src/ui/app-lock.tsx";
import { AskHost } from "../src/ui/ask.tsx";
import { ICON_FONTS } from "../src/ui/icons.tsx";
import { LibraryNotice } from "../src/ui/library-notice.tsx";
import { BrandTile } from "../src/ui/paper.tsx";
import { camera, themeFor, useTheme } from "../src/ui/theme.ts";
import { SheetHost } from "../src/ui/sheet-host.tsx";
import { statusSigns, SystemButtons } from "../src/ui/system-buttons.tsx";
import { toast, ToastHost } from "../src/ui/toast.tsx";

// Screenshots of the development app: no warning boxes over the screens (they are in the log).
if (process.env.EXPO_PUBLIC_DEV_TOOLS === "1") LogBox.ignoreAllLogs();

// Keep the native splash (brand tile on the canvas) until the first screen is there.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** Same look as the native splash, for when that one is gone too early (a development build, a very slow start). */
function BootSplash() {
  const { c, fx } = themeFor(useColorScheme() === "dark" ? "dark" : "light");
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, backgroundImage: fx.canvas, alignItems: "center", justifyContent: "center" }}>
      <BrandTile size={96} />
    </View>
  );
}

export default function RootLayout() {
  // Android draws icons from the Material Symbols fonts; iOS uses SF Symbols and loads nothing.
  const [fontsLoaded, fontError] = useFonts(Platform.OS === "android" ? ICON_FONTS : {});
  if (!fontsLoaded && !fontError) return <BootSplash />;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppProvider splash={<BootSplash />}>
        <Root />
      </AppProvider>
    </GestureHandlerRootView>
  );
}

/** Always-dark screens (spec › Camera, review and crop). */
const DARK_SCREENS = new Set(["camera", "tools/stamp-camera", "review", "crop", "doc/[id]/view", "doc/[id]/edit", "doc/[id]/enhance", "doc/[id]/crop"]);
function Root() {
  const app = useApp();
  const { t, locked } = app;
  const { c, scheme } = useTheme();
  const arrived = useFirstScreen(app.settings.onboarding.step === "done");
  // The window behind screens and transitions follows the canvas, so nothing flashes black or white.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(c.bg).catch(() => undefined);
  }, [c.bg]);
  // The user's own filing rules, which the organizer asks; the same on a server of their own.
  useEffect(() => rules.bind(app), [app.library, app.deps, app.settings.walletLock]);
  const place = reachable(app.settings);
  useEffect(() => shareRules(place), [app.library, place?.targetId]);
  // What such a server has to tell, and what it wants to know.
  useEffect(() => keepInTouch(app), [app.library, place?.targetId, app.settings.walletLock, app.locale]);
  // New scans get their name, type and folder once their text was read.
  useEffect(() => organizer.start(app), [app.library, app.deps, app.locale, app.region]);
  // A copy of every PDF in a folder of the phone, when the user has chosen one.
  useEffect(() => {
    const show = () => toast(t("cv.mirror.gone", { name: app.settings.mirror?.name ?? "" }), { tone: "warning", action: { label: t("common.open"), onPress: () => router.push("/me/storage") } });
    mirror.bind(app, show);
  }, [app.library, app.settings.mirror, t]);
  useEffect(() => mirror.watch(), []);
  // Documents that disappear need a word: they were deleted in the cloud, by another phone or by hand.
  useEffect(() => syncController.onTrashed((count) => toast(t("st.trashedThere", { count }), { label: t("common.open"), onPress: () => router.push("/trash") })), [t]);
  const welcomed = app.settings.onboarding.step === "done";
  // The menu on the app's icon, in the language of the app.
  useEffect(() => (welcomed ? nameEntries(t) : undefined), [welcomed, t]);
  // After the first steps, too: they make the library's folder.
  useEffect(() => keepOutOfBackup(), [welcomed]);
  // Pictures, PDFs and text that another app shared with this one, or opened with it.
  const ready = app.library !== null && !locked && welcomed;
  useEffect(() => {
    if (!ready) return;
    const look = () => takeIncoming() && router.push("/import?from=share" as never);
    look();
    const sub = AppState.addEventListener("change", (s) => s === "active" && look());
    const off = onIncoming(look);
    return () => {
      sub.remove();
      off();
    };
  }, [ready]);
  useEffect(() => (ready ? onMenu() : undefined), [ready]);
  // Google's answer, when the screen that asked is gone. Also during the first steps: a backup can be connected there.
  const open = app.library !== null && !locked;
  useEffect(() => (open ? whenGoogleWaits(() => router.push("/me/connect?kind=google_drive" as never)) : undefined), [open]);
  // A tapped reminder opens what it is about.
  useEffect(() => (ready ? onNotificationOpened((url) => router.push(url as never)) : undefined), [ready]);
  return (
    <>
      {/* A pale ground asks for dark signs; the screens that are always dark say so themselves (LightSigns). */}
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <SystemButtons />
      <Stack
        // Every screen draws its own bar (`NavBar`); those for development have the system's.
        screenOptions={({ route }) => ({
          headerShown: route.name.startsWith("dev/"),
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.text,
          ...statusSigns(scheme),
          contentStyle: { backgroundColor: DARK_SCREENS.has(route.name) ? camera.background : c.bg },
        })}
      >
        <Stack.Screen name="index" options={{ animation: "fade" }} />
        <Stack.Screen name="search" options={{ animation: "fade" }} />
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false, animation: "fade" }} />
        <Stack.Screen name="camera" options={{ animation: "fade" }} />
        <Stack.Screen name="review" options={{ animation: "fade" }} />
        <Stack.Screen name="crop" options={{ animation: "fade" }} />
        <Stack.Screen name="import" options={{ animation: "fade" }} />
        <Stack.Screen name="doc/[id]/view" options={{ animation: "fade" }} />
        <Stack.Screen name="doc/[id]/edit" options={{ animation: "fade", gestureEnabled: false }} />
        <Stack.Screen name="doc/[id]/fill" options={{ animation: "fade", gestureEnabled: false }} />
        <Stack.Screen name="doc/[id]/enhance" options={{ animation: "fade" }} />
        <Stack.Screen name="doc/[id]/crop" options={{ animation: "fade" }} />
      </Stack>
      <Front welcomed={welcomed} />
      <SheetHost />
      <AiConsentHost />
      <AskHost />
      <ToastHost />
      <EngineHost />
      <LibraryNotice />
      {arrived ? null : (
        <View style={StyleSheet.absoluteFill}>
          <BootSplash />
        </View>
      )}
      {locked ? <AppLock /> : null}
    </>
  );
}

/**
 * The app opens from its mark into the first screen. The start address is the home screen, or sends on to the first steps:
 * the splash used to go with it, and an empty page stood there before they came in from the side.
 */
function useFirstScreen(welcomed: boolean): boolean {
  const there = useSegments().length > 0 || welcomed;
  const [arrived, setArrived] = useState(there);
  useEffect(() => {
    if (there) setArrived(true);
  }, [there]);
  useEffect(() => {
    // Whatever happens, nobody is left in front of a picture.
    const late = setTimeout(() => setArrived(true), 4000);
    return () => clearTimeout(late);
  }, []);
  useEffect(() => {
    if (arrived) void SplashScreen.hideAsync().catch(() => undefined);
  }, [arrived]);
  return arrived;
}

/** Knows which screen is in front. An address the app was started with must not lead around the first steps. */
function Front({ welcomed }: { welcomed: boolean }) {
  const path = usePathname();
  useEffect(() => {
    if (!welcomed && path !== "/" && path !== "/onboarding" && !path.startsWith("/dev/")) router.replace("/onboarding");
  }, []);
  useEffect(() => {
    now.front = path;
    now.welcomed = welcomed;
  }, [path, welcomed]);
  return null;
}
