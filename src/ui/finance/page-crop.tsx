/** The place on the page where a value stands, large enough to read and with a frame around it. */
import type { Bounds } from "@freedomscan/ocr";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { docs } from "../../native/docs.ts";
import type { PageRef } from "../../state/finance.ts";
import { useApp } from "../../state/app.tsx";
import { Surface } from "../ground.tsx";
import { SoftEdges } from "../page-crop.tsx";
import { LIGHT_THEME, radius, useTheme } from "../theme.ts";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A line of print is this tall, or taller. */
const LINE = 26;

/**
 * Without `box`: the top of the page across the whole width, and with `look` the rest of it further down.
 * `strip`: a row that goes across the page is as large as text has to be and moves sideways; it begins
 * at its end, where the amounts are.
 */
export function PageCrop({ page, box, width, height, strip, look }: { page: PageRef; box?: Bounds; width: number; height: number; strip?: boolean; look?: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUri(null);
    void docs.ensurePageImage(page.docId, page.key).then(
      (p) => alive && setUri(p.uri),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [page.docId, page.key]);
  const { width: w, height: h, rotation } = page.size;
  const fit = width / w;
  const [bw, bh] = box ? [Math.max(1, box[2] - box[0]), Math.max(1, box[3] - box[1])] : [w, h];
  const all = box ? clamp(Math.min((width * 0.8) / bw, (height * 0.44) / bh), fit, fit * 3.6) : fit;
  const large = box && strip ? clamp(LINE / bh, all, fit * 3.6) : all;
  const pad = 5;
  const edge = 14;
  const wide = box && large > all && bw * large + edge * 2 > width ? Math.min(w * large, bw * large + edge * 2) : null;
  const k = wide ? large : all;
  const view = wide ?? width;
  const tall = look && !box && h * k > height + 1 ? h * k : null;
  const [cx, cy] = box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : [w / 2, height / 2 / k];
  const x = clamp(view / 2 - cx * k, Math.min(0, view - w * k), 0);
  const y = clamp(height / 2 - cy * k, Math.min(0, height - h * k), 0);
  // The picture as it is stored, turned upright around its middle.
  const aside = rotation % 180 !== 0;
  const [pw, ph] = aside ? [h * k, w * k] : [w * k, h * k];
  const paper = (
    <Surface style={{ position: "absolute", left: x, top: y, width: w * k, height: h * k, backgroundColor: "#FFFFFF" }}>
      {uri ? <Image source={{ uri }} cachePolicy="memory" contentFit="fill" transition={120} style={{ position: "absolute", left: (w * k - pw) / 2, top: (h * k - ph) / 2, width: pw, height: ph, transform: [{ rotate: `${rotation}deg` }] }} /> : null}
      <View style={{ position: "absolute", left: 0, right: 0, top: -y, height }}>
        {tall ? null : <SoftEdges top={y < -1} bottom={y + h * k > height + 1} />}
      </View>
      {box ? <View style={{ position: "absolute", left: box[0] * k - pad, top: box[1] * k - pad, width: bw * k + pad * 2, height: bh * k + pad * 2, borderRadius: 7, borderWidth: 2, borderColor: LIGHT_THEME.c.primary }} /> : null}
    </Surface>
  );
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={t("fi.place")} style={{ width, height, borderRadius: radius.md, overflow: "hidden", backgroundColor: c.bgSecondary }}>
      {wide ? (
        <ScrollView horizontal persistentScrollbar contentOffset={{ x: wide - width, y: 0 }} contentContainerStyle={{ width: wide, height }}>
          {paper}
        </ScrollView>
      ) : tall ? (
        <ScrollView nestedScrollEnabled persistentScrollbar contentContainerStyle={{ width, height: tall }}>
          {paper}
        </ScrollView>
      ) : (
        paper
      )}
    </View>
  );
}
