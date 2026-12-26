/** First line of a white card: coloured tile, what the card holds, something small on the right. */
import type { HueName } from "@freedomscan/ui/tokens";
import type { ReactNode } from "react";
import { View } from "react-native";
import { HueTile } from "../art.tsx";
import type { IconName } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { useTheme } from "../theme.ts";

export function CardHead({ icon, hue, title, note, right }: { icon: IconName; hue: HueName; title: string; note?: string; right?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 30 }}>
      <HueTile icon={icon} hue={hue} size={28} />
      <Txt v="headline" header style={{ flex: 1 }}>
        {title}
      </Txt>
      {note ? (
        <Txt v="footnote" color={c.textTertiary} tabular>
          {note}
        </Txt>
      ) : null}
      {right}
    </View>
  );
}
