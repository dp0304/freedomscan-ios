/** One value of a data card: what it is, where it came from, and whether it is taken. */
import type { CardKey } from "@freedomscan/core";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import { isSensitiveKey } from "@freedomscan/core";
import { useApp } from "../../state/app.tsx";
import { Panel, SectionTitle } from "../art.tsx";
import { Icon } from "../icons.tsx";
import { IconButton, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { View } from "../ground.tsx";
import { useTheme } from "../theme.ts";
import { cardKeyName, cardValueText } from "./card-words.ts";

export function ValuePanel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  const { c } = useTheme();
  const rows = Children.toArray(children).filter(isValidElement);
  if (rows.length === 0) return null;
  return (
    <View>
      <SectionTitle title={title} right={right} />
      <Panel style={{ overflow: "hidden", paddingVertical: 2 }}>
        {rows.map((row, i) => (
          <Fragment key={row.key ?? i}>
            {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 16 }} /> : null}
            {row}
          </Fragment>
        ))}
      </Panel>
    </View>
  );
}

export function ValueRow({ name, value, note, warn, reveal, onReveal, taken, onTake, onEdit, onSource }: { name: CardKey; value: string; note?: string; /** It was not read well. */ warn?: boolean; reveal: boolean; onReveal: () => void; taken?: boolean; onTake?: () => void; onEdit: () => void; onSource?: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const label = t(cardKeyName(name));
  const secret = isSensitiveKey(name);
  const text = cardValueText(i18n, name, value, !secret || reveal);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 62, paddingLeft: onTake ? 4 : 16, paddingRight: 6, opacity: taken === false && !warn ? 0.62 : 1 }}>
      {onTake ? (
        <Press accessibilityRole="checkbox" accessibilityLabel={t("dc.include", { name: label })} accessibilityState={{ checked: Boolean(taken) }} onPress={onTake} ripple={false} scaleOnAndroid style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: taken ? c.chosen : "transparent", borderWidth: taken ? 0 : 2, borderColor: warn ? c.warning : c.borderControl }}>{taken ? <Icon name="check" size={16} color={c.onChosen} /> : null}</View>
        </Press>
      ) : null}
      <Press accessibilityRole="button" accessibilityLabel={[label, text, note].filter(Boolean).join(", ")} onPress={onEdit} feedback="highlight" style={{ flex: 1, justifyContent: "center", minHeight: 62, paddingVertical: 9, gap: 1 }}>
        <Txt v="footnote" color={c.textSecondary}>
          {label}
        </Txt>
        <Txt v="callout" tabular lines={4}>
          {text}
        </Txt>
        {warn && !taken ? (
          <Txt v="caption" color={c.warning}>
            {t("dc.check")}
          </Txt>
        ) : note ? (
          <Txt v="caption" color={c.textTertiary} lines={2}>
            {note}
          </Txt>
        ) : null}
      </Press>
      {secret ? <IconButton size={44} icon={reveal ? "eyeOff" : "eye"} label={t(reveal ? "dc.hide" : "dc.reveal")} color={c.textSecondary} onPress={onReveal} /> : null}
      {onSource ? <IconButton size={44} icon="chevron" label={t("dc.open")} color={c.textTertiary} onPress={onSource} /> : null}
    </View>
  );
}
