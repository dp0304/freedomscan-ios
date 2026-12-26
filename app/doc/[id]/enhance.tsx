/**
 * How the pages of a saved document look: filter, crop, light, automatic fixes. The original photos
 * stay; saving makes a new version. `page`: where to start; `preset`: a tool that was asked for.
 */
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { pictureShown } from "../../../src/lib/look-layers.ts";
import { lookLabel } from "../../../src/lib/looks.ts";
import { nextRotation, NO_ADJUST } from "../../../src/lib/pipeline/page-edits.ts";
import type { SessionPage } from "../../../src/lib/session.ts";
import { adjustPreview, detectCorners, forgetAllPages } from "../../../src/native/capture.ts";
import { docs } from "../../../src/native/docs.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { AdjustBar } from "../../../src/ui/capture/adjust-bar.tsx";
import { CropScreen } from "../../../src/ui/capture/crop-screen.tsx";
import { FixSheet, LookHead } from "../../../src/ui/capture/look-head.tsx";
import { LookPager, type LookItem, type LookNote, type LookPicture } from "../../../src/ui/capture/look-pager.tsx";
import { withCorners } from "../../../src/ui/capture/session-edits.ts";
import { isChanged, useStoredEdits } from "../../../src/ui/capture/stored-edits.ts";
import { ask } from "../../../src/ui/ask.tsx";
import { BESIDE_COLUMN, useBeside } from "../../../src/ui/column.tsx";
import { DarkBarAction, DarkScreen, DarkTools, DarkTopBar } from "../../../src/ui/dark.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { EmptyState, IconButton } from "../../../src/ui/kit.tsx";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { FilterStrip } from "../../../src/ui/review/filter-strip.tsx";
import { onCamera } from "../../../src/ui/theme.ts";
import { toast, useToastLift } from "../../../src/ui/toast.tsx";
import { useBack } from "../../../src/ui/use-back.ts";

