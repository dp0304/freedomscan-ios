/** A month to pick a day from, with quick steps by year: expiry dates are often years away. */
import { useState } from "react";
import { View } from "react-native";
import { isoDate, parseIsoDate } from "../lib/time.ts";
import { useApp } from "../state/app.tsx";
import { IconButton, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { useTheme } from "./theme.ts";

/**
 * The days of every month take the same room, whether they are four weeks or six. With a height of its own for each month
 * the sheet grew and shrank, and the arrow to the next month was not under the finger any more.
 */
const DAYS_H = 6 * 44;

/** `min`: days before it cannot be chosen. */
export function Calendar({ value, onChange, min }: { value: string | null; onChange: (iso: string) => void; min?: string }) {
  const { i18n, locale } = useApp();
  const { c } = useTheme();
  const today = isoDate(new Date());
  const [month, setMonth] = useState(() => {
    const d = (value ? parseIsoDate(value) : null) ?? new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const step = (months: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + months, 1));
  const monday = locale === "zh-Hans";
  const lead = (month.getDay() - (monday ? 1 : 0) + 7) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  // 2023-01-01 was a Sunday.
  const names = Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + i + (monday ? 1 : 0)).toLocaleDateString(locale, { weekday: "narrow" }));
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <IconButton icon="yearBack" label={String(month.getFullYear() - 1)} onPress={() => step(-12)} color={c.textTertiary} />
        <IconButton icon="left" label={i18n.month(isoDate(new Date(month.getFullYear(), month.getMonth() - 1, 1)))} onPress={() => step(-1)} />
        <Txt v="headline" center tabular style={{ flex: 1 }}>
          {i18n.month(isoDate(month))}
        </Txt>
        <IconButton icon="right" label={i18n.month(isoDate(new Date(month.getFullYear(), month.getMonth() + 1, 1)))} onPress={() => step(1)} />
        <IconButton icon="yearOn" label={String(month.getFullYear() + 1)} onPress={() => step(12)} color={c.textTertiary} />
      </View>
      <View style={{ flexDirection: "row" }}>
        {names.map((n, i) => (
          <Txt key={i} v="caption" center color={c.textTertiary} style={{ flex: 1 }}>
            {n}
          </Txt>
        ))}
      </View>
      <View style={{ height: DAYS_H }}>
        {weeks.map((w, i) => (
          <View key={i} style={{ flex: 1, flexDirection: "row" }}>
            {w.map((d, j) => {
              if (d === null) return <View key={j} style={{ flex: 1 }} />;
              const iso = isoDate(new Date(month.getFullYear(), month.getMonth(), d));
              const on = iso === value;
              const past = min !== undefined && iso < min;
              return (
                <Press
                  key={j}
                  accessibilityRole="button"
                  accessibilityLabel={i18n.date(iso)}
                  accessibilityState={{ selected: on, disabled: past }}
                  disabled={past}
                  onPress={() => onChange(iso)}
                  ripple="borderless"
                  style={{ flex: 1, alignItems: "center", justifyContent: "center", opacity: past ? 0.4 : 1 }}
                >
                  <View collapsable={false} style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.primary : "transparent", boxShadow: !on && iso === today ? `0 0 0 1.5px ${c.primary}` : undefined }}>
                    <Txt v="callout" tabular color={on ? c.onPrimary : past ? c.textTertiary : iso === today ? c.primaryText : c.text} weight={on || iso === today ? "600" : "400"}>
                      {String(d)}
                    </Txt>
                  </View>
                </Press>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}
