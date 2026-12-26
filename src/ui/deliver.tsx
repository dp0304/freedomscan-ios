/**
 * The last step of every tool that makes files: into a folder on the phone or to another app. Once
 * files are in a folder, a sheet says where and offers to open or share them.
 */
import type { IconArt } from "@freedomscan/ui/art/native";
import { File } from "expo-file-system";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import type { DocumentRecord } from "../lib/library/types.ts";
import { canOpenWith, canSaveToFolder, chooseFolder, openWith, saveToFolder, type OutFile } from "../native/deliver.ts";
import { shareFiles } from "../native/share.ts";
import { useApp } from "../state/app.tsx";
import { ArtIcon } from "./art.tsx";
import { toastError } from "./errors.ts";
import { Button, Sheet, Txt } from "./kit.tsx";
import { maySend } from "./sensitive.ts";
import { useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";

const ART: Record<string, IconArt> = { docx: "word", xlsx: "excel", csv: "excel", pptx: "ppt", pdf: "pdf", jpg: "pages_to_images", png: "pages_to_images" };
export const fileArt = (name: string): IconArt => ART[(name.split(".").pop() ?? "").toLowerCase()] ?? "text";
export const bytesOf = (files: readonly Pick<OutFile, "uri">[]): number => files.reduce((n, f) => n + (new File(f.uri).size ?? 0), 0);

export interface Delivery {
  /** Asks for a folder the first time, then uses it. Without the native module: the share sheet. True when the files are there. */
  save: (files: readonly OutFile[]) => Promise<boolean>;
  /** Sensitive documents: only after a question. */
  share: (files: readonly OutFile[]) => Promise<void>;
  /** To be put on the screen once. */
  sheet: ReactNode;
}

export function useDelivery(doc: Pick<DocumentRecord, "sensitivity" | "type"> | null | undefined): Delivery {
  const { t, settings, update, i18n } = useApp();
  const { c } = useTheme();
  const [saved, setSaved] = useState<{ files: readonly OutFile[]; name: string; folder: string; bytes: number } | null>(null);
  const [open, setOpen] = useState(false);

  const share = async (files: readonly OutFile[]) => {
    if (await maySend(t, [doc])) await shareFiles(files);
  };
  const put = async (files: readonly OutFile[], folder: typeof settings.saveFolder) => {
    const kept = await saveToFolder(files, folder);
    if (!kept) return false;
    update((s) => ({ ...s, saveFolder: kept.folder }));
    setSaved({ files, name: kept.names[0] ?? "", folder: kept.folder.name, bytes: bytesOf(files) });
    setOpen(true);
    return true;
  };
  const save = async (files: readonly OutFile[]) => {
    if (canSaveToFolder) return put(files, settings.saveFolder);
    await share(files);
    return true;
  };
  /** A sheet has to be gone before the system's own window opens. */
  const after = (fn: () => Promise<unknown>) => {
    setOpen(false);
    setTimeout(() => void fn().catch((e: unknown) => toastError(t, e)), 340);
  };

  const first = saved?.files[0];
  const one = saved?.files.length === 1;
  return {
    save,
    share,
    sheet: (
      <Sheet visible={open} onClose={() => setOpen(false)} title={t("cv.saved")} closeLabel={t("common.close")}>
        {saved && first ? (
          <View style={{ gap: 18, paddingTop: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
              <ArtIcon name={fileArt(first.name)} size={52} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt v="headline" lines={2} selectable>
                  {one ? saved.name : t("rs.files", { count: saved.files.length })}
                </Txt>
                <Txt v="footnote" color={c.textSecondary} lines={2} tabular>
                  {`${saved.folder} · ${i18n.bytes(saved.bytes)}`}
                </Txt>
              </View>
            </View>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {one && canOpenWith ? (
                <Button kind="tonal" icon="externalLink" title={t("common.open")} style={{ flex: 1 }} onPress={() => after(async () => ((await openWith(first)) ? undefined : toast(t("rs.noApp"), { tone: "warning" })))} />
              ) : null}
              <Button kind="tonal" icon="share" title={t("common.share")} style={{ flex: 1 }} onPress={() => after(() => share(saved.files))} />
            </View>
            <Button
              kind="text"
              size="sm"
              title={t("cv.saved.other")}
              style={{ alignSelf: "center", marginTop: -6 }}
              onPress={() =>
                after(async () => {
                  const to = await chooseFolder();
                  if (to) await put(saved.files, to);
                })
              }
            />
          </View>
        ) : null}
      </Sheet>
    ),
  };
}
