/** Rows of the settings screens: coloured tile, name, one line about it, value or switch. */
import type { HueName } from "@freedomscan/ui/tokens";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { HueTile, Panel, SectionTitle } from "./art.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Toggle, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { useTheme } from "./theme.ts";

/** White card with hairlines between its rows. */
export function SettingsPanel({ title, footer, children }: { title?: string; footer?: string; children: ReactNode }) {
  const { c } = useTheme();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View>
      {title ? <SectionTitle title={title} /> : null}
      <Panel style={{ overflow: "hidden", paddingVertical: 2 }}>
        {rows.map((row, i) => (
          <Fragment key={row.key ?? i}>
            {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 62 }} /> : null}
            {row}
          </Fragment>
        ))}
      </Panel>
      {footer ? (
        <Txt v="footnote" color={c.textTertiary} room={16} style={{ marginTop: 9, paddingHorizontal: 4 }}>
          {footer}
        </Txt>
      ) : null}
    </View>
  );
}

function Body({ icon, hue, label, desc, value, right, chevron, danger }: { icon: IconName; hue: HueName; label: string; desc?: string; value?: string; right?: ReactNode; chevron?: boolean; danger?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 13, minHeight: 58, paddingHorizontal: 16, paddingVertical: desc ? 10 : 6 }}>
      <HueTile icon={icon} hue={hue} size={33} />
      <View style={{ flex: 1, gap: 1 }}>
        <Txt v="callout" color={danger ? c.danger : c.text} lines={2}>
          {label}
        </Txt>
        {desc ? (
          <Txt v="footnote" color={c.textTertiary} room={value ? 9 : 13}>
            {desc}
          </Txt>
        ) : null}
      </View>
      {value ? (
        <Txt v="secondary" color={c.textTertiary} lines={1} style={{ maxWidth: "46%" }}>
          {value}
        </Txt>
      ) : null}
      {right}
      {chevron ? <Icon name="chevron" size={18} color={c.textTertiary} /> : null}
    </View>
  );
}

export function SettingRow({ onPress, disabled, chevron = true, ...rest }: { icon: IconName; hue: HueName; label: string; desc?: string; value?: string; right?: ReactNode; danger?: boolean; onPress?: () => void; disabled?: boolean; chevron?: boolean }) {
  if (!onPress) return <Body {...rest} />;
  return (
    <Press accessibilityRole="button" accessibilityLabel={[rest.label, rest.value, rest.desc].filter(Boolean).join(", ")} disabled={disabled} onPress={onPress} feedback="highlight" style={{ opacity: disabled ? 0.45 : 1 }}>
      <Body {...rest} chevron={chevron} />
    </Press>
  );
}

export function SettingToggle({ value, onChange, disabled, ...rest }: { icon: IconName; hue: HueName; label: string; desc?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <Body {...rest} right={<Toggle label={rest.label} value={value} onChange={onChange} disabled={disabled} />} />;
}