export default function Enhance() {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const { id, page: first, preset } = useLocalSearchParams<{ id: string; page?: string; preset?: string }>();
  const open = useDocument(id);
  const pages = open?.state.pages ?? [];
  const [key, setKey] = useState<string | null>(first ?? null);
  const at = Math.max(0, pages.findIndex((p) => p.key === key));
  const stored = pages[at];
  const edits = useStoredEdits(id, pages, (e) => toastError(t, e));
  const [allPages, setAllPages] = usePref<boolean>("enhance.all", false);
  const [panel, setPanel] = useState<"looks" | "adjust" | "crop">("looks");
  const [picture, setPicture] = useState<LookPicture | null>(null);
  const [fixing, setFixing] = useState(false);
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  /** Pages whose own pixel changes may be dropped: asked once per page. */
  const agreed = useRef(new Set<string>());
  const [barsH, setBarsH] = useState(0);
  /** A window lying down: the page takes the height, the options stand at its right. */
  const beside = useBeside();
  useToastLift(beside ? insets.bottom + 1 : barsH);

  useEffect(() => () => forgetAllPages(), []);
  // The page in view, then its neighbours.
  useEffect(() => {
    void (async () => {
      for (const p of [pages[at], pages[at + 1], pages[at - 1]]) if (p) await edits.load(p.key);
    })();
  }, [at, pages.length]);

  // Opened as the tool that lays bent paper flat: every page gets it, except those that were painted on.
  const asked = useRef(false);
  useEffect(() => {
    if (preset !== "flatten" || asked.current || pages.length === 0) return;
    asked.current = true;
    const keys = pages.filter((p) => !p.touched).map((p) => p.key);
    void edits.edit(keys, () => ({ flatten: "always" })).then(() => {
      const n = keys.filter((k) => edits.get(k)?.page.found?.bow).length;
      toast(n > 0 ? t("lk.flat.done", { count: n }) : t("lk.flat.none"), n > 0 ? { tone: "success" } : undefined);
    });
  }, [pages.length]);

  const edit = edits.get(stored?.key);
  const page = edit?.page ?? null;
  const items = useMemo(
    () =>
      pages.map((p, i): LookItem => {
        const e = edits.get(p.key);
        const shown = pictureShown(p, e ? { shown: e.shown, changed: isChanged(e) } : null, (file) => docs.uri(file));
        return {
          key: p.key,
          uri: shown?.uri ?? null,
          thumb: p.thumb ? docs.uri(p.thumb) : null,
          aspect: (shown?.width ?? p.width) / Math.max(1, shown?.height ?? p.height),
          label: t("m.camera.thumbnail", { n: i + 1 }),
          busy: e?.page.status === "processing",
        };
      }),
    [pages, edits.version, t],
  );
  const changed = edits.changed().length;

  const leave = () => {
    if (changed === 0) return goBack();
    ask(t("lk.leave"), t("lk.leave.body"), [
      { text: t("lk.leave.stay"), style: "cancel" },
      { text: t("lk.leave.go"), style: "destructive", onPress: () => goBack() },
    ]);
  };
  useBack(panel !== "looks" ? () => setPanel("looks") : changed > 0 ? leave : null);

  if (open === null)
    return (
      <DarkScreen>
        <DarkTopBar title={t("lk.filters")} left={<IconButton size={44} color={onCamera} icon="back" label={t("common.back")} onPress={() => goBack()} />} />
        <View style={{ flex: 1, justifyContent: "center" }}>
          <EmptyState icon="filter" title={t("er.gone")} />
        </View>
      </DarkScreen>
    );

  const several = pages.length > 1;
  const targets = (all: boolean) => (stored ? (all && several ? [stored.key, ...pages.map((p) => p.key).filter((k) => k !== stored.key)] : [stored.key]) : []);
  /** Erased or rewritten pages start from their photo again: the user has to agree to that. */
  const change = (all: boolean, patch: (p: SessionPage) => Partial<SessionPage>) => {
    const keys = targets(all);
    const drop = keys.filter((k) => pages.find((p) => p.key === k)?.touched && !agreed.current.has(k));
    if (drop.length === 0) return void edits.edit(keys, patch);
    ask(t("lk.filters"), t("lk.touched"), [
      { text: t("common.cancel"), style: "cancel" },
      ...(drop.length < keys.length ? [{ text: t("lk.touched.skip"), onPress: () => void edits.edit(keys.filter((k) => !drop.includes(k)), patch) }] : []),
      {
        text: t("lk.touched.go"),
        style: "destructive" as const,
        onPress: () => {
          drop.forEach((k) => agreed.current.add(k));
          void edits.edit(keys, patch);
        },
      },
    ]);
  };

  const save = async () => {
    setSaving({ done: 0, total: changed });
    try {
      const n = await edits.save((done, total) => setSaving({ done, total }));
      goBack();
      toast(t("lk.savedPages", { count: n }), { tone: "success" });
    } catch (e) {
      toastError(t, e);
    } finally {
      setSaving(null);
    }
  };

  if (panel === "crop" && edit && page)
    return (
      <DarkScreen>
        <CropScreen
          photo={{ uri: page.sourceUri, width: page.sourceWidth, height: page.sourceHeight }}
          initial={{ quad: page.quad, rotation: page.rotation }}
          detect={() => detectCorners(page, edit.mode)}
          onClose={() => setPanel("looks")}
          onDone={(v) => {
            setPanel("looks");
            change(false, (p) => withCorners(p, v.quad, v.rotation));
          }}
        />
      </DarkScreen>
    );

  const note: LookNote | null = page?.status === "error" ? { text: t("lk.failed"), icon: "error", tone: "error", action: t("lk.retry"), onPress: () => change(false, () => ({})) } : null;
  const original = edit && page && page.status !== "error" && panel === "looks" ? () => adjustPreview(edit.mode, edit.options, { ...page, id: `${page.id}~photo`, filter: "original", autoFix: false }, NO_ADJUST, 1200, "main") : null;
  const toned = page !== null && (page.adjust.brightness !== 0 || page.adjust.contrast !== 0 || page.adjust.sharpness !== 0);
  const own = edit !== undefined && stored !== undefined && edits.changed().includes(stored.key);

  return (
    <DarkScreen>
      <DarkTopBar
        title={t(preset === "flatten" ? "tool2.flatten" : "lk.filters")}
        left={<IconButton size={44} color={onCamera} icon="close" label={t("common.close")} onPress={leave} />}
        right={<DarkBarAction label={t("common.save")} disabled={changed === 0 || saving !== null} onPress={() => void save()} />}
      />
      <View key={beside ? "beside" : "below"} style={{ flex: 1, flexDirection: beside ? "row" : "column" }}>
        <LookPager items={items} index={at} onIndex={(i) => setKey(items[i]?.key ?? null)} live={picture} original={original} note={note} foot={beside ? insets.bottom : 0} />
        <View onLayout={(e) => setBarsH(Math.round(e.nativeEvent.layout.height))} style={beside ? { width: BESIDE_COLUMN, justifyContent: "flex-end" } : null}>
          {panel === "adjust" && stored && edit && page ? (
            <AdjustBar
              key={stored.key}
              mode={edit.mode}
              options={edit.options}
              page={page}
              variant="main"
              several={several}
              all={allPages}
              onAll={setAllPages}
              dress={(picture) => edits.dressed(stored.key, page, picture)}
              onLive={setPicture}
              onClose={() => setPanel("looks")}
              onApply={(adjust) => {
                setPanel("looks");
                change(allPages, () => ({ adjust }));
              }}
            />
          ) : (
            <View style={{ ...(beside ? { flex: 1 } : { minHeight: 232 + Math.max(insets.bottom, 12) + 4 }), paddingBottom: Math.max(insets.bottom, 12) + 4 }}>
              {edit && page ? (
                <>
                  <LookHead several={several} all={allPages} onAll={setAllPages} page={page} onFix={() => setFixing(true)} />
                  <FilterStrip mode={edit.mode} options={edit.options} page={page} variant="main" value={page.filter} label={(f) => t(lookLabel(f))} grid={beside ? BESIDE_COLUMN : undefined} onChange={(filter) => change(allPages, () => ({ filter }))} />
                  <DarkTools
                    tools={[
                      { icon: "crop", label: t("cr.title"), onPress: () => setPanel("crop") },
                      { icon: "rotate", label: t("m.crop.rotate"), onPress: () => change(false, (p) => ({ rotation: nextRotation(p.rotation) })) },
                      { icon: "filter", label: t("m.review.adjust"), on: toned, disabled: page.status !== "ready", onPress: () => setPanel("adjust") },
                      { icon: "reset", label: t("lk.reset"), disabled: !own, onPress: () => stored && edits.reset(stored.key) },
                    ]}
                  />
                  <FixSheet visible={fixing} onClose={() => setFixing(false)} mode={edit.mode} page={page} onChange={(patch) => change(allPages, () => patch)} />
                </>
              ) : null}
            </View>
          )}
        </View>
      </View>
      <BusyOverlay visible={saving !== null} art="retouch" title={t("lk.saving")} value={saving ? saving.done / Math.max(1, saving.total) : null} />
    </DarkScreen>
  );
}
