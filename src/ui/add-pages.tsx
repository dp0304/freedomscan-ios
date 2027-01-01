/** Where more pages for a document come from, and where in the document they go. */
import type { CaptureMode } from "@freedomscan/schema";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useApp } from "../state/app.tsx";
import { ArtIcon } from "./art.tsx";
import { Segmented, Sheet, Txt } from "./kit.tsx";
import { openCamera } from "./navigate.ts";
import { Press } from "./press.tsx";
import { radius, useTheme } from "./theme.ts";

const FROM = [
  { from: "camera", art: "scan" },
  { from: "photos", art: "import_images" },
  { from: "files", art: "import_files" },
] as const;

export function AddPagesSheet({ visible, onClose, docId, mode, count, current }: { visible: boolean; onClose: () => void; docId: string; mode: CaptureMode; /** Pages of the document. */ count: number; /** Page in view, 0-based; null: offer the end only. */ current: number | null }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const [where, setWhere] = useState<"end" | "after">("end");
  useEffect(() => {
    if (visible) setWhere("end");
  }, [visible]);
  const choice = current !== null && current < count - 1;
  const at = String(where === "after" && current !== null ? current + 1 : count);
  const go = (from: (typeof FROM)[number]["from"]) => {
    onClose();
    if (from === "camera") openCamera(mode, { doc: docId, at });
    else router.push({ pathname: "/import", params: { from, doc: docId, at, many: "1" } } as never);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("dp.add")} closeLabel={t("common.close")} background={c.bg}>
      {choice ? (
        <Segmented<"end" | "after">
          value={where}
          onChange={setWhere}
          options={[
            { value: "end", label: t("dp.atEnd") },
            { value: "after", label: t("dp.afterPage", { page: (current ?? 0) + 1 }) },
          ]}
        />
      ) : null}
      <View style={{ flexDirection: "row", gap: 10, paddingTop: 4, paddingBottom: 8 }}>
        {FROM.map((s) => (
          <Press ground="surface"
            key={s.from}
            accessibilityRole="button"
            accessibilityLabel={t(`src.${s.from}`)}
            onPress={() => go(s.from)}
            style={{ flex: 1, minHeight: 112, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, alignItems: "center", justifyContent: "center", gap: 10, overflow: "hidden" }}
          >
            <ArtIcon name={s.art} size={46} />
            <Txt v="subhead" center lines={2}>
              {t(`src.${s.from}`)}
            </Txt>
          </Press>
        ))}
      </View>
    </Sheet>
  );
}
