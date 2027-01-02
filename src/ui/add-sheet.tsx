/** Adding: photos, files or a folder. Inside a folder also a scan, and everything goes into that folder. */
import { hue } from "@freedomscan/ui/tokens";
import { router } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { newId } from "../lib/ids.ts";
import { joinPath } from "../lib/library/files.ts";
import { folderSegment } from "../lib/library/folders.ts";
import type { FolderRecord } from "../lib/library/types.ts";
import { isoDateTimeLocal } from "../lib/time.ts";
import { useApp } from "../state/app.tsx";
import { ArtIcon, Panel } from "./art.tsx";
import { toastError } from "./errors.ts";
import { Icon } from "./icons.tsx";
import { Button, Sheet, TextField, Txt } from "./kit.tsx";
import { openCamera } from "./navigate.ts";
import { Press } from "./press.tsx";
import { alpha, onHue, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";

export function AddSheet({ visible, folder, folders = true, onClose }: { visible: boolean; folder?: FolderRecord | null; /** Whether a folder can be made here, too. */ folders?: boolean; onClose: () => void }) {
  const { t, useProfile } = useApp();
  const { c } = useTheme();
  const [naming, setNaming] = useState(false);
  const into: Record<string, string> = folder ? { folder: folder.path } : {};
  const go = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const bring = (from: "photos" | "files") => router.push({ pathname: "/import", params: { from, ...into } } as never);
  return (
    <>
      <Sheet visible={visible} onClose={onClose} title={folder ? t("fo.add", { name: folder.name }) : t(folders ? "dl.add" : "hm.import")} closeLabel={t("common.close")} background={c.bg}>
        <Panel style={{ overflow: "hidden", marginBottom: 8 }}>
          {folder ? <AddRow art={<ArtIcon name="scan" size={44} />} title={t("common.scan")} body={t("fo.scan.d")} onPress={go(() => openCamera(useProfile.cameraDefaultMode, into))} /> : null}
          <AddRow art={<ArtIcon name="import_images" size={44} />} title={t("tool2.import_images")} body={t("tool2.import_images.d")} line={Boolean(folder)} onPress={go(() => bring("photos"))} />
          <AddRow art={<ArtIcon name="import_files" size={44} />} title={t("tool2.import_files")} body={t("tool2.import_files.d")} line onPress={go(() => bring("files"))} />
          {folders ? <AddRow art={<FolderArt />} title={t("m.docs.newFolder")} body={t("dl.newFolder.d")} line onPress={go(() => setNaming(true))} /> : null}
        </Panel>
      </Sheet>
      <NewFolderSheet
        visible={naming}
        parent={folder}
        onClose={() => setNaming(false)}
        onDone={(f) => toast(t("m.docs.folderCreated", { name: f.name }), { tone: "success", ...(folder ? {} : { action: { label: t("common.open"), onPress: () => router.push({ pathname: "/folder", params: { path: f.path } }) } }) })}
      />
    </>
  );
}

function AddRow({ art, title, body, line, onPress }: { art: ReactNode; title: string; body: string; line?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={`${title}, ${body}`} onPress={onPress} feedback="highlight">
      {line ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 72 }} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 68, paddingHorizontal: 14 }}>
        {art}
        <View style={{ flex: 1 }}>
          <Txt v="callout" weight="600">
            {title}
          </Txt>
          <Txt v="footnote" color={c.textSecondary} lines={1}>
            {body}
          </Txt>
        </View>
        <Icon name="chevron" size={20} color={c.textTertiary} />
      </View>
    </Press>
  );
}

/** A small folder with a plus, in the manner of the tool pictures beside it. */
export function FolderArt({ size = 44 }: { size?: number }) {
  const [w, h] = [Math.round(size * 0.88), Math.round(size * 0.7)];
  const r = Math.round(size * 0.13);
  const { main, deep } = hue.amber;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ width: w, height: h }}>
        <View style={{ position: "absolute", left: 0, top: 0, width: w * 0.46, height: h * 0.4, borderTopLeftRadius: r, borderTopRightRadius: r, backgroundColor: deep }} />
        <View style={{ position: "absolute", left: 0, right: 0, top: h * 0.14, bottom: 0, borderRadius: r, borderTopLeftRadius: 0, backgroundColor: deep }} />
        <View style={{ position: "absolute", left: 0, right: 0, top: h * 0.3, bottom: 0, borderRadius: r, backgroundColor: main, backgroundImage: `linear-gradient(170deg, ${alpha(onHue, 0.32)} 0%, ${alpha(onHue, 0)} 100%)`, alignItems: "center", justifyContent: "center" }}>
          <Icon name="plus" size={Math.round(size * 0.4)} color={onHue} />
        </View>
      </View>
    </View>
  );
}

/** Names a new folder, inside `parent` or at the top. */
export function NewFolderSheet({ visible, parent = null, onClose, onDone }: { visible: boolean; parent?: FolderRecord | null; onClose: () => void; onDone: (folder: FolderRecord) => void }) {
  const { t, library, refresh } = useApp();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    if (!visible) return;
    setName("");
    setError(null);
  }, [visible]);
  const create = async () => {
    if (!library || !name.trim() || busy.current) return;
    busy.current = true;
    try {
      const segment = folderSegment(name.trim());
      const path = joinPath(parent?.path, segment);
      if (await library.repo.findFolderByPath(path)) return setError(t("m.docs.folderExists"));
      const folder: FolderRecord = { id: newId(), parentId: parent?.id ?? null, name: segment, path, sensitive: parent?.sensitive ?? false, systemKey: null, shared: parent?.shared ?? false, createdAt: isoDateTimeLocal(new Date()) };
      await library.files.mkdirp(path);
      await library.repo.insertFolder(folder);
      refresh();
      onClose();
      onDone(folder);
    } catch (e) {
      toastError(t, e);
    } finally {
      busy.current = false;
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={parent ? `${parent.name} › ${t("m.docs.newFolder")}` : t("m.docs.newFolder")} closeLabel={t("common.close")} footer={<Button title={t("common.add")} disabled={!name.trim()} onPress={() => void create()} />}>
      <TextField
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        placeholder={t("m.docs.folderName")}
        accessibilityLabel={t("m.docs.folderName")}
        error={error}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => void create()}
      />
    </Sheet>
  );
}
