/** Signature or stamp for a letter: the ones kept on this phone, none, or a new one. */
import { Image } from "expo-image";
import { inkUri, useInk } from "../../native/ink-store.ts";
import { useApp } from "../../state/app.tsx";
import { Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { AddTile, OptionStrip, OptionTile } from "../pictures/studio.tsx";
import { useTheme } from "../theme.ts";

export function SignTab({ kind, value, onChange, onNew }: { kind: "sign" | "seal"; value: string | undefined; onChange: (id: string | undefined) => void; onNew: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const items = useInk(kind === "sign" ? "signature" : "stamp");
  const label = t(kind === "sign" ? "aix.cv.t.sign" : "aix.cv.t.seal");
  return (
    <OptionStrip>
      <AddTile icon="plus" label={t(kind === "sign" ? "aix.cv.sign.new" : "aix.cv.seal.new")} width={96} height={82} onPress={onNew} />
      {items.length > 0 ? (
        <OptionTile label={t("aix.cv.sign.none")} on={!value} onPress={() => onChange(undefined)} width={76} height={58}>
          <Icon name="close" size={22} color={c.textSecondary} />
        </OptionTile>
      ) : null}
      {items.map((i, n) => (
        <OptionTile key={i.id} label={`${label} ${i18n.number(n + 1)}`} on={value === i.id} onPress={() => onChange(i.id)} width={96} height={58}>
          {/* Ink is made for white paper. */}
          <Surface style={{ width: 88, height: 50, borderRadius: 8, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
            <Image source={{ uri: inkUri(i) }} contentFit="contain" style={{ width: 78, height: 42 }} />
          </Surface>
        </OptionTile>
      ))}
    </OptionStrip>
  );
}
