/** A slim card about something that waits, on the document it is about. */
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { Icon } from "./icons.tsx";
import { Button, IconButton, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { radius, useTheme } from "./theme.ts";

export function Notice({
  art,
  title,
  body,
  action,
  onPress,
  onClose,
  closeLabel,
}: {
  art: ReactNode;
  title: string;
  body: string;
  action?: { label: string; onPress: () => void };
  onPress?: () => void;
  onClose?: () => void;
  closeLabel?: string;
}) {
  const { c, shadow } = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <Press ground="surface"
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`${title}, ${body}`}
      onPress={onPress}
      disabled={!onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 60, borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.sm, paddingLeft: 12, paddingRight: onClose ? 6 : 16, flex: 1, overflow: "hidden" }}
    >
      {art}
      <View style={{ flex: 1 }}>
        <Txt v="subhead" weight="600" lines={2}>
          {title}
        </Txt>
        <Txt v="label" color={c.textSecondary} lines={1} style={{ fontWeight: "400" }}>
          {body}
        </Txt>
      </View>
      {/* The whole card does the same: large type needs the room of the button. */}
      {action && fontScale > 1.15 ? <Icon name="chevron" size={20} color={c.textTertiary} /> : action ? <Button size="sm" kind="tonal" title={action.label} onPress={action.onPress} style={{ minHeight: 34, minWidth: 0, borderRadius: 17 }} /> : null}
      {onClose ? <IconButton icon="close" size={32} label={closeLabel ?? "Close"} color={c.textTertiary} onPress={onClose} /> : null}
    </Press>
  );
}
