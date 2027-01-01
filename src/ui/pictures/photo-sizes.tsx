/** All ID photo sizes with a search by country and purpose; each drawn in its own proportions. */
import { countryName, idPhotoSpecName } from "@freedomscan/i18n";
import type { IdPhotoSpec } from "@freedomscan/schema";
import { useMemo, useState, type ReactElement } from "react";
import { SectionList, View } from "react-native";
import Svg, { Ellipse, Path, Rect } from "react-native-svg";
import { idPhotoSpecs, matchesSearch, officialLines, headRange, ownSpec, parseOwn, type OwnSize } from "../../lib/pictures/id-photo.ts";
import { deviceCountry } from "../../native/country.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { useColumn } from "../column.tsx";
import { Icon } from "../icons.tsx";
import { Button, SearchField, Segmented, Sheet, TextField, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { pageInset, radius, SEAM, useTheme } from "../theme.ts";

/** Print sizes this app adds; all others have their names in @freedomscan/i18n. */
const OURS = new Set(["own", "tw-1inch", "tw-2inch", "tw-2inch-half", "cn-1small", "cn-1large", "cn-2small"]);

/** "美國護照", "一吋"; `full` always says the country. */
export function useSpecWords(): { name: (s: IdPhotoSpec) => string; full: (s: IdPhotoSpec) => string; country: (c: string) => string; size: (s: IdPhotoSpec) => string } {
  const { t, locale } = useApp();
  const country = (c: string) => countryName(c, locale);
  const name = (s: IdPhotoSpec) => (OURS.has(s.id) ? t(`pi.idp.n.${s.id}` as "pi.idp.n.own") : idPhotoSpecName(s, locale));
  return {
    name,
    country,
    full: (s) => (s.country === "" || !OURS.has(s.id) ? name(s) : t("pi.idp.full", { country: country(s.country), name: name(s) })),
    size: (s) => (s.id === "own" && s.pixels ? `${s.pixels.width} × ${s.pixels.height} px` : `${s.widthMm} × ${s.heightMm} mm`),
  };
}

/** Remembers the last size, also one's own. */
export function usePhotoSpec(): { spec: IdPhotoSpec; setSpec: (s: IdPhotoSpec) => void; own: OwnSize | null; setOwn: (o: OwnSize) => void; all: IdPhotoSpec[] } {
  const { profile } = useApp();
  const all = useMemo(() => idPhotoSpecs({ country: deviceCountry(), edition: profile.edition === "cn" ? "cn" : "intl" }), [profile.edition]);
  const [id, setId] = usePref<string>("idphoto.size", "");
  const [saved, setSaved] = usePref<string>("idphoto.own", "");
  const own = parseOwn(saved);
  const spec = (id === "own" && own ? ownSpec(own) : all.find((s) => s.id === id)) ?? (all[0] as IdPhotoSpec);
  return {
    spec,
    own,
    all,
    setSpec: (s) => setId(s.id),
    setOwn: (o) => {
      setSaved(JSON.stringify(o));
      setId("own");
    },
  };
}

/** The photo in small: paper in its true shape, a head where the rules want it. */
export function SizeDrawing({ spec, height, on }: { spec: IdPhotoSpec; height: number; on?: boolean }) {
  const { c } = useTheme();
  const w = Math.min((height * spec.widthMm) / spec.heightMm, height * 1.2);
  const l = officialLines(spec);
  const r = headRange(spec);
  const headH = ((r.min + r.max) / 2) * height;
  const ry = headH / 2;
  const rx = ry * 0.74;
  const cy = l.crown * height + ry;
  const fill = on ? c.primary : c.textTertiary;
  return (
    <Svg width={w} height={height}>
      <Rect x={0.5} y={0.5} width={w - 1} height={height - 1} rx={2.5} fill={on ? c.primarySubtle : c.bg} stroke={on ? c.primary : c.borderStrong} strokeWidth={1} />
      <Ellipse cx={w / 2} cy={cy} rx={rx * 0.86} ry={ry * 0.92} fill={fill} opacity={on ? 0.9 : 0.55} />
      <Path d={`M${w * 0.1} ${height - 1}C${w * 0.12} ${height * 0.86} ${w * 0.3} ${height * 0.84} ${w / 2} ${height * 0.84}C${w * 0.7} ${height * 0.84} ${w * 0.88} ${height * 0.86} ${w * 0.9} ${height - 1}Z`} fill={fill} opacity={on ? 0.9 : 0.55} />
    </Svg>
  );
}

export function PhotoSizes({ value, all, own, onPick, onOwn, bottom, header }: { value: string; all: readonly IdPhotoSpec[]; own: OwnSize | null; onPick: (s: IdPhotoSpec) => void; onOwn: (o: OwnSize) => void; /** Room for a bar that lies over the list. */ bottom: number; header?: ReactElement }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const words = useSpecWords();
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState(false);
  const sections = useMemo(() => {
    const found = all.filter((s) => matchesSearch(query, [words.name(s), words.country(s.country), s.name, s.country, `${s.widthMm}x${s.heightMm}`, `${s.widthMm}×${s.heightMm}`, s.id]));
    const by = new Map<string, IdPhotoSpec[]>();
    for (const s of found) by.set(s.country, [...(by.get(s.country) ?? []), s]);
    return [...by].map(([country, data]) => ({ country, data }));
  }, [query, all]);
  const row = (s: IdPhotoSpec, first: boolean, last: boolean, onPress: () => void, detail: string) => {
    const on = s.id === value;
    return (
      <Press ground="surface"
        key={s.id}
        accessibilityRole="radio"
        accessibilityLabel={`${words.full(s)}, ${detail}`}
        accessibilityState={{ checked: on }}
        onPress={onPress}
        feedback="highlight"
        style={{ marginHorizontal: pageInset, marginTop: first ? 0 : SEAM, backgroundColor: c.surface, minHeight: 68, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 14, borderTopLeftRadius: first ? radius.card : 0, borderTopRightRadius: first ? radius.card : 0, borderBottomLeftRadius: last ? radius.card : 0, borderBottomRightRadius: last ? radius.card : 0 }}
      >
        <View style={{ width: 44, alignItems: "center" }}>
          <SizeDrawing spec={s} height={44} on={on} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt v="body" lines={1} color={on ? c.primaryText : c.text} weight={on ? "600" : "500"}>
            {words.name(s)}
          </Txt>
          <Txt v="footnote" lines={1} color={c.textSecondary} tabular>
            {detail}
          </Txt>
        </View>
        {on ? <Icon name="check" size={22} color={c.primary} /> : null}
      </Press>
    );
  };
  return (
    <>
      <SectionList
        sections={sections}
        keyExtractor={(s) => s.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        stickySectionHeadersEnabled={false}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: side, paddingBottom: bottom + 16 }}
        ListHeaderComponent={
          <>
            {header}
            <View style={{ paddingHorizontal: pageInset, paddingTop: 6, paddingBottom: 4 }}>
              <SearchField value={query} onChangeText={setQuery} placeholder={t("pi.idp.search")} label={t("pi.idp.search")} />
            </View>
            {query ? null : <View style={{ paddingTop: 10 }}>{row(own ? ownSpec(own) : { ...ownSpec({ unit: "mm", width: 35, height: 45, maxKb: 0 }) }, true, true, () => setAsking(true), own ? `${own.width} × ${own.height} ${own.unit}${own.maxKb ? ` · ≤ ${own.maxKb} KB` : ""}` : t("pi.idp.own.d"))}</View>}
          </>
        }
        renderSectionHeader={({ section }) => (
          <Txt v="headline" header style={{ paddingHorizontal: pageInset + 2, paddingTop: 20, paddingBottom: 10 }}>
            {words.country(section.country)}
          </Txt>
        )}
        renderItem={({ item, index, section }) => row(item, index === 0, index === section.data.length - 1, () => onPick(item), item.pixels ? `${words.size(item)} · ${item.pixels.width} × ${item.pixels.height} px` : words.size(item))}
        ListEmptyComponent={
          <View style={{ alignItems: "center", gap: 12, paddingTop: 40, paddingHorizontal: 32 }}>
            <Txt v="callout" color={c.textSecondary} center>
              {t("pi.idp.none")}
            </Txt>
            <Button kind="tonal" title={t("pi.idp.n.own")} onPress={() => setAsking(true)} />
          </View>
        }
      />
      <OwnSizeSheet visible={asking} initial={own} onClose={() => setAsking(false)} onSave={onOwn} />
    </>
  );
}

