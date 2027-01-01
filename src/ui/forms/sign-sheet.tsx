/** Signing on the line of a form: the signatures kept on this phone, or a new one. Nothing is signed without this. */
import { Image } from "expo-image";
import { View } from "react-native";
import { inkUri, useInk, type InkItem } from "../../native/ink-store.ts";
import { useApp } from "../../state/app.tsx";
import { MenuList, Sheet } from "../kit.tsx";
import { Press } from "../press.tsx";
import { useTheme } from "../theme.ts";

export function SignSheet({ visible, signed, tint, onClose, onUse, onDraw, onPhoto, onRemove }: { visible: boolean; signed: boolean; tint: string; onClose: () => void; onUse: (i: InkItem) => void; onDraw: () => void; onPhoto: () => void; onRemove: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const items = useInk("signature");
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ff.sign.title")} closeLabel={t("common.close")}>
      {items.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingBottom: 12 }}>
          {items.slice(0, 6).map((i, n) => (
            <Press ground="surface" key={i.id} accessibilityRole="button" accessibilityLabel={t("ed.sign.saved", { n: n + 1 })} onPress={() => onUse(i)} style={{ width: 142, height: 76, borderRadius: 14, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: c.border, padding: 10, overflow: "hidden" }}>
              <Image cachePolicy="memory" source={{ uri: inkUri(i) }} style={{ flex: 1 }} contentFit="contain" tintColor={tint} />
            </Press>
          ))}
        </View>
      ) : null}
      <MenuList
        items={[
          { icon: "sign", label: t("ed.sign.draw"), onPress: onDraw },
          { icon: "camera", label: t("ed.sign.photo"), onPress: onPhoto },
          ...(signed ? [{ icon: "trash" as const, label: t("ff.sign.take"), onPress: onRemove }] : []),
        ]}
      />
    </Sheet>
  );
}
