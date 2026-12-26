/** Corners of a stored page: it is made again from its photo, at full size. */
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { StoredSessionPage } from "../../../src/lib/library/docs-api.ts";
import { sameCorners, toCorners } from "../../../src/lib/crop.ts";
import { detectCorners } from "../../../src/native/capture.ts";
import { docs } from "../../../src/native/docs.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { CropScreen, type CropValue } from "../../../src/ui/capture/crop-screen.tsx";
import { withCorners } from "../../../src/ui/capture/session-edits.ts";
import { ask } from "../../../src/ui/ask.tsx";
import { DarkScreen, DarkTopBar } from "../../../src/ui/dark.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { EmptyState, IconButton } from "../../../src/ui/kit.tsx";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { onCamera } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";

export default function CropStored() {
  const { t } = useApp();
  const { id, page: wanted } = useLocalSearchParams<{ id: string; page?: string }>();
  const open = useDocument(id);
  const pages = open?.state.pages ?? [];
  const key = pages.some((p) => p.key === wanted) ? wanted! : pages[0]?.key;
  const at = pages.findIndex((p) => p.key === key);
  const touched = pages[at]?.touched === true;
  const [stored, setStored] = useState<{ key: string; of: StoredSessionPage } | null>(null);
  const [saving, setSaving] = useState(false);
  /** Pages are made one after the other; `changed` counts them. */
  const jobs = useRef<Promise<void>>(Promise.resolve());
  const changed = useRef(0);

  useEffect(() => {
    void docs.beginEdit(id).catch(() => undefined);
    return () => void docs.endEdit(id).catch(() => undefined);
  }, [id]);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    void docs.sessionPage(id, key).then(
      (of) => alive && of && setStored({ key, of }),
      (e: unknown) => alive && toastError(t, e),
    );
    return () => {
      alive = false;
    };
  }, [id, key]);

  const keep = (v: CropValue) => {
    if (!stored || !key) return;
    const { page } = stored.of;
    if (sameCorners(toCorners(v.quad), toCorners(page.quad)) && v.rotation === page.rotation) return;
    const next = { ...stored.of, page: withCorners(page, v.quad, v.rotation) };
    jobs.current = jobs.current
      .then(() => docs.applySessionPage(id, key, next))
      .then(
        () => void changed.current++,
        (e: unknown) => toastError(t, e),
      );
  };
  const same = (v: CropValue) => !stored || (sameCorners(toCorners(v.quad), toCorners(stored.of.page.quad)) && v.rotation === stored.of.page.rotation);
  /** Pixels that were changed on the page after it was made are lost: say so first. */
  const asking = (v: CropValue, go: () => void) => {
    if (!touched || same(v)) {
      go();
      return;
    }
    ask(t("cr.title"), t("lk.touched"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("lk.touched.go"), style: "destructive", onPress: go },
    ]);
  };
  const done = async () => {
    const slow = setTimeout(() => setSaving(true), 250);
    await jobs.current;
    clearTimeout(slow);
    setSaving(false);
    goBack();
    if (changed.current > 0) toast(t("lk.savedPages", { count: changed.current }), { tone: "success" });
  };

  if (open === null || (open && pages.length === 0))
    return (
      <DarkScreen>
        <DarkTopBar title={t("cr.title")} left={<IconButton size={44} color={onCamera} icon="back" label={t("common.back")} onPress={() => goBack()} />} />
        <View style={{ flex: 1, justifyContent: "center" }}>
          <EmptyState icon="crop" title={t("er.gone")} />
        </View>
      </DarkScreen>
    );
  return (
    <DarkScreen>
      {stored && stored.key === key ? (
        <CropScreen
          key={key}
          photo={{ uri: stored.of.page.sourceUri, width: stored.of.page.sourceWidth, height: stored.of.page.sourceHeight }}
          initial={{ quad: stored.of.page.quad, rotation: stored.of.page.rotation }}
          detect={() => detectCorners(stored.of.page, stored.of.mode)}
          at={{ n: at + 1, total: pages.length }}
          onGo={(step, v) =>
            asking(v, () => {
              keep(v);
              const to = pages[at + step];
              if (to) router.setParams({ page: to.key });
            })
          }
          onClose={() => goBack()}
          onDone={(v) =>
            asking(v, () => {
              keep(v);
              void done();
            })
          }
        />
      ) : null}
      <BusyOverlay visible={saving} art="scan" title={t("lk.saving")} />
    </DarkScreen>
  );
}
