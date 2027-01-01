/** A slim card about something that waits: in the row on the home screen, and on the document it is about. */
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { Icon } from "./icons.tsx";
import { Button, IconButton, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { radius, useTheme } from "./theme.ts";

/** `wide`: the only one, it takes the whole row. */
export function Notice({
  art,
  title,
  body,
  tone,
  wide,
  action,
  onPress,
  onClose,
  closeLabel,
}: {
  art: ReactNode;
  title: string;
  body: string;
  tone?: string;
  wide: boolean;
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
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 60, borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.sm, paddingLeft: 12, paddingRight: onClose ? 6 : 16, ...(wide ? { flex: 1 } : { maxWidth: 330 }), overflow: "hidden" }}
    >
      {art}
      <View style={wide ? { flex: 1 } : { flexShrink: 1 }}>
        <Txt v="subhead" weight="600" lines={2}>
          {title}
        </Txt>
        <Txt v="label" color={tone ?? c.textSecondary} lines={1} style={{ fontWeight: tone ? "600" : "400" }}>
          {body}
        </Txt>
      </View>
      {/* The whole card does the same: large type needs the room of the button. */}
      {action && fontScale > 1.15 ? <Icon name="chevron" size={20} color={c.textTertiary} /> : action ? <Button size="sm" kind="tonal" title={action.label} onPress={action.onPress} style={{ minHeight: 34, minWidth: 0, borderRadius: 17 }} /> : null}
      {onClose ? <IconButton icon="close" size={32} label={closeLabel ?? "Close"} color={c.textTertiary} onPress={onClose} /> : null}
    </Press>
  );
}
