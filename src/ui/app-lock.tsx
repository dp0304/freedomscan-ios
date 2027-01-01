/**
 * What stands before the app while it is locked. Sheets, page pickers and questions are windows of their own above
 * the screens, and what was open in one stayed to be seen and used over a lock that lay between the screens. So the
 * lock is such a window, too, the last to open. "Back" leaves the app, and not the screens below, one by one.
 */
import { useEffect } from "react";
import { AppState, BackHandler, Modal, Platform, StyleSheet, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";
import { lockAsker } from "../lib/settings.ts";
import { useApp } from "../state/app.tsx";
import { Button, Txt } from "./kit.tsx";
import { BrandTile } from "./paper.tsx";
import { useTheme } from "./theme.ts";

export function AppLock() {
  const { t, unlock } = useApp();
  const { c, fx } = useTheme();
  useEffect(() => {
    const asker = lockAsker(unlock);
    if (AppState.currentState === "active") asker.front();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") asker.front();
      if (state === "background") asker.away();
    });
    return () => sub.remove();
  }, []);
  const front = (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, backgroundImage: fx.canvas, alignItems: "center", justifyContent: "center", gap: 12, padding: 32 }]}>
      <BrandTile size={72} glow />
      <Txt v="title" center style={{ marginTop: 16 }}>
        {t("m.lock.title")}
      </Txt>
      <Button title={t("m.lock.unlock")} icon="lock" onPress={() => void unlock()} style={{ marginTop: 16, width: "100%", maxWidth: 320 }} />
    </View>
  );
  if (Platform.OS === "ios") return <FullWindowOverlay>{front}</FullWindowOverlay>;
  return (
    <>
      {/* The window opens a moment later than this is drawn. */}
      {front}
      <Modal visible animationType="none" backdropColor={c.bg} statusBarTranslucent navigationBarTranslucent onRequestClose={() => BackHandler.exitApp()}>
        {front}
      </Modal>
    </>
  );
}
