/**
 * Folders as folders: a coloured back with a tab, the newest pages peeking out, and a front pocket
 * with the name. The colour says what is inside (IDs teal, money green, study violet…).
 */
import { folderHue } from "@freedomscan/ui/hues";
import { router } from "expo-router";
import { useWindowDimensions, View } from "react-native";
import type { FolderRecord, ListedDocument } from "../lib/library/types.ts";
import { useApp } from "../state/app.tsx";
import { useHue } from "./art.tsx";
import { useThumbUri } from "./doc-row.tsx";
import { Surface } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { BAR_LABEL, Txt } from "./kit.tsx";
import { PaperThumb } from "./paper.tsx";
import { Press } from "./press.tsx";
import { alpha, useTheme } from "./theme.ts";

export interface FolderPreviewItem {
  folder: FolderRecord;
  count: number;
  /** The newest documents in it. */
  previews: ListedDocument[];
}

/** The pocket carries two lines of text: large type makes it taller, the papers behind it stay as they are. */
const pocketHeight = (width: number, fontScale: number) => Math.max(Math.round(width * 0.43), Math.round(40 * fontScale) + 10);

export function FolderTile({ folder, count, previews, width, onPress, onLongPress }: FolderPreviewItem & { width: number; onPress?: () => void; onLongPress?: () => void }) {
  const { t } = useApp();
  const { c, scheme } = useTheme();
  const uri = useThumbUri();
  const { fontScale } = useWindowDimensions();
  const tone = useHue(folderHue(folder));
  const pocketTop = Math.round(width * 0.31);
  const h = pocketTop + pocketHeight(width, fontScale);
  // The back of the folder is a step away from the ground: darker on the pale one, lighter on the dark one.
  const back = scheme === "dark" ? alpha(tone.soft, 0.34) : alpha(tone.main, 0.42);
  const paper = Math.round(width * 0.27);
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${folder.name}, ${t("common.documents", { count })}`}
      onPress={onPress ?? (() => router.push({ pathname: "/folder", params: { path: folder.path } }))}
      onLongPress={onLongPress}
      ripple={false}
      scaleOnAndroid
      style={{ width, height: h }}
    >
      <View style={{ position: "absolute", left: 0, top: 0, width: Math.round(width * 0.46), height: 11, borderTopLeftRadius: 11, borderTopRightRadius: 11, backgroundColor: back }} />
      <View style={{ position: "absolute", left: 0, right: 0, top: 11, bottom: 0, borderRadius: 14, borderTopLeftRadius: 0, backgroundColor: back }} />
      {previews.slice(0, 3).map((d, i, all) => {
        const mid = (all.length - 1) / 2;
        return (
          <View key={d.id} style={{ position: "absolute", top: 16 + Math.abs(i - mid) * 3, left: width / 2 - paper / 2 + (i - mid) * paper * 0.72, transform: [{ rotate: `${(i - mid) * 6}deg` }] }}>
            <PaperThumb uri={uri(d)} width={paper} aspect={0.78} seed={d.id} />
          </View>
        );
      })}
      <Surface
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: pocketTop,
          bottom: 0,
          borderRadius: 14,
          backgroundColor: tone.tint,
          backgroundImage: `linear-gradient(170deg, ${tone.tint} 0%, ${tone.tint2} 100%)`,
          boxShadow: scheme === "dark" ? `0 -1px 0 ${alpha("#FFFFFF", 0.08)}` : `0 -1px 0 ${alpha("#FFFFFF", 0.7)}`,
          paddingHorizontal: 12,
          justifyContent: "center",
          gap: 1,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Txt v="subhead" weight="600" lines={1} style={{ flexShrink: 1 }}>
            {folder.name}
          </Txt>
          {folder.sensitive ? <Icon name="lock" size={13} color={tone.text} /> : null}
        </View>
        <Txt v="label" color={c.textSecondary} tabular lines={1} maxScale={BAR_LABEL} fit style={{ fontWeight: "400" }}>
          {count > 0 ? t("common.documents", { count }) : t("fo.none")}
        </Txt>
      </Surface>
    </Press>
  );
}

/** Folders in columns (folder list, inside a folder). */
export function FolderGrid({ folders, width, columns = 3, onLongPress }: { folders: FolderPreviewItem[]; width: number; columns?: number; onLongPress?: (f: FolderPreviewItem) => void }) {
  const gap = 12;
  const col = Math.floor((width - gap * (columns - 1)) / columns);
  const rows: FolderPreviewItem[][] = [];
  for (let i = 0; i < folders.length; i += columns) rows.push(folders.slice(i, i + columns));
  return (
    <View style={{ gap: 14 }}>
      {rows.map((row) => (
        <View key={row.map((f) => f.folder.id).join()} style={{ flexDirection: "row", gap }}>
          {row.map((f) => (
            <FolderTile key={f.folder.id} {...f} width={col} onLongPress={onLongPress ? () => onLongPress(f) : undefined} />
          ))}
        </View>
      ))}
    </View>
  );
}
