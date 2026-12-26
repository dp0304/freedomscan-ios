/** The corner editor as a screen: photo, tools, done. Used for pages being scanned and for stored ones. */
import type { Quad } from "@freedomscan/imaging";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { sameCorners, toCorners } from "../../lib/crop.ts";
import { fullFrameQuad, isFullFrame } from "../../lib/image-ops.ts";
import { useApp } from "../../state/app.tsx";
import { BESIDE_COLUMN, SHEET_COLUMN, useBeside } from "../column.tsx";
import { DarkTools, dimText } from "../dark.tsx";
import { toastError } from "../errors.ts";
import { Button, IconButton, Txt } from "../kit.tsx";
import { onCamera } from "../theme.ts";
import { toast } from "../toast.tsx";
import { CropEditor, type CropPhoto } from "./crop-editor.tsx";

export interface CropValue {
  quad: Quad;
  /** Clockwise. */
  rotation: 0 | 90 | 180 | 270;
}

export function CropScreen({
  photo,
  initial,
  detect,
  at,
  onGo,
  hint,
  closeLabel,
  plain,
  onClose,
  onDone,
}: {
  photo: CropPhoto;
  initial: CropValue;
  /** The page's outline as the detector finds it. */
  detect: () => Promise<{ quad: Quad; detected: boolean }>;
  /** Which of several pages this is, 1-based. */
  at?: { n: number; total: number };
  onGo?: (step: -1 | 1, value: CropValue) => void;
  /** Above the photo; default: how to use the handles. */
  hint?: string;
  closeLabel?: string;
  /** A part of any picture, not a page: no outline to find, nothing to turn. */
  plain?: boolean;
  onClose: () => void;
  onDone: (value: CropValue) => void;
}) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const beside = useBeside();
  const [quad, setQuad] = useState(initial.quad);
  const [rotation, setRotation] = useState(initial.rotation);
  const [found, setFound] = useState<Quad | null>(null);
  const looking = useRef(false);
  const value: CropValue = { quad, rotation };
  const turn = (by: 90 | 270) => setRotation((r) => ((r + by) % 360) as CropValue["rotation"]);
  const whole = isFullFrame(quad, photo.width, photo.height);

  const auto = async () => {
    if (looking.current) return;
    looking.current = true;
    try {
      const r = await detect();
      if (!r.detected) {
        toast(t("cr.none"));
        return;
      }
      setFound(r.quad);
      setQuad(r.quad);
    } catch (e) {
      toastError(t, e);
    } finally {
      looking.current = false;
    }
  };

  const several = at !== undefined && at.total > 1 && onGo !== undefined;
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <View style={{ height: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingHorizontal: 8 }}>
        {several ? <IconButton size={44} icon="chevronBack" label={t("cr.before")} color={onCamera} disabled={at.n <= 1} onPress={() => onGo(-1, value)} /> : null}
        <View accessibilityLiveRegion="polite" style={{ flex: 1, paddingHorizontal: 12 }}>
          <Txt v="footnote" color={hint || !several ? dimText : onCamera} center lines={2} tabular>
            {hint ?? (several ? t("lk.count", at) : t("m.crop.hint"))}
          </Txt>
        </View>
        {several ? <IconButton size={44} icon="chevron" label={t("cr.after")} color={onCamera} disabled={at.n >= at.total} onPress={() => onGo(1, value)} /> : null}
      </View>
      <View key={beside ? "beside" : "below"} style={{ flex: 1, flexDirection: beside ? "row" : "column" }}>
        <View style={{ flex: 1, marginBottom: beside ? insets.bottom : 0 }}>
          <CropEditor photo={photo} quad={quad} rotation={rotation} onQuad={setQuad} />
        </View>
        <View style={{ ...(beside ? { width: BESIDE_COLUMN, justifyContent: "flex-end" } : null), paddingTop: 6, paddingBottom: Math.max(insets.bottom, 12) + 4, gap: 8 }}>
          {plain ? null : (
            <DarkTools
              tools={[
                { icon: "rotateLeft", label: t("cr.left"), onPress: () => turn(270) },
                { icon: "rotate", label: t("cr.right"), onPress: () => turn(90) },
                { icon: "detect", label: t("cr.auto"), on: found !== null && !whole && sameCorners(toCorners(found), toCorners(quad), 1), onPress: () => void auto() },
                { icon: "fullFrame", label: t("cr.all"), on: whole, onPress: () => setQuad(fullFrameQuad(photo.width, photo.height)) },
              ]}
            />
          )}
          <View style={{ width: "100%", maxWidth: SHEET_COLUMN, alignSelf: "center", flexDirection: "row", gap: 10, paddingHorizontal: 16 }}>
            <Button kind="secondary" title={closeLabel ?? t("common.cancel")} onPress={onClose} style={{ flex: 1 }} />
            <Button kind="hero" icon="check" title={t("common.done")} onPress={() => onDone(value)} style={{ flex: 1.7 }} />
          </View>
        </View>
      </View>
    </View>
  );
}
