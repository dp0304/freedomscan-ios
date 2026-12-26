/**
 * Corners of a page that is being scanned. `next`: the camera asked because the edges were not
 * clear; afterwards the review follows (`save`: and saves at once), and going back takes the photo
 * again. Without it the screen returns to where it was opened.
 */
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { sessionStore } from "../src/lib/session.ts";
import { detectCorners } from "../src/native/capture.ts";
import { useApp, useSession } from "../src/state/app.tsx";
import { CropScreen, type CropValue } from "../src/ui/capture/crop-screen.tsx";
import { applyCorners } from "../src/ui/capture/session-edits.ts";
import { DarkScreen, DarkTopBar } from "../src/ui/dark.tsx";
import { EmptyState, IconButton } from "../src/ui/kit.tsx";
import { goBack } from "../src/ui/nav-bar.tsx";
import { onCamera } from "../src/ui/theme.ts";
import { useBack } from "../src/ui/use-back.ts";

export default function Crop() {
  const { t } = useApp();
  const { page: id, next } = useLocalSearchParams<{ page: string; next?: "review" | "save" }>();
  const session = useSession();
  // One stop per photo: both halves of a book spread share their corners.
  const stops = session ? session.pages.filter((p, i, all) => all.findIndex((q) => q.captureId === p.captureId) === i || p.id === id) : [];
  const page = session?.pages.find((p) => p.id === id);
  const at = stops.findIndex((p) => p.id === id);

  const close = () => {
    if (next && page) for (const p of session?.pages.filter((q) => q.captureId === page.captureId) ?? []) sessionStore.removePage(p.id);
    goBack();
  };
  useBack(next ? close : null);

  if (!page || !session)
    return (
      <DarkScreen>
        <DarkTopBar title={t("cr.title")} left={<IconButton size={44} color={onCamera} icon="back" label={t("common.back")} onPress={() => goBack()} />} />
        <View style={{ flex: 1, justifyContent: "center" }}>
          <EmptyState icon="crop" title={t("er.gone")} />
        </View>
      </DarkScreen>
    );

  const keep = (v: CropValue) => void applyCorners(page.id, v.quad, v.rotation);
  return (
    <DarkScreen>
      <CropScreen
        key={page.id}
        photo={{ uri: page.sourceUri, width: page.sourceWidth, height: page.sourceHeight }}
        initial={{ quad: page.quad, rotation: page.rotation }}
        detect={() => detectCorners(page, session.mode)}
        at={next ? undefined : { n: at + 1, total: stops.length }}
        onGo={(step, v) => {
          keep(v);
          const to = stops[at + step];
          if (to) router.setParams({ page: to.id });
        }}
        hint={page.cornersUncertain ? t(page.detected ? "cr.check" : "cr.none") : undefined}
        closeLabel={next ? t("common.retake") : undefined}
        onClose={close}
        onDone={(v) => {
          keep(v);
          if (next) router.replace({ pathname: "/review", params: { from: "camera", ...(next === "save" ? { autosave: "1" } : {}) } });
          else goBack();
        }}
      />
    </DarkScreen>
  );
}
