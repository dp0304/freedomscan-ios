/** Copies of a stored ID card, passport or paper at its real size, to print or hand in. */
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import type { FolderRecord } from "../../../src/lib/library/types.ts";
import { kindOfType, modeOfKind } from "../../../src/lib/pictures/card-kinds.ts";
import { startFresh, useCameraPages } from "../../../src/native/scan-photos.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { toastError } from "../../../src/ui/errors.ts";
import { EmptyState } from "../../../src/ui/kit.tsx";
import { NavBar } from "../../../src/ui/nav-bar.tsx";
import { openCamera } from "../../../src/ui/navigate.ts";
import { CopiesTool, type CopySideInput } from "../../../src/ui/pictures/copies-tool.tsx";
import { sidesOf } from "../../../src/ui/pictures/id-sides.ts";
import { StageWait } from "../../../src/ui/pictures/studio.tsx";
import { useTheme } from "../../../src/ui/theme.ts";

export default function DocumentCopies() {
  const { id, keys } = useLocalSearchParams<{ id: string; keys?: string }>();
  const { t, library, locale } = useApp();
  const { c } = useTheme();
  const open = useDocument(id);
  const [sides, setSides] = useState<CopySideInput[] | null>(null);
  const [folder, setFolder] = useState<FolderRecord | null>(null);
  const ready = Boolean(open);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    sidesOf(id, open.state, keys ? keys.split(",") : null).then(
      (s) => alive && setSides(s),
      (e: unknown) => alive && (toastError(t, e, open.doc.title), setSides([])),
    );
    void library?.repo.getFolder(open.doc.folderId).then((f) => alive && setFolder(f));
    return () => {
      alive = false;
    };
  }, [ready]);
  useCameraPages(
    "id_card_tool",
    (pages) => setSides((s) => [...(s ?? []), ...pages]),
    (e) => toastError(t, e),
  );

  if (open === null || sides === null || !open)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={t("tool2.copies")} />
        <View style={{ flex: 1 }}>{open === null ? <EmptyState icon="doc" title={t("er.gone")} /> : <StageWait />}</View>
      </View>
    );
  const kind = kindOfType(open.doc.type, sides[0]);
  return (
    <CopiesTool
      sides={sides}
      kind={kind}
      folder={folder}
      of={open.doc}
      onScan={() => {
        startFresh();
        openCamera(modeOfKind(kind, locale === "zh-Hans"), { purpose: "id_card_tool" });
      }}
    />
  );
}
