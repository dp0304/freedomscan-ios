/** Stands where the main button would be: what can be done without an account, or what is waited for. */
import type { ReactNode } from "react";
import { View } from "react-native";
import { useApp } from "../../state/app.tsx";
import { BottomBar, IconButton, Txt } from "../kit.tsx";
import { radius, useTheme } from "../theme.ts";

/** Two buttons side by side; one below the other, the main one first, when words are long or letters large. */
export function Ways({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap-reverse", gap: 10 }}>{children}</View>;
}
export const WAY = { flexGrow: 1, flexShrink: 1 } as const;
export const MAIN_WAY = { flexGrow: 1.5, flexShrink: 1 } as const;

export function Panel({ title, text, children, footer, onClose }: { title: string; text: string; children: ReactNode; footer?: ReactNode; onClose?: () => void }) {
  const { t } = useApp();
  const { c, scheme } = useTheme();
  return (
    <View style={{ borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: c.surface, boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.08)" : "0 -6px 22px -6px rgba(31,45,92,0.18)" }}>
      <BottomBar veil={false} style={{ paddingTop: 18, gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="headline">{title}</Txt>
            <Txt v="subhead" color={c.textSecondary} style={{ fontWeight: "400" }}>
              {text}
            </Txt>
          </View>
          {onClose ? <IconButton icon="close" label={t("common.close")} size={44} color={c.textTertiary} onPress={onClose} /> : null}
        </View>
        <Ways>{children}</Ways>
        {footer ? <View style={{ alignItems: "center" }}>{footer}</View> : null}
      </BottomBar>
    </View>
  );
}
