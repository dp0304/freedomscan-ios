/** What can be done with the picture that was tapped: a small dark bar over the stage. */
import { StyleSheet, View } from "react-native";
import { Icon, type IconName } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { alpha, camera, onCamera, useTheme } from "../theme.ts";

export interface PictureTool {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

export function PictureTools({ tools }: { tools: readonly PictureTool[] }) {
  const { c, scheme } = useTheme();
  return (
    <View accessibilityRole="toolbar" style={{ flexDirection: "row", borderRadius: 18, paddingHorizontal: 4, backgroundColor: scheme === "dark" ? camera.chip : alpha(camera.panel, 0.94), borderWidth: scheme === "dark" ? StyleSheet.hairlineWidth : 0, borderColor: c.borderStrong, boxShadow: "0 8px 24px rgba(16,24,40,0.28)" }}>
      {tools.map((x) => (
        <Press key={x.label} accessibilityRole="button" accessibilityLabel={x.label} accessibilityState={{ disabled: Boolean(x.disabled) }} disabled={x.disabled} onPress={x.onPress} ripple={false} scaleOnAndroid style={{ minWidth: 58, height: 54, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", gap: 2, opacity: x.disabled ? 0.35 : 1 }}>
          <Icon name={x.icon} size={21} color={onCamera} />
          <Txt v="caption" lines={1} color={alpha(onCamera, 0.86)} style={{ fontSize: 11, lineHeight: 15, letterSpacing: 0 }}>
            {x.label}
          </Txt>
        </Press>
      ))}
    </View>
  );
}
