/** Bars of the text screen: what can be done with the text, and the voice while it reads. */
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ReactNode } from "react";
import type { Entity, EntityKind } from "../../lib/read/entities.ts";
import type { Speaker } from "../../native/speech.ts";
import { useApp } from "../../state/app.tsx";
import { useColumn } from "../column.tsx";
import { Surface } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { BAR_LABEL, Button, IconButton, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { isCjkText, onBrand, radius, touchTarget, useTheme } from "../theme.ts";

/** The bar itself, for what else has to stand in this place. */
export function Bar({ children }: { children: ReactNode }) {
  const { c, scheme, fx } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  return (
    <Surface
      style={{
        backgroundColor: c.surface,
        borderTopWidth: scheme === "dark" ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: c.border,
        boxShadow: fx.rise,
        paddingBottom: Math.max(insets.bottom, 8),
        paddingTop: 6,
        paddingHorizontal: 8 + side,
        flexDirection: "row",
        alignItems: "center",
        minHeight: 64,
      }}
    >
      {children}
    </Surface>
  );
}

export interface BarAction {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

/** Small actions on the left, the one people come for on the right. */
export function ReadBar({ actions, main }: { actions: readonly BarAction[]; main: BarAction }) {
  const { c } = useTheme();
  return (
    <Bar>
      <View style={{ flexDirection: "row", flex: 1 }}>
        {actions.map((a) => (
          <Press
            key={a.label}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            accessibilityState={{ disabled: Boolean(a.disabled) }}
            disabled={a.disabled}
            onPress={a.onPress}
            ripple={false}
            scaleOnAndroid
            style={{ flex: 1, minHeight: touchTarget, maxWidth: 76, alignItems: "center", justifyContent: "center", gap: 3, opacity: a.disabled ? 0.36 : 1 }}
          >
            <Icon name={a.icon} size={23} color={c.text} />
            <Txt v="caption" lines={1} color={c.textSecondary} maxScale={BAR_LABEL} fit style={{ fontSize: 11.5, lineHeight: isCjkText() ? 16 : 14, letterSpacing: 0 }}>
              {a.label}
            </Txt>
          </Press>
        ))}
      </View>
      <Button size="md" icon={main.icon} title={main.label} onPress={main.onPress} disabled={main.disabled} style={{ marginLeft: 6, marginRight: 6, paddingHorizontal: 18, minWidth: 128 }} />
    </Bar>
  );
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export function SpeakBar({ speaker, count, rate, onRate }: { speaker: Speaker; count: number; rate: number; onRate: (r: number) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const on = speaker.state === "on";
  const to = SPEEDS[(SPEEDS.indexOf(rate as (typeof SPEEDS)[number]) + 1) % SPEEDS.length] ?? 1;
  return (
    <Bar>
      <Press accessibilityRole="button" accessibilityLabel={t("rd.say.speed", { rate: `${rate}×` })} onPress={() => onRate(to)} hitSlop={6} style={{ minWidth: 60, height: 40, borderRadius: 20, backgroundColor: c.bgSecondary, alignItems: "center", justifyContent: "center", marginLeft: 6, overflow: "hidden" }}>
        <Txt v="subhead" weight="600" tabular>
          {`${rate}×`}
        </Txt>
      </Press>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
        <IconButton icon="chevronBack" label={t("rd.say.prev")} size={48} disabled={speaker.at === 0} onPress={() => speaker.start(speaker.at - 1)} />
        <Press
          accessibilityRole="button"
          accessibilityLabel={t(on ? "rd.say.pause" : "rd.say.play")}
          onPress={() => (on ? speaker.pause() : speaker.start(speaker.at))}
          ripple={false}
          scaleOnAndroid
          style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name={on ? "pause" : "play"} size={28} color={onBrand} filled />
        </Press>
        <IconButton icon="chevron" label={t("rd.say.next")} size={48} disabled={speaker.at >= count - 1} onPress={() => speaker.start(speaker.at + 1)} />
      </View>
      <View style={{ minWidth: 60, alignItems: "flex-end", marginRight: 2 }}>
        <IconButton icon="close" label={t("rd.say.stop")} size={48} color={c.textSecondary} onPress={speaker.stop} />
      </View>
    </Bar>
  );
}

const ICONS: Record<EntityKind, IconName> = { phone: "phone", email: "mail", link: "link", address: "location", parcel: "packet", date: "calendar" };

/** One thing from the text that can be used right away. */
export function EntityChip({ entity, onPress }: { entity: Entity; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const text = entity.text.replace(/\s+/g, " ");
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={t(`rd.do.${entity.kind}`, { text })}
      onPress={onPress}
      hitSlop={{ top: 5, bottom: 5 }}
      style={{ height: 36, maxWidth: 230, borderRadius: radius.full, backgroundColor: c.primarySubtle, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 10, paddingRight: 13, overflow: "hidden" }}
    >
      <Icon name={ICONS[entity.kind]} size={17} color={c.primaryText} />
      <Txt v="subhead" lines={1} color={c.primaryText} tabular style={{ flexShrink: 1 }}>
        {text}
      </Txt>
    </Press>
  );
}
