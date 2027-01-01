/** First page of a tool that needs a picture: what it does as a drawing and one line, where the picture comes from. */
import type { ReactNode } from "react";
import { View } from "react-native";
import { Panel, Scene } from "../art.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import { ToolScreen } from "../tool.tsx";

export interface Way {
  icon: IconName;
  label: string;
  onPress: () => void;
  busy?: boolean;
}

export function ToolStart({ title, scene, headline, line, main, ways, children }: { title: string; scene: Parameters<typeof Scene>[0]["name"]; headline: string; line?: string; main: Way; ways?: readonly Way[]; children?: ReactNode }) {
  const { c, shadow } = useTheme();
  return (
    <ToolScreen title={title} bar={<Button kind="hero" icon={main.icon} title={main.label} loading={main.busy} onPress={main.onPress} />}>
      <Panel style={{ overflow: "hidden", alignItems: "center", paddingBottom: 22, gap: 6 }}>
        <Scene name={scene} width={270} style={{ marginTop: 12 }} />
        <Txt v="title" center header style={{ paddingHorizontal: 20 }}>
          {headline}
        </Txt>
        {line ? (
          <Txt v="callout" color={c.textSecondary} center style={{ paddingHorizontal: 24 }}>
            {line}
          </Txt>
        ) : null}
      </Panel>
      {ways?.length ? (
        <View style={{ flexDirection: "row", gap: 12 }}>
          {ways.map((w) => (
            <Press ground="surface" key={w.label} accessibilityRole="button" accessibilityLabel={w.label} accessibilityState={{ busy: Boolean(w.busy) }} disabled={w.busy} onPress={w.onPress} style={{ flex: 1, minHeight: 84, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 8, opacity: w.busy ? 0.5 : 1 }}>
              <Icon name={w.icon} size={24} color={c.primary} />
              <Txt v="subhead" weight="600" center>
                {w.label}
              </Txt>
            </Press>
          ))}
        </View>
      ) : null}
      {children}
    </ToolScreen>
  );
}