function OwnSizeSheet({ visible, initial, onClose, onSave }: { visible: boolean; initial: OwnSize | null; onClose: () => void; onSave: (o: OwnSize) => void }) {
  const { t } = useApp();
  const [unit, setUnit] = useState<OwnSize["unit"]>(initial?.unit ?? "px");
  const [w, setW] = useState(initial ? String(initial.width) : "");
  const [h, setH] = useState(initial ? String(initial.height) : "");
  const [kb, setKb] = useState(initial?.maxKb ? String(initial.maxKb) : "");
  const num = (v: string) => Number(v.replace(",", "."));
  const next = parseOwn(JSON.stringify({ unit, width: num(w), height: num(h), maxKb: num(kb || "0") }));
  return (
    <Sheet visible={visible} onClose={onClose} title={t("pi.idp.n.own")} closeLabel={t("common.close")}>
      <View style={{ gap: 16, paddingBottom: 8 }}>
        <Segmented
          options={[
            { value: "px", label: t("pi.idp.px") },
            { value: "mm", label: t("pi.idp.mm") },
          ]}
          value={unit}
          onChange={setUnit}
        />
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1 }}>
            <TextField label={t("pi.idp.width")} value={w} onChangeText={setW} keyboardType="decimal-pad" placeholder={unit === "px" ? "413" : "35"} />
          </View>
          <View style={{ flex: 1 }}>
            <TextField label={t("pi.idp.height")} value={h} onChangeText={setH} keyboardType="decimal-pad" placeholder={unit === "px" ? "531" : "45"} />
          </View>
        </View>
        <TextField label={t("pi.idp.kb")} value={kb} onChangeText={setKb} keyboardType="number-pad" placeholder={t("pi.idp.kb.any")} />
        <Button
          title={t("common.done")}
          disabled={!next}
          onPress={() => {
            if (!next) return;
            onSave(next);
            onClose();
          }}
        />
      </View>
    </Sheet>
  );
}
