/** Stamps on photos: what was filled in, the designs to choose from, and the form. */
import type { StampId } from "@freedomscan/studio/compose";
import { sampleContent, templateInfo, templatesIn } from "@freedomscan/studio/compose/registry";
import { Image } from "expo-image";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { FlatList } from "react-native";
import type { AppKey } from "../../lib/i18n/index.ts";
import { networkAllowed } from "../../lib/onboarding.ts";
import { pageLang, type PageLang } from "../../lib/pictures/lang.ts";
import { isRough, kilometres, type WhereState } from "../../lib/pictures/position.ts";
import { keepStamp, localTime, readStamp, stampOptions, stampValues, usualCorner, type StampCorner, type StampMemory } from "../../lib/pictures/stamp.ts";
import { engine } from "../../native/engine/index.ts";
import { useTile } from "../../native/tiles.ts";
import { useWhere } from "../../native/where.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { useColumn } from "../column.tsx";
import { Button, Chip, Segmented, Sheet, ToggleRow, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { View } from "../ground.tsx";
import { LIGHT_THEME, useTheme } from "../theme.ts";
import { SlotForm } from "./slot-form.tsx";
import { ValueSlider } from "./studio.tsx";

const DESIGNS = templatesIn("stamp").map((t) => t.id as StampId);
const isDesign = (v: unknown): v is StampId => DESIGNS.includes(v as StampId);

export interface StampKit {
  design: StampId;
  setDesign: (d: StampId) => void;
  memory: StampMemory;
  setMemory: (m: StampMemory) => void;
  gps: boolean;
  setGps: (on: boolean) => void;
  position: WhereState;
  /** The design shows a place or coordinates. */
  placed: boolean;
  lang: PageLang;
  /** For `compose.stamp` and `photo.stamp`. `here`: with the phone's position, for photos taken now. */
  options: (time: string, here: boolean) => ReturnType<typeof stampOptions>;
}

/** `live`: the camera is on, so the position may be looked up. */
export function useStampKit(live: boolean): StampKit {
  const { locale } = useApp();
  const [design, setDesign] = usePref<StampId>("stamp.design", "stamp-site", isDesign);
  const [saved, setSaved] = usePref<string>("stamp.fields", "");
  const [gps, setGps] = usePref<boolean>("stamp.gps", false);
  const memory = useMemo(() => readStamp(saved), [saved]);
  const placed = templateInfo(design).slots.some((s) => s.key === "place" || s.key === "coords");
  const position = useWhere(gps && live && placed);
  const lang = pageLang(locale);
  return {
    design,
    setDesign,
    memory,
    setMemory: (m) => setSaved(JSON.stringify(m)),
    gps,
    setGps,
    position,
    placed,
    lang,
    options: (time, here) => stampOptions(memory, design, { lang, time, where: here && position.state === "found" ? position.where : null }),
  };
}

/** What the button for the place says. */
export function placeWord(on: boolean, p: WhereState): AppKey {
  if (!on) return "pi.stamp.gps.on";
  if (p.state === "found") return isRough(p.where) ? "pi.stamp.gps.rough" : "pi.stamp.gps.found";
  return `pi.stamp.gps.${p.state === "off" ? "finding" : p.state}`;
}

/** The present minute; the stamp on the preview changes with it. */
export function useMinute(active: boolean): string {
  const [now, setNow] = useState(() => localTime(new Date()));
  useEffect(() => {
    if (!active) return;
    let id: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(localTime(new Date()));
      id = setTimeout(tick, 60_050 - (Date.now() % 60_000));
    };
    tick();
    return () => clearTimeout(id);
  }, [active]);
  return now;
}

const TILE_W = 104;
const TILE_H = 66;
export const DESIGN_STRIP_H = TILE_H + 34;

export function DesignStrip({ value, onChange, lang, dark }: { value: StampId; onChange: (d: StampId) => void; lang: PageLang; dark?: boolean }) {
  const { side } = useColumn();
  const start = Math.max(0, DESIGNS.indexOf(value));
  return (
    <FlatList
      keyboardShouldPersistTaps="handled"
      horizontal
      data={DESIGNS}
      keyExtractor={(d) => d}
      extraData={value}
      showsHorizontalScrollIndicator={false}
      initialNumToRender={5}
      windowSize={3}
      initialScrollIndex={start > 2 ? start - 1 : 0}
      getItemLayout={(_d, index) => ({ length: TILE_W + 8, offset: 16 + side + index * (TILE_W + 8), index })}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: 16 + side, alignItems: "center" }}
      ItemSeparatorComponent={() => <View style={{ width: 8 }} />}
      renderItem={({ item }) => <DesignTile id={item} on={item === value} lang={lang} dark={dark} onPress={() => onChange(item)} />}
    />
  );
}

