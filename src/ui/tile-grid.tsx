/** Things to choose from as coloured tiles, four in a row: kinds of documents, ways to scan. */
import type { DocumentType } from "@freedomscan/schema";
import type { HueName } from "@freedomscan/ui/tokens";
import { View } from "react-native";
import { useApp } from "../state/app.tsx";
import { HueTile } from "./art.tsx";
import { docTypeHue, docTypeIcon } from "./glyphs.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { radius, useTheme } from "./theme.ts";

const COLUMNS = 4;

export interface Tile<T extends string> {
  value: T;
  label: string;
  icon: IconName;
  hue: HueName;
  /** How many there are of it. */
  count?: number;
}

/** `value`: the chosen one, or a list where several can be chosen (`onPick` adds and takes away). */
export function TileGrid<T extends string>({ tiles, value, onPick }: { tiles: readonly Tile<T>[]; value?: T | readonly T[] | null; onPick: (value: T) => void }) {
  const { i18n } = useApp();
  const { c } = useTheme();
  const rows: Tile<T>[][] = [];
  for (let i = 0; i < tiles.length; i += COLUMNS) rows.push(tiles.slice(i, i + COLUMNS));
  return (
    <View style={{ gap: 4 }}>
      {rows.map((row) => (
        <View key={row.map((x) => x.value).join()} style={{ flexDirection: "row" }}>
          {row.map((x) => {
            const several = Array.isArray(value);
            const on = several ? value.includes(x.value) : x.value === value;
            return (
              <Press ground={on ? "surface" : undefined}
                key={x.value}
                accessibilityRole={several ? "checkbox" : "button"}
                accessibilityLabel={x.count === undefined ? x.label : `${x.label}, ${x.count}`}
                accessibilityState={several ? { checked: on } : { selected: on }}
                onPress={() => onPick(x.value)}
                ripple={false}
                scaleOnAndroid
                style={{ flex: 1, alignItems: "center", gap: 7, paddingVertical: 9, borderRadius: radius.lg, backgroundColor: on ? c.primarySubtle : "transparent" }}
              >
                <View>
                  <HueTile icon={x.icon} hue={x.hue} size={42} />
                  {several && on ? (
                    <View style={{ position: "absolute", right: -7, top: -6, borderRadius: 11, borderWidth: 2, borderColor: c.elevated, backgroundColor: c.chosen }}>
                      <Icon name="check" size={16} color={c.onChosen} />
                    </View>
                  ) : null}
                </View>
                <View style={{ alignItems: "center" }}>
                  <Txt v="label" center lines={2} color={on ? c.primaryText : c.text} style={{ fontSize: 12.5, letterSpacing: 0 }} weight={on ? "600" : "500"}>
                    {x.label}
                  </Txt>
                  {x.count === undefined ? null : (
                    <Txt v="label" center color={c.textTertiary} tabular style={{ fontWeight: "400" }}>
                      {i18n.number(x.count)}
                    </Txt>
                  )}
                </View>
              </Press>
            );
          })}
          {row.length < COLUMNS ? <View style={{ flex: COLUMNS - row.length }} /> : null}
        </View>
      ))}
    </View>
  );
}

/** Kinds of documents: to choose one, or (with `counts`) to look through what there is. */
export function TypeGrid({ types, value, counts, onPick }: { types: readonly DocumentType[]; value?: DocumentType | readonly DocumentType[] | null; counts?: ReadonlyMap<DocumentType, number>; onPick: (type: DocumentType) => void }) {
  const { i18n } = useApp();
  return <TileGrid tiles={types.map((ty) => ({ value: ty, label: i18n.docType(ty), icon: docTypeIcon(ty), hue: docTypeHue(ty), count: counts?.get(ty) }))} value={value} onPick={onPick} />;
}
