/** Rename or delete a folder; the documents of a deleted folder move to the inbox. */
import { useEffect, useState } from "react";

import { deleteFolder, ensureFolder, renameFolder } from "../lib/library/folders.ts";
import type { FolderRecord } from "../lib/library/types.ts";
import { useApp } from "../state/app.tsx";
import { ask } from "./ask.tsx";
import { toastError } from "./errors.ts";
import { Button, MenuList, Sheet, TextField } from "./kit.tsx";

export function FolderActions({ item, onClose, onDone }: { item: { folder: FolderRecord } | null; onClose: () => void; /** The folder has a new path, or is gone (null). */ onDone?: (path: string | null) => void }) {
  const { t, library, namer, refresh } = useApp();
  const [last, setLast] = useState(item?.folder ?? null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!item) return;
    setLast(item.folder);
    setRenaming(false);
  }, [item]);
  const folder = item?.folder ?? last;
  if (!folder) return null;

  const rename = async () => {
    if (!library || !name.trim()) return;
    try {
      const next = await renameFolder(library.repo, library.files, folder.id, name.trim());
      onClose();
      refresh();
      onDone?.(next.path);
    } catch {
      setError(t("m.docs.folderExists"));
    }
  };
  const remove = () => {
    onClose();
    if (!library) return;
    ask(t("fo.delete"), t("fo.delete.body", { to: namer.folder("inbox") }), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.delete"),
        style: "destructive",
        onPress: () =>
          void (async () => {
            const inbox = await ensureFolder(library.repo, library.files, "inbox", namer, { year: new Date().getFullYear() });
            await deleteFolder(library.repo, library.files, folder.id, { moveTo: inbox });
            refresh();
            onDone?.(null);
          })().catch((e: unknown) => toastError(t, e)),
      },
    ]);
  };

  return (
    <Sheet
      visible={item !== null}
      onClose={() => (renaming ? setRenaming(false) : onClose())}
      title={renaming ? t("fo.rename") : folder.name}
      closeLabel={t("common.close")}
      footer={renaming ? <Button title={t("common.save")} disabled={!name.trim()} onPress={() => void rename()} /> : undefined}
    >
      {renaming ? (
        <TextField
          value={name}
          onChangeText={(v) => {
            setName(v);
            setError(null);
          }}
          error={error}
          autoFocus
          accessibilityLabel={t("m.docs.folderName")}
          returnKeyType="done"
          onSubmitEditing={() => void rename()}
        />
      ) : (
        <MenuList
          items={[
            {
              icon: "rename",
              label: t("common.rename"),
              onPress: () => {
                setName(folder.name);
                setError(null);
                setRenaming(true);
              },
            },
            // The app files documents into its own folders, so those stay.
            ...(folder.systemKey ? [] : [{ icon: "trash" as const, label: t("fo.delete"), danger: true, onPress: remove }]),
          ]}
        />
      )}
    </Sheet>
  );
}
