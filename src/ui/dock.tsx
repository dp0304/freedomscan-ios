/** Bottom bar of the document screens: the main actions, with an optional row of suggestions above. */
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ToolId } from "../lib/tools.ts";
import { useApp } from "../state/app.tsx";
import type { HueName } from "@freedomscan/ui/tokens";
import { ArtIcon, HueTile } from "./art.tsx";
import { useColumn } from "./column.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { BAR_LABEL, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { gradient, isCjkText, onBrand, radius, touchTarget, useTheme } from "./theme.ts";

export interface DockAction {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** The one action people come for: a filled round button. */
  hero?: boolean;
}

export const DOCK_H = 64;

export function Dock({ actions, children }: { actions: readonly DockAction[]; children?: ReactNode }) {
  const { c, shadow, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.xl,
        borderTopRightRadius: radius.xl,
        boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.06)" : "0 -8px 24px -8px rgba(31,45,92,0.14)",
        paddingBottom: Math.max(insets.bottom, 8),
      }}
    >
      {children}
      <View style={{ height: DOCK_H, flexDirection: "row", alignItems: "center", paddingHorizontal: 6 + side }}>
        {actions.map((a) => {
          const fg = a.danger ? c.danger : c.text;
          return (
            <Press
              key={a.label}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              accessibilityState={{ disabled: Boolean(a.disabled) }}
              disabled={a.disabled}
              onPress={a.onPress}
              ripple={false}
              scaleOnAndroid
              style={{ flex: 1, minHeight: touchTarget, alignItems: "center", justifyContent: "center", gap: a.hero ? 0 : 3, opacity: a.disabled ? 0.36 : 1 }}
            >
              {a.hero ? (
                <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: c.primary, backgroundImage: gradient.brandCss, boxShadow: shadow.brand }}>
                  <Icon name={a.icon} size={24} color={onBrand} />
                </View>
              ) : (
                <>
                  <Icon name={a.icon} size={24} color={fg} />
                  <Txt v="caption" lines={1} color={a.danger ? c.danger : c.textSecondary} maxScale={BAR_LABEL} fit style={{ fontSize: 11.5, lineHeight: isCjkText() ? 16 : 14, letterSpacing: 0 }}>
                    {a.label}
                  </Txt>
                </>
              )}
            </Press>
          );
        })}
      </View>
    </View>
  );
}

/** What this very document asks for, before the tools: "save as contact" for a business card. */
export interface FirstStep {
  icon: IconName;
  hue: HueName;
  label: string;
  onPress: () => void;
}

/** Tools that fit this document, as small pills with their picture. */
export function SuggestionRow({ tools, onTool, first }: { tools: readonly ToolId[]; onTool: (id: ToolId) => void; first?: FirstStep }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  if (tools.length === 0 && !first) return null;
  const pill = (key: string, label: string, art: ReactNode, onPress: () => void) => (
    <Press
      key={key}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={{ top: 5, bottom: 5 }}
      style={{ height: 38, borderRadius: 19, backgroundColor: c.bg, flexDirection: "row", alignItems: "center", gap: 7, paddingLeft: 7, paddingRight: 14, overflow: "hidden" }}
    >
      {art}
      <Txt v="subhead" lines={1} style={{ fontSize: 13.5 }}>
        {label}
      </Txt>
    </Press>
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 14 + side, paddingTop: 12, paddingBottom: 2 }}>
      {first ? pill("first", first.label, <HueTile icon={first.icon} hue={first.hue} size={25} />, first.onPress) : null}
      {tools.map((id) => pill(id, t(`tool2.${id}`), <ArtIcon name={id} size={25} />, () => onTool(id)))}
    </ScrollView>
  );
}
