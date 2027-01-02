/**
 * What floats at the bottom of the home screen, the documents and "What do you want to do?": one field for everything
 * that can be looked for, and the button that scans. On the last of them it is a real field and rides on the keyboard.
 */
import { router } from "expo-router";
import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MODE_DIAL_ORDER } from "../lib/camera.ts";
import { useApp } from "../state/app.tsx";
import { useColumn } from "./column.tsx";
import { modeHue, modeIcon } from "./glyphs.ts";
import { Surface, TextInput, View } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { IconButton, Sheet, Txt, useKeyboardHeight } from "./kit.tsx";
import { openCamera } from "./navigate.ts";
import { Press } from "./press.tsx";
import { alpha, isCjkText, onBrand, pageInset, useTheme } from "./theme.ts";
import { TileGrid } from "./tile-grid.tsx";
import { useToastLift } from "./toast.tsx";

const HEIGHT = 64;
const WIDE = 520;
/** Above the line of the gestures or the system's buttons. */
const useFoot = () => Math.max(useSafeAreaInsets().bottom, 14) + 8;
const useHeight = () => Math.round(HEIGHT * Math.min(1.25, Math.max(1, useWindowDimensions().fontScale)));

/** Room that what scrolls under the bar leaves at its end, above the safe area. */
export const useBarRoom = (): number => useHeight() + useFoot() - useSafeAreaInsets().bottom + 28;

export interface BarField {
  value: string;
  onChangeText: (v: string) => void;
  onSubmit: () => void;
}

export function HomeBar({ field, scan = true }: { /** Without it a tap opens "What do you want to do?". */ field?: BarField; /** False where the screen itself has the button. */ scan?: boolean }) {
  const { t, useProfile } = useApp();
  const { c, shadow, fx } = useTheme();
  const { window } = useColumn();
  const [modes, setModes] = useState(false);
  const keyboard = useKeyboardHeight();
  const foot = useFoot();
  const height = useHeight();
  const bottom = keyboard > 0 ? keyboard + 10 : foot;
  useToastLift(bottom + height);
  const pill = { flex: 1, height, borderRadius: height / 2, backgroundColor: c.surface, boxShadow: shadow.md, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 20, overflow: "hidden" } as const;
  const size = { fontSize: 17, lineHeight: isCjkText() ? 26 : 24 };
  return (
    <>
      {/* What goes by behind the bar fades away instead of showing between its two parts. */}
      <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: bottom + height + 26, backgroundImage: `linear-gradient(to top, ${c.bg} 0%, ${alpha(c.bg, 0.94)} 55%, ${alpha(c.bg, 0)} 100%)` }} />
      <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom, paddingHorizontal: Math.max(pageInset, (window - WIDE) / 2), flexDirection: "row", gap: 12 }}>
        {field ? (
          <Surface style={pill}>
            <Icon name="search" size={25} color={c.textSecondary} />
            <TextInput
              value={field.value}
              onChangeText={field.onChangeText}
              placeholder={t("ak.field")}
              placeholderTextColor={c.textTertiary}
              accessibilityLabel={t("ak.title")}
              returnKeyType="search"
              onSubmitEditing={field.onSubmit}
              selectionColor={c.primary}
              cursorColor={c.primary}
              maxFontSizeMultiplier={1.4}
              style={{ flex: 1, alignSelf: "stretch", fontSize: 17, fontWeight: field.value ? "500" : "400", color: c.text, paddingVertical: 0, paddingRight: field.value ? 0 : 20, textAlignVertical: "center" }}
            />
            {field.value ? <IconButton icon="close" label={t("se.clear")} color={c.textSecondary} onPress={() => field.onChangeText("")} style={{ marginRight: 10 }} /> : null}
          </Surface>
        ) : (
          <Press ground="surface" accessibilityRole="search" accessibilityLabel={t("hm.field")} onPress={() => router.push("/search")} scaleOnAndroid style={pill}>
            <Icon name="search" size={25} color={c.textSecondary} />
            <Txt color={c.textTertiary} lines={1} fit maxScale={1.4} style={{ ...size, flex: 1, marginRight: 18 }}>
              {t("hm.field")}
            </Txt>
          </Press>
        )}
        {scan ? (
          <Press
            accessibilityRole="button"
            accessibilityLabel={t("hm.scan")}
            accessibilityHint={t("hm.scan.hint")}
            onPress={() => openCamera(useProfile.cameraDefaultMode)}
            onLongPress={() => setModes(true)}
            delayLongPress={350}
            scaleOnAndroid
            style={{ width: 84, height, borderRadius: height / 2, backgroundColor: c.accent, boxShadow: `${shadow.md}, ${fx.highlight}`, alignItems: "center", justifyContent: "center", gap: 1, overflow: "hidden" }}
          >
            <Icon name="scan" size={26} color={onBrand} />
            <Txt v="footnote" weight="600" color={onBrand} lines={1} fit maxScale={1.25} style={{ lineHeight: 18 }}>
              {t("hm.scan")}
            </Txt>
          </Press>
        ) : null}
      </View>
      <ModeSheet visible={modes} onClose={() => setModes(false)} />
    </>
  );
}

/** A long press on the scan button: what to scan. The camera has the same under the picture, so nobody needs to find it. */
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
