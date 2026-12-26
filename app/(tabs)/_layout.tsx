import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { useState } from "react";
import { View } from "react-native";
import { MODE_DIAL_ORDER } from "../../src/lib/camera.ts";
import { useApp, useBackupTrouble } from "../../src/state/app.tsx";
import { modeHue, modeIcon } from "../../src/ui/glyphs.ts";
import { Sheet } from "../../src/ui/kit.tsx";
import { openCamera } from "../../src/ui/navigate.ts";
import { AppTabBar, ScanButton } from "../../src/ui/tab-bar.tsx";
import { TileGrid } from "../../src/ui/tile-grid.tsx";

export default function TabsLayout() {
  const { t, useProfile } = useApp();
  const [menu, setMenu] = useState(false);
  return (
    <>
      <Tabs
        screenOptions={{ headerShown: false, animation: "fade" }}
        tabBar={(props) => <Bar {...props} />}
      >
        <Tabs.Screen name="index" options={{ title: t("nav.home") }} />
        <Tabs.Screen name="documents" options={{ title: t("nav.documents") }} />
        <Tabs.Screen name="scan" options={{ title: t("nav.scan") }} />
        <Tabs.Screen name="tools" options={{ title: t("tb.title") }} />
        <Tabs.Screen name="me" options={{ title: t("nav.me") }} />
      </Tabs>
      <ScanButton
        label={t("nav.scan")}
        hint={t("m.scan.longPressHint")}
        onPress={() => openCamera(useProfile.cameraDefaultMode)}
        onLongPress={() => setMenu(true)}
      />
      <ModeSheet visible={menu} onClose={() => setMenu(false)} />
    </>
  );
}

/** A backup that stopped is found on the storage screen, three steps away: a dot on "me" shows the way from any tab. */
function Bar(props: BottomTabBarProps) {
  const { t } = useApp();
  return <AppTabBar {...props} icons={{ index: "home", documents: "documents", tools: "tools", me: "me" }} dots={useBackupTrouble() ? { me: t("me2.backupLook") } : undefined} />;
}

/** Long-press on the scan button: pick a capture mode (§12.6). */
function ModeSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, i18n, useProfile } = useApp();
  return (
    <Sheet visible={visible} onClose={onClose} title={t("m.scan.chooseMode")} closeLabel={t("common.close")}>
      <View style={{ marginHorizontal: -8 }}>
        <TileGrid
          tiles={MODE_DIAL_ORDER.map((m) => ({ value: m, label: i18n.mode(m), icon: modeIcon(m), hue: modeHue(m) }))}
          value={useProfile.cameraDefaultMode}
          onPick={(m) => {
            onClose();
            openCamera(m);
          }}
        />
      </View>
    </Sheet>
  );
}
