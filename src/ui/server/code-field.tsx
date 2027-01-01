/** Boxes for a code that came by mail or message. One field lies over them, so pasting and the keyboard's own suggestion work. */
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { CODE_LENGTH, digitsOf } from "../../lib/server/code.ts";
import { Surface, Text, TextInput } from "../ground.tsx";
import { duration } from "../motion.ts";
import { isIOS, radius, textStyle, useTheme } from "../theme.ts";

export function CodeField({ value, onChange, onDone, wrong, busy, label }: { value: string; onChange: (v: string) => void; /** All digits are there. */ onDone: (code: string) => void; wrong?: boolean; /** The code is being looked at. */ busy?: boolean; label: string }) {
  const { c } = useTheme();
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInputInstance>(null);
  // After the page has come in.
  useEffect(() => {
    const id = setTimeout(() => input.current?.focus(), duration.panel + 50);
    return () => clearTimeout(id);
  }, []);
  return (
    <View style={{ height: 58, alignSelf: "center", width: "100%", maxWidth: 340 }}>
      <View style={{ flex: 1, flexDirection: "row", gap: 8, opacity: busy ? 0.55 : 1 }} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {Array.from({ length: CODE_LENGTH }, (_, i) => {
          const here = focused && !busy && i === Math.min(value.length, CODE_LENGTH - 1);
          return (
            <Surface key={i} style={{ flex: 1, borderRadius: radius.md, borderWidth: here ? 2 : 1, borderColor: wrong ? c.danger : here ? c.primary : c.borderControl, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
              <Text maxFontSizeMultiplier={1.25} style={[textStyle("title"), { color: c.text, fontSize: 25, lineHeight: 32, fontWeight: "600", fontVariant: ["tabular-nums"] }]}>
                {value[i] ?? ""}
              </Text>
            </Surface>
          );
        })}
      </View>
      <TextInput
        ref={input}
        value={value}
        onChangeText={(typed) => {
          // The keyboard stays: a field that can't be edited for a moment would close it.
          if (busy) return;
          const v = digitsOf(typed);
          onChange(v);
          if (v.length === CODE_LENGTH && v !== value) onDone(v);
        }}
        accessibilityLabel={label}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete={isIOS ? "one-time-code" : "sms-otp"}
        caretHidden
        contextMenuHidden={false}
        selectionColor="transparent"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        // Not quite invisible: iOS gives no touches to a view without any opacity.
        style={[StyleSheet.absoluteFill, { opacity: 0.02, color: "transparent", fontSize: 25, letterSpacing: 30, paddingHorizontal: 18 }]}
      />
    </View>
  );
}
