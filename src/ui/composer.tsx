/** The line at the bottom of a conversation: write, send, stop. Grows with the text. */
import { useState, type ReactNode } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "../state/app.tsx";
import { useColumn } from "./column.tsx";
import { Icon } from "./icons.tsx";
import { useGrowing } from "./growing.ts";
import { useKeyboardHeight } from "./kit.tsx";
import { Press } from "./press.tsx";
import { onBrand, pageInset, textStyle, useTheme } from "./theme.ts";

export function Composer({ placeholder, busy, disabled, onSend, onStop, children, sendLabel }: { placeholder: string; busy?: boolean; disabled?: boolean; onSend: (text: string) => void; onStop?: () => void; /** Above the line: suggestions. */ children?: ReactNode; sendLabel?: string }) {
  const { t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const keyboard = useKeyboardHeight();
  const [text, setText] = useState("");
  const lines = useGrowing(0, 128);
  const ready = text.trim().length > 0 && !disabled;
  const send = () => {
    if (!ready || busy) return;
    onSend(text.trim());
    setText("");
  };
  return (
    <View style={{ backgroundColor: c.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 10, paddingBottom: keyboard > 0 ? keyboard + 10 : Math.max(insets.bottom, 10) + 6, paddingHorizontal: side, gap: 10 }}>
      {children}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: pageInset }}>
        <View style={{ flex: 1, minHeight: 46, borderRadius: 23, backgroundColor: c.surface, borderWidth: 1, borderColor: c.borderControl, justifyContent: "center", paddingHorizontal: 18 }}>
          <TextInput
            value={text}
            onChangeText={setText}
            editable={!disabled}
            multiline
            onContentSizeChange={lines.onContentSizeChange}
            placeholder={placeholder}
            placeholderTextColor={c.textTertiary}
            accessibilityLabel={placeholder}
            selectionColor={c.primary}
            cursorColor={c.primary}
            style={[textStyle("body"), { color: c.text, lineHeight: undefined, ...lines.height, paddingTop: 10, paddingBottom: 10, paddingHorizontal: 0, textAlignVertical: "center" }]}
          />
        </View>
        <Press
          accessibilityRole="button"
          accessibilityLabel={busy ? t("aix.stop") : (sendLabel ?? t("aix.ask.send"))}
          accessibilityState={{ disabled: !busy && !ready }}
          disabled={!busy && !ready}
          onPress={busy ? onStop : send}
          ripple={false}
          scaleOnAndroid
          style={{ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: busy ? c.text : ready ? c.primary : c.bgSecondary }}
        >
          <Icon name={busy ? "stop" : "send"} size={22} color={busy ? c.bg : ready ? onBrand : c.textTertiary} filled />
        </Press>
      </View>
    </View>
  );
}
