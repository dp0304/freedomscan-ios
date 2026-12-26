/** Every folder at a glance, those with something in them first, then the smart ones and the trash. A long press renames or deletes. */
import type { HueName } from "@freedomscan/ui/tokens";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { folderPreviews } from "../src/lib/home.ts";
import { smartCounts, SMART_IDS, type SmartId } from "../src/lib/smart.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { NewFolderSheet } from "../src/ui/add-sheet.tsx";
import { SectionTitle } from "../src/ui/art.tsx";
import { useColumn } from "../src/ui/column.tsx";
import { FolderActions } from "../src/ui/folder-actions.tsx";
import { FolderGrid, type FolderPreviewItem } from "../src/ui/folder-card.tsx";
import type { IconName } from "../src/ui/icons.tsx";
import { IconButton } from "../src/ui/kit.tsx";
import { BarScreen } from "../src/ui/nav-bar.tsx";
import { SettingRow, SettingsPanel } from "../src/ui/setting-row.tsx";
import { pageInset } from "../src/ui/theme.ts";
import { toast } from "../src/ui/toast.tsx";

const LOOK: Record<(typeof SMART_IDS)[number], { icon: IconName; hue: HueName }> = {
  toSort: { icon: "sparkle", hue: "amber" },
  expiring: { icon: "clock", hue: "coral" },
  receiptsThisYear: { icon: "receipt", hue: "emerald" },
  sensitive: { icon: "lock", hue: "teal" },
  recent: { icon: "history", hue: "cobalt" },
};
const nameOf = (id: SmartId) => (id === "toSort" ? "m.docs.filter.toSort" : `m.docs.smart.${id}`);

export default function Folders() {
  const { t, i18n, library } = useApp();
  const { width } = useColumn();
  const [acting, setActing] = useState<FolderPreviewItem | null>(null);
  const [naming, setNaming] = useState(false);
  const data = useLibraryQuery(
    async () => {
      if (!library) return null;
      const { repo } = library;
      const [folders, docs, trashed, smart] = await Promise.all([repo.listFolders(), repo.listDocuments(), repo.countDocuments({ trashed: true }), smartCounts(repo, new Date())]);
      return { folders: folderPreviews(folders, docs), trashed, smart };
    },
    [library],
    null,
  );
  const count = (n: number | undefined) => (n ? i18n.number(n) : undefined);
  return (
    <BarScreen gap={26} bar={{ title: t("fo.title"), actions: <IconButton icon="folderAdd" label={t("m.docs.newFolder")} onPress={() => setNaming(true)} size={44} /> }}>
      {data ? <FolderGrid folders={data.folders} width={width - pageInset * 2} columns={width > 560 ? 4 : 3} onLongPress={setActing} /> : null}
      <View>
        <SectionTitle title={t("nav.smartFolders")} />
        <SettingsPanel>
          {SMART_IDS.map((id) => (
            <SettingRow key={id} {...LOOK[id]} label={t(nameOf(id))} value={count(data?.smart[id])} onPress={() => router.push({ pathname: "/smart/[id]", params: { id } })} />
          ))}
          <SettingRow icon="trash" hue="ink" label={t("nav.trash")} value={count(data?.trashed)} onPress={() => router.push("/trash")} />
        </SettingsPanel>
      </View>
      <FolderActions item={acting} onClose={() => setActing(null)} />
      <NewFolderSheet visible={naming} onClose={() => setNaming(false)} onDone={(f) => toast(t("m.docs.folderCreated", { name: f.name }), { tone: "success" })} />
    </BarScreen>
  );
}
