/** From which language into which: one bar, a tap on either side changes it. */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { isReadable, tongueName, tongues, type Tongue } from "../../lib/translate/languages.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { useColumn } from "../column.tsx";
import { Surface, Text } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { IconButton, Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { pageInset, radius, textStyle, useTheme } from "../theme.ts";

export function TongueBar({
  from,
  detected,
  to,
  onFrom,
  onTo,
  onSwap,
}: {
  /** Chosen by hand; undefined: found out. */
  from: string | undefined;
  detected: string | undefined;
  to: string;
  onFrom: (code: string | undefined) => void;
  onTo: (code: string) => void;
  onSwap: () => void;
}) {
  const { t, locale } = useApp();
  const { c, shadow } = useTheme();
  const free = useColumn().side;
  const [open, setOpen] = useState<"from" | "to" | null>(null);
  const [recent, setRecent] = usePref<string>("translate.recent", "");
  const lately = recent.split(",").filter(Boolean);
  const source = from ?? detected;
  const left = source ? tongueName(source, locale) : t("tl.auto");
  const right = tongueName(to, locale);
  const all = tongues(locale);
  const rank = (l: Tongue): number => {
    const i = lately.indexOf(l.code);
    return i < 0 ? 99 : i;
  };
  const targets = [...all].sort((a, b) => rank(a) - rank(b));
  const choose = (code: string | undefined) => {
    const which = open;
    setOpen(null);
    if (which === "from") return onFrom(code);
    if (!code) return;
    setRecent([code, ...lately.filter((x) => x !== code)].slice(0, 4).join(","));
    onTo(code);
  };
  const side = (label: string, name: string, onPress: () => void) => (
    <Press accessibilityRole="button" accessibilityLabel={`${label}: ${name}`} onPress={onPress} style={{ flex: 1, height: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: 10, borderRadius: 24, overflow: "hidden" }}>
      {/* "Chinese (Simplified)" says nothing without its end: rather smaller than cut off. */}
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} maxFontSizeMultiplier={1.3} style={[textStyle("subhead"), { flexShrink: 1, color: c.text, fontWeight: "600" }]}>
        {name}
      </Text>
      <Icon name="chevronDown" size={18} color={c.textTertiary} />
    </Press>
  );
  return (
    <>
      <Surface style={{ marginHorizontal: pageInset + free, marginBottom: 10, height: 48, borderRadius: radius.full, backgroundColor: c.surface, boxShadow: shadow.xs, flexDirection: "row", alignItems: "center" }}>
        {side(t("tl.from"), left, () => setOpen("from"))}
        <IconButton icon="swapSides" label={t("tl.swap")} size={44} color={c.primary} disabled={!source} onPress={onSwap} />
        {side(t("tl.to"), right, () => setOpen("to"))}
      </Surface>
      <Sheet visible={open !== null} onClose={() => setOpen(null)} title={t(open === "from" ? "tl.from" : "tl.to")} closeLabel={t("common.close")}>
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 460, marginHorizontal: -20 }} contentContainerStyle={{ paddingBottom: 8 }} showsVerticalScrollIndicator={false}>
          {open === "from" ? <TongueRow name={t("tl.auto")} own={detected ? tongueName(detected, locale) : undefined} chosen={from === undefined} onPress={() => choose(undefined)} /> : null}
          {(open === "from" ? all.filter((l) => isReadable(l.code)) : targets).map((l) => (
            <TongueRow key={l.code} name={l.name} own={l.own === l.name ? undefined : l.own} chosen={open === "from" ? from === l.code : to === l.code} onPress={() => choose(l.code)} />
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}

function TongueRow({ name, own, chosen, onPress }: { name: string; own?: string; chosen: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="radio" accessibilityState={{ checked: chosen }} accessibilityLabel={own ? `${name}, ${own}` : name} onPress={onPress} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingHorizontal: 20 }}>
      <Txt v="callout" weight={chosen ? "600" : undefined} color={chosen ? c.primaryText : c.text}>
        {name}
      </Txt>
      {own ? (
        <Txt v="subhead" color={c.textTertiary} lines={1} style={{ flex: 1, fontWeight: "400" }}>
          {own}
        </Txt>
      ) : (
        <View style={{ flex: 1 }} />
      )}
      {chosen ? <Icon name="check" size={22} color={c.primary} /> : null}
    </Press>
  );
}
