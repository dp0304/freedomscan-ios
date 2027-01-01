/** Shows something else for as long as a finger is on it. For who doesn't know that a finger on the page does the same. */
import { View } from "react-native";
import { Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { radius, useTheme } from "./theme.ts";

export function HoldPill({ on, onHold, title, held }: { on: boolean; onHold: (on: boolean) => void; title: string; /** While it is held: what is seen now. */ held: string }) {
  const { c, shadow } = useTheme();
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 12, alignItems: "center" }}>
      <Press ground="surface"
        accessibilityRole="togglebutton"
        accessibilityState={{ checked: on }}
        accessibilityLabel={held}
        onPressIn={() => onHold(true)}
        onPressOut={() => onHold(false)}
        ripple={false}
        style={{ minHeight: 40, paddingHorizontal: 16, borderRadius: radius.full, backgroundColor: c.elevated, boxShadow: shadow.md, flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        <Txt v="footnote" weight="600" color={on ? c.primaryText : c.text}>
          {on ? held : title}
        </Txt>
      </Press>
    </View>
  );
}
