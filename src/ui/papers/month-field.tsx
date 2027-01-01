/** A month of one's life, "2021-07" or only "2021": the year from a row, then the month. */
import { useEffect, useRef, useState } from "react";
import { ScrollView, View, type ScrollViewInstance } from "react-native";
import { monthOf, monthValue } from "../../lib/papers/form.ts";
import { useApp } from "../../state/app.tsx";
import { Icon } from "../icons.tsx";
import { Chip, Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";

const YEAR_W = 76;
/** A few years ahead, for a degree that is still going on. */
const AHEAD = 6;

export function MonthField({ label, value, onChange, present, ghost }: { label: string; value: string; onChange: (v: string) => void; /** Empty means "until now", said in the field. */ present?: boolean; ghost?: string }) {
  const { t, i18n, locale } = useApp();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const now = new Date().getFullYear();
  const at = monthOf(value);
  const [year, setYear] = useState(at?.year ?? now);
  const row = useRef<ScrollViewInstance>(null);
  const years = Array.from({ length: now + AHEAD - 1949 }, (_, i) => now + AHEAD - i);
  const said = at ? (at.month ? i18n.month(`${monthValue(at.year, at.month)}-01`) : String(at.year)) : value;
  const shown = said || (present ? t("aix.cv.month.present") : (ghost ?? t("aix.cv.month.none")));
  useEffect(() => {
    if (!open) return;
    const y = at?.year ?? now;
    setYear(y);
    const id = setTimeout(() => row.current?.scrollTo({ x: Math.max(0, (now + AHEAD - y - 1.6) * YEAR_W), animated: false }), 60);
    return () => clearTimeout(id);
  }, [open]);
  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
  };
  return (
    <View style={{ gap: 6, flex: 1 }}>
      <Txt v="subhead" lines={1}>
        {label}
      </Txt>
      <Press ground="surface" accessibilityRole="button" accessibilityLabel={`${label}, ${shown}`} onPress={() => setOpen(true)} style={{ minHeight: 50, borderRadius: radius.md, borderWidth: 1, borderColor: c.borderControl, backgroundColor: c.surface, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 6, overflow: "hidden" }}>
        <Txt v="body" lines={1} color={said || present ? c.text : c.textTertiary} style={{ flex: 1 }}>
          {shown}
        </Txt>
        <Icon name="chevronDown" size={18} color={c.textSecondary} />
      </Press>
      <Sheet visible={open} onClose={() => setOpen(false)} title={label} closeLabel={t("common.close")}>
        <View style={{ gap: 16, paddingBottom: 6 }}>
          <ScrollView keyboardShouldPersistTaps="handled" ref={row} horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
            {years.map((y) => (
              <Press key={y} accessibilityRole="radio" accessibilityLabel={String(y)} accessibilityState={{ checked: y === year }} onPress={() => setYear(y)} ripple="borderless" style={{ width: YEAR_W, height: 46, alignItems: "center", justifyContent: "center" }}>
                <View collapsable={false} style={{ minWidth: 62, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: y === year ? c.chosen : "transparent" }}>
                  <Txt v="headline" tabular color={y === year ? c.onChosen : c.text} weight={y === year ? "700" : "500"}>
                    {String(y)}
                  </Txt>
                </View>
              </Press>
            ))}
          </ScrollView>
          <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 8 }}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
              const on = at?.year === year && at.month === m;
              const name = new Date(2023, m - 1, 1).toLocaleDateString(locale, { month: "short" });
              return (
                <View key={m} style={{ width: "25%", paddingHorizontal: 4 }}>
                  <Press ground={on ? "surface" : undefined} accessibilityRole="radio" accessibilityLabel={`${name} ${year}`} accessibilityState={{ checked: on }} onPress={() => pick(monthValue(year, m))} style={{ height: 48, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.chosen : c.bgSecondary, overflow: "hidden" }}>
                    <Txt v="callout" color={on ? c.onChosen : c.text} weight={on ? "700" : "500"}>
                      {name}
                    </Txt>
                  </Press>
                </View>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 4 }}>
            {present ? <Chip label={t("aix.cv.month.present")} selected={!value} onPress={() => pick("")} /> : null}
            <Chip label={t("aix.cv.month.year")} selected={at?.year === year && at.month === null} onPress={() => pick(monthValue(year, null))} />
            {value && !present ? <Chip label={t("aix.cv.month.clear")} onPress={() => pick("")} /> : null}
          </View>
        </View>
      </Sheet>
    </View>
  );
}
