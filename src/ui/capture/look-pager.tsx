/**
 * The pages while their look is changed: swipe between them, zoom in, hold a button to see the
 * photo. Under the page: what is worth knowing about it, which page this is, the compare button.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useApp } from "../../state/app.tsx";
import { DarkPill, darkSurface } from "../dark.tsx";
import { ActivityIndicator } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { camera, onBrand, onCamera } from "../theme.ts";
import { ZoomPager, ZoomPaper } from "../zoom.tsx";

export interface LookItem {
  key: string;
  /** The page as it looks now; null while there is no picture yet. */
  uri: string | null;
  /** Shown until `uri` is there. */
  thumb?: string | null;
  /** Width / height. */
  aspect: number;
  label: string;
  busy?: boolean;
  /** Has fewer options than the others and takes the room they leave (`lift`). */
  tall?: boolean;
}

export interface LookNote {
  text: string;
  icon?: IconName;
  tone?: "info" | "success" | "warning" | "error";
  action?: string;
  onPress?: () => void;
}

export interface LookPicture {
  uri: string;
  width: number;
  height: number;
}

const ROW = 52;
const PAD = { top: 10, right: 20, bottom: ROW, left: 20 };

/** True only when `on` stays true for a moment: quick work shows no spinner. */
export function useSlow(on: boolean, ms = 260): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!on) {
      setSlow(false);
      return;
    }
    const id = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(id);
  }, [on, ms]);
  return slow;
}

export function LookPager({
  items,
  index,
  onIndex,
  live,
  original,
  note,
  onCount,
  lift = 0,
  foot = 0,
}: {
  items: readonly LookItem[];
  index: number;
  onIndex: (i: number) => void;
  /** Picture that stands in for the current page while sliders move. */
  live?: LookPicture | null;
  /** Makes the picture to compare with; the button shows only when it is given. */
  original?: (() => Promise<LookPicture | null>) | null;
  note?: LookNote | null;
  /** A tap on the page number (sorting). */
  onCount?: () => void;
  /** So much of the bottom lies under the bars, except while a `tall` page is shown. Nothing moves when people swipe from one to the other. */
  lift?: number;
  /** Room below everything: for the system's bar, when no options stand there. */
  foot?: number;
}) {
  const { t } = useApp();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [before, setBefore] = useState<LookPicture | null>(null);
  const holding = useRef(false);
  const made = useRef<{ of: string; picture: LookPicture } | null>(null);
  const item = items[index];
  const slow = useSlow(Boolean(item?.busy));

  const hold = async () => {
    if (!item || !original) return;
    holding.current = true;
    const of = `${item.key}|${item.uri ?? ""}`;
    if (made.current?.of !== of) {
      const picture = await original().catch(() => null);
      if (!picture) return;
      made.current = { of, picture };
    }
    if (holding.current) setBefore(made.current.picture);
  };
  const release = () => {
    holding.current = false;
    setBefore(null);
  };
  useEffect(release, [index]);

  const render = useCallback(
    (it: LookItem, i: number, more: { active: boolean; onZoomed: (z: boolean) => void }) => {
      const over = i === index ? (before ?? live ?? null) : null;
      return (
        <ZoomPaper
          uri={over?.uri ?? it.uri}
          placeholder={it.thumb}
          aspect={over ? over.width / Math.max(1, over.height) : it.aspect}
          width={box.w}
          height={it.tall ? box.h : box.h - lift}
          pad={PAD}
          onZoomed={more.onZoomed}
          resetKey={more.active}
          seed={it.key}
          accessibilityLabel={it.label}
        />
      );
    },
    [index, before, live, box.w, box.h, lift],
  );

  return (
    <View style={{ flex: 1, marginBottom: foot }} onLayout={(e) => setBox({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
      {box.w > 0 && items.length > 0 ? <ZoomPager items={items} index={Math.min(index, items.length - 1)} onIndex={onIndex} width={box.w} height={box.h} render={render} /> : null}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 16, right: 16, bottom: item?.tall ? 0 : lift, height: ROW, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View pointerEvents="box-none" style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
          {slow ? (
            <View accessibilityLiveRegion="polite" style={{ height: 36, borderRadius: 18, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", gap: 9, backgroundColor: camera.chip }}>
              <ActivityIndicator size={15} color={onCamera} />
              <Txt v="footnote" color={onCamera}>
                {t("m.camera.processing")}
              </Txt>
            </View>
          ) : note ? (
            <DarkPill {...note} />
          ) : null}
        </View>
        {items.length > 1 ? (
          <Press
            accessibilityRole={onCount ? "button" : "text"}
            accessibilityLabel={onCount ? `${t("lk.count", { n: index + 1, total: items.length })}, ${t("lk.sort")}` : t("lk.count", { n: index + 1, total: items.length })}
            disabled={!onCount}
            onPress={onCount}
            hitSlop={6}
            style={{ height: 36, borderRadius: 18, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: darkSurface, overflow: "hidden" }}
          >
            {onCount ? <Icon name="grid" size={16} color={onCamera} /> : null}
            <Txt v="footnote" color={onCamera} tabular weight="600">
              {t("lk.count", { n: index + 1, total: items.length })}
            </Txt>
          </Press>
        ) : null}
        {original ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("lk.compare")}
            onPressIn={() => void hold()}
            onPressOut={release}
            hitSlop={8}
            style={{ width: 40, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: before ? camera.frameLocked : darkSurface }}
          >
            <Icon name="compare" size={20} color={before ? onBrand : onCamera} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