/** The stamp itself with example values: that is what people choose between, not the photo under it. */
function DesignTile({ id, on, lang, dark, onPress }: { id: StampId; on: boolean; lang: PageLang; dark?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const info = templateInfo(id);
  const uri = useTile(`${id}.${lang}`, () => engine.call("compose.stampLayer", { width: 540, height: 720, options: { design: id, lang, fields: sampleContent(id, lang) } }));
  return (
    <Press accessibilityRole="radio" accessibilityLabel={info.name[lang]} accessibilityState={{ checked: on }} onPress={onPress} ripple={false} scaleOnAndroid style={{ width: TILE_W, gap: 5, alignItems: "center" }}>
      <View style={{ width: TILE_W, height: TILE_H, borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: LIGHT_THEME.c.textTertiary, borderWidth: 2, borderColor: on ? c.primary : "transparent" }}>
        {uri ? <Image source={{ uri }} cachePolicy="memory" contentFit="contain" transition={120} style={{ width: TILE_W - 16, height: TILE_H - 14 }} /> : null}
      </View>
      <Txt v="caption" lines={1} color={on ? c.primaryText : dark ? "rgba(255,255,255,0.72)" : c.textSecondary} style={{ fontWeight: on ? "600" : "500", letterSpacing: 0 }}>
        {info.name[lang]}
      </Txt>
    </Press>
  );
}

/** Everything that stands on the stamp. `time`: how the time is chosen, when it can be. */
export function StampSheet({ visible, kit, onClose, live, time, preview }: { visible: boolean; kit: StampKit; onClose: () => void; live: boolean; time?: ReactNode; /** The stamp as it is now, to see what the words do. */ preview?: string | null }) {
  const { t, settings } = useApp();
  const { c } = useTheme();
  const { design, memory, lang, position } = kit;
  const info = templateInfo(design);
  const values = useMemo(() => stampValues(memory, design), [memory, design]);
  const auto = live && kit.gps;
  const words = (): string => {
    if (position.state !== "found") return t(placeWord(true, position));
    const { place } = position.where;
    if (isRough(position.where)) return [place, t("pi.stamp.gps.rough.d", { km: kilometres(position.where) })].filter(Boolean).join("\n");
    return place || [t("pi.stamp.gps.noName"), networkAllowed(settings.onboarding) ? "" : t("m.basic")].filter(Boolean).join("\n");
  };
  const weather = info.slots.some((s) => s.key === "weather");
  return (
    <Sheet visible={visible} onClose={onClose} title={info.name[lang]} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={onClose} />}>
      {preview ? (
        <View style={{ height: 116, borderRadius: 14, backgroundColor: LIGHT_THEME.c.textTertiary, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          <Image source={{ uri: preview }} contentFit="contain" transition={0} style={{ width: "92%", height: 96 }} />
        </View>
      ) : null}
      {time ?? null}
      {live && kit.placed ? (
        <View style={{ borderRadius: 14, backgroundColor: c.bgSecondary, paddingHorizontal: 14 }}>
          <ToggleRow title={t("pi.stamp.gps")} desc={kit.gps ? words() : t("pi.stamp.gps.d")} value={kit.gps} onChange={kit.setGps} />
        </View>
      ) : null}
      <SlotForm
        key={design}
        slots={info.slots}
        values={values}
        onChange={(v) => kit.setMemory(keepStamp(memory, design, v))}
        lang={lang}
        sample={{ ...(sampleContent(design, lang) as Record<string, unknown>), title: info.name[lang] }}
        skip={["time", ...(auto ? ["place", "coords", "altitude"] : [])]}
        extra={
          weather
            ? {
                weather: (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {(["sun", "cloudy", "overcast", "rain", "snow"] as const).map((w) => {
                      const word = t(`pi.stamp.w.${w}`);
                      return <Chip key={w} label={word} selected={values.weather === word} onPress={() => kit.setMemory(keepStamp(memory, design, { ...values, weather: values.weather === word ? undefined : word }))} />;
                    })}
                  </View>
                ),
              }
            : undefined
        }
      />
      {design === "stamp-frame" ? null : (
        <View style={{ gap: 6, paddingTop: 8 }}>
          <Txt v="subhead">{t("pi.stamp.at")}</Txt>
          <Segmented
            options={(["top-left", "top-right", "bottom-left", "bottom-right"] as const).map((p) => ({ value: p, label: t(`pi.stamp.at.${p}`) }))}
            value={memory.at[design] ?? usualCorner(design)}
            onChange={(p: StampCorner) => kit.setMemory({ ...memory, at: { ...memory.at, [design]: p } })}
          />
          <View style={{ marginHorizontal: -18 }}>
            <ValueSlider label={t("pi.stamp.size")} value={memory.scale ?? 1} min={0.7} max={1.4} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={() => undefined} onDone={(v) => kit.setMemory({ ...memory, scale: v })} />
          </View>
        </View>
      )}
    </Sheet>
  );
}
