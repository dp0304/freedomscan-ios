/** Conflict (§8.9.3, §14.3): both versions are kept; "Keep both" is the default. */
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { moveToTrash } from "../../src/lib/library/documents.ts";
import type { DocumentRecord } from "../../src/lib/library/types.ts";
import { syncController } from "../../src/native/sync.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { View } from "react-native";
import { Panel, SectionTitle } from "../../src/ui/art.tsx";
import { DocLine } from "../../src/ui/doc-row.tsx";
import { errorText } from "../../src/ui/errors.ts";
import { Banner, Button, EmptyState, Txt } from "../../src/ui/kit.tsx";
import { BarScreen, goBack } from "../../src/ui/nav-bar.tsx";
import { useTheme } from "../../src/ui/theme.ts";

interface Pair {
  original: DocumentRecord;
  copy: DocumentRecord;
}

export default function Conflict() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const app = useApp();
  const { t, i18n, library, deps, settings } = app;
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pair = useLibraryQuery(
    async (): Promise<Pair | null> => {
      if (!library || !id) return null;
      const p = await syncController.conflictPair(id);
      if (!p) return null;
      const [original, copy] = await Promise.all([library.repo.getDocument(p.original), library.repo.getDocument(p.copy)]);
      return original && copy ? { original, copy } : null;
    },
    [library, id],
    null,
  );
  const otherName = settings.sync ? i18n.storage(settings.sync.kind) : "";

  const resolve = async (trash: DocumentRecord | null) => {
    if (!pair || !deps) return;
    setBusy(true);
    setError(null);
    try {
      if (trash) await moveToTrash(trash.id, deps);
      const keep = trash?.id === pair.original.id ? pair.copy : pair.original;
      await syncController.resolveConflict(keep.id);
      app.refresh();
      void syncController.syncNow();
      goBack();
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BarScreen bar={{ title: t("m.sync.conflict.title") }}>
      {!pair ? (
        <EmptyState icon="checkCircle" title={t("m.sync.conflict.none")} />
      ) : (
        <>
          <Banner kind="warning" text={t("m.sync.conflict.body")} />
          {([[t("m.sync.conflict.thisDevice"), pair.original], [t("m.sync.conflict.other", { name: otherName }), pair.copy]] as const).map(([title, doc]) => (
            <View key={doc.id}>
              <SectionTitle title={title} />
              <Panel style={{ overflow: "hidden" }}>
                <DocLine doc={doc} />
              </Panel>
            </View>
          ))}
          <Button title={t("df.conflict")} kind="tonal" icon="compare" onPress={() => router.push({ pathname: "/doc/[id]/compare", params: { id: pair.original.id, with: pair.copy.id } } as never)} />
          {error ? <Banner kind="error" text={error} /> : null}
          <View style={{ gap: 10 }}>
            <Button title={t("m.sync.conflict.keepBoth")} icon="check" loading={busy} onPress={() => void resolve(null)} />
            <Button title={t("m.sync.conflict.keepThis")} kind="secondary" disabled={busy} onPress={() => void resolve(pair.copy)} />
            <Button title={t("m.sync.conflict.keepOther")} kind="secondary" disabled={busy} onPress={() => void resolve(pair.original)} />
          </View>
          <Txt v="footnote" color={c.textTertiary}>
            {t("m.sync.conflict.trashNote")}
          </Txt>
        </>
      )}
    </BarScreen>
  );
}
