/**
 * Brightness, contrast and sharpness of a page. The page on the screen follows the slider: the
 * newest values win and nothing queues up while dragging.
 */
import Slider from "@react-native-community/slider";
import type { CaptureMode } from "@freedomscan/schema";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NO_ADJUST, type AdjustValues } from "../../lib/pipeline/page-edits.ts";
import type { SessionOptions, SessionPage } from "../../lib/session.ts";
import { adjustPreview } from "../../native/capture.ts";
import { useApp } from "../../state/app.tsx";
import { SHEET_COLUMN } from "../column.tsx";
import { DarkChip, DarkSwitch, dimText } from "../dark.tsx";
import type { IconName } from "../icons.tsx";
import { Button, IconButton, Txt } from "../kit.tsx";
import { alpha, DARK_THEME, isIOS, onCamera } from "../theme.ts";
import type { LookPicture } from "./look-pager.tsx";

type Key = keyof AdjustValues;
const ROWS: { key: Key; label: string; icon: IconName; min: number }[] = [
  { key: "brightness", label: "m.review.brightness", icon: "exposure", min: -100 },
  { key: "contrast", label: "m.review.contrast", icon: "contrast", min: -100 },
  { key: "sharpness", label: "m.review.sharpness", icon: "sharpness", min: 0 },
];

/** Long side of the picture while a slider moves. */
const LIVE_SIDE = 1000;
/** How far the platform keeps the slider's track from its own edges. */
const TRACK_INSET = isIOS ? 14 : 16;
/** Nobody hits the one step in the middle with a finger: near it counts. */
const MIDDLE = 3;

export function AdjustBar({
  mode,
  options,
  page,
  variant,
  several,
  all,
  onAll,
  dress,
  onLive,
  onApply,
  onClose,
}: {
  mode: CaptureMode;
  options: SessionOptions;
  page: SessionPage;
  variant: "main" | "blank";
  /** There are more pages: the same switch as above the looks says which ones the values are for. */
  several: boolean;
  all: boolean;
  onAll: (all: boolean) => void;
  /** Puts what lies on the page (signature, black bars) on the picture that follows the slider. */
  dress?: (picture: LookPicture) => Promise<LookPicture>;
  onLive: (p: LookPicture | null) => void;
  onApply: (values: AdjustValues) => void;
  onClose: () => void;
}) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const [values, setValues] = useState<AdjustValues>(page.adjust);
  const [key, setKey] = useState<Key>("brightness");
  /** Where the slider starts; it is not driven while a finger is on it. */
  const [from, setFrom] = useState({ n: 0, value: page.adjust.brightness });
  const wanted = useRef<AdjustValues>(page.adjust);
  const running = useRef(false);
  const open = useRef(true);

  const draw = async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (;;) {
        const v = wanted.current;
        const plain = await adjustPreview(mode, options, page, v, LIVE_SIDE, variant);
        const r = dress ? await dress(plain) : plain;
        if (!open.current) return;
        onLive(r);
        if (wanted.current === v) return;
      }
    } catch {
      // The last picture stays.
    } finally {
      running.current = false;
    }
  };
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      onLive(null);
    };
  }, []);

  const set = (next: AdjustValues) => {
    wanted.current = next;
    setValues(next);
    void draw();
  };
  const show = (k: Key) => {
    setKey(k);
    setFrom((f) => ({ n: f.n + 1, value: wanted.current[k] }));
  };
  const row = ROWS.find((r) => r.key === key)!;
  const changed = values.brightness !== 0 || values.contrast !== 0 || values.sharpness !== 0;
  const number = (v: number) => (v > 0 ? `+${Math.round(v * 100)}` : String(Math.round(v * 100)));

  return (
    <View style={{ width: "100%", maxWidth: SHEET_COLUMN, alignSelf: "center", paddingBottom: Math.max(insets.bottom, 12) + 4 }}>
      <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 16, paddingRight: 10 }}>
        {several ? (
          <DarkSwitch<"one" | "all">
            value={all ? "all" : "one"}
            onChange={(v) => onAll(v === "all")}
            options={[
              { value: "all", label: t("lk.all") },
              { value: "one", label: t("lk.one") },
            ]}
          />
        ) : (
          <Txt v="subhead" color={dimText}>
            {t("m.review.adjust")}
          </Txt>
        )}
        <IconButton
          icon="reset"
          label={t("m.review.reset")}
          size={44}
          color={onCamera}
          disabled={!changed}
          onPress={() => {
            set(NO_ADJUST);
            setFrom((f) => ({ n: f.n + 1, value: 0 }));
          }}
        />
      </View>
      <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 8 }}>
        {ROWS.map((r) => (
          <DarkChip key={r.key} icon={r.icon} label={values[r.key] === 0 ? t(r.label) : `${t(r.label)} ${number(values[r.key])}`} selected={r.key === key} onPress={() => show(r.key)} />
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 16 - TRACK_INSET / 2, paddingRight: 16, paddingVertical: 10 }}>
        <View style={{ flex: 1, height: 44, justifyContent: "center" }}>
          <Fill value={values[key] * 100} min={row.min} />
          <Slider
            key={`${key}${from.n}`}
            accessibilityLabel={t(row.label)}
            style={{ height: 44 }}
            minimumValue={row.min}
            maximumValue={100}
            step={1}
            value={Math.round(from.value * 100)}
            onValueChange={(v) => set({ ...wanted.current, [key]: row.min < 0 && Math.abs(v) <= MIDDLE ? 0 : Math.round(v) / 100 })}
            minimumTrackTintColor={alpha(onCamera, 0.24)}
            maximumTrackTintColor={alpha(onCamera, 0.24)}
            thumbTintColor={onCamera}
          />
        </View>
        <Txt v="footnote" color={onCamera} tabular style={{ width: 38, textAlign: "right" }}>
          {number(values[key])}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 16 }}>
        <Button kind="secondary" title={t("common.cancel")} onPress={onClose} style={{ flex: 1 }} />
        <Button title={t("common.done")} onPress={() => onApply(values)} style={{ flex: 1.4 }} />
      </View>
    </View>
  );
}

/** What is set, from where nothing is changed: that is the middle for light and contrast. Lies behind the slider. */
function Fill({ value, min }: { value: number; min: number }) {
  const c = DARK_THEME.c;
  const at = (v: number) => ((v - min) / (100 - min)) * 100;
  const [a, b] = [at(Math.min(0, value)), at(Math.max(0, value))];
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: TRACK_INSET, right: TRACK_INSET, top: 0, bottom: 0, justifyContent: "center" }}>
      {min < 0 ? <View style={{ position: "absolute", left: "50%", marginLeft: -1, width: 2, height: 12, borderRadius: 1, backgroundColor: alpha(onCamera, 0.5) }} /> : null}
      <View style={{ position: "absolute", left: `${a}%`, width: `${b - a}%`, height: 4, borderRadius: 2, backgroundColor: c.primary }} />
    </View>
  );
}
