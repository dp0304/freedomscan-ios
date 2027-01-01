/** Where documents live, how much room they take, backup to a place of one's own, and taking everything along. */
import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { allThere, backupState, notThere, stoppedBy } from "../../src/lib/backup-words.ts";
import { syncCause } from "../../src/lib/causes.ts";
import { KEEP_VERSIONS } from "../../src/lib/library/page-store.ts";
import type { TypeCount } from "../../src/lib/library/types.ts";
import { backupOptions } from "../../src/lib/region.ts";
import { leftPlace } from "../../src/lib/google/left.ts";
import { isGoogle, wayBack } from "../../src/lib/sync/targets.ts";
import { USAGE_HUE, usageByGroup } from "../../src/lib/usage.ts";
import { exportLibrary } from "../../src/native/deliver.ts";
import { canMirror } from "../../src/native/mirror.ts";
import { GOOGLE_ACCESS_URL } from "../../src/native/google.ts";
import { platform } from "../../src/native/platform.ts";
import { syncController, withdrawAccess } from "../../src/native/sync.ts";
import { useApp, useSyncStatus } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { hueGlyph, Panel } from "../../src/ui/art.tsx";
import { ask } from "../../src/ui/ask.tsx";
import { BasicModeNote, useBasicMode } from "../../src/ui/basic-mode.tsx";
import { syncErrorText, toastError } from "../../src/ui/errors.ts";
import { ActivityIndicator, Surface } from "../../src/ui/ground.tsx";
import { Banner, Button, Txt } from "../../src/ui/kit.tsx";
import { MirrorRow } from "../../src/ui/mirror-row.tsx";
import { BarScreen } from "../../src/ui/nav-bar.tsx";
import { ProgressBar } from "../../src/ui/progress.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "../../src/ui/setting-row.tsx";
import { PLACE } from "../../src/ui/storage-place.ts";
import { SyncBadge } from "../../src/ui/sync-badge.tsx";
import { useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

export default function StorageScreen() {
  const { t, i18n, settings, update, profile, library } = useApp();
  const { c, scheme } = useTheme();
  /** null until the library is open. */
  const types = useLibraryQuery(async () => (library ? library.repo.countByType() : null), [library], null as TypeCount[] | null);
  const usage = usageByGroup(types ?? []);
  const used = usage.reduce((n, x) => n + x.bytes, 0);
  const count = (types ?? []).reduce((n, x) => n + x.count, 0);
  /** 0..1 while the archive is written. */
  const [exporting, setExporting] = useState<number | null>(null);
  const sync = useSyncStatus();
  const [bar, setBar] = useState(0);
  /** What is being ended: the sync on this phone, or what the app may do in the Google account. */
  const [ending, setEnding] = useState<"sync" | "access" | null>(null);
  const target = settings.sync;
  const basic = useBasicMode();
  const syncedAt = sync.lastSyncAt ?? target?.lastSyncAt ?? null;
  const backup = target ? backupState(sync) : null;
  const stopped = stoppedBy(sync);
  const mend = target && stopped !== null ? wayBack(target.kind, syncCause(stopped).key) : null;
  const waiting = notThere(sync);
  const conflict = Object.entries(sync.states).find(([, st]) => st === "conflict")?.[0];

  const leave = async (from: NonNullable<typeof target>) => {
    setEnding("sync");
    await syncController.disconnect(from, library).finally(() => setEnding(null));
    update(leftPlace);
  };
  const withdraw = async (from: NonNullable<typeof target>) => {
    setEnding("access");
    const done = await withdrawAccess(from).finally(() => setEnding(null));
    if (!done) {
      return ask(t("gg.end.failed.title"), t("gg.end.failed"), [
        { text: t("common.close"), style: "cancel" },
        { text: t("gg.end.open"), onPress: () => void Linking.openURL(GOOGLE_ACCESS_URL).catch(() => undefined) },
      ]);
    }
    await leave(from);
    toast(t("gg.end.done"), { tone: "success" });
  };
  const askWithdraw = () => {
    if (!target) return;
    ask(t("gg.end.title"), t("gg.end.body"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("gg.end.go"), style: "destructive", onPress: () => void withdraw(target) },
    ]);
  };
  const disconnect = () => {
    if (!target) return;
    ask(t("m.sync.disconnect"), isGoogle(target.kind) ? t("gg.stop.body") : t("m.sync.disconnectConfirm", { name: i18n.storage(target.kind) }), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("m.sync.disconnect"),
        style: "destructive",
        onPress: () => void leave(target),
      },
    ]);
  };
  const exportAll = async () => {
    if (!library || exporting !== null) return;
    setExporting(0);
    try {
      const left = await exportLibrary(library, t("storage.exportAll"), { onProgress: setExporting });
      // People take this file along to another phone: what is not in it they have to know.
      if (left.length > 0) ask(t("er.leftOut"), t("er.leftOut.body", { names: left.slice(0, 5).join(i18n.locale.startsWith("zh") ? "、" : ", ") + (left.length > 5 ? "…" : "") }));
    } catch (e) {
      toastError(t, e);
    } finally {
      setExporting(null);
    }
  };

  const places = backupOptions(profile);
  const placeRow = (s: (typeof places)[number]) => <SettingRow key={s.kind} icon={PLACE[s.kind]?.icon ?? "cloud"} hue={PLACE[s.kind]?.hue ?? "sky"} label={t(`storage.${s.kind}`)} desc={t(`st.place.${s.kind}`)} onPress={() => router.push({ pathname: "/me/connect", params: { kind: s.kind } })} />;

  return (
    <BarScreen bar={{ title: t("me2.storage") }}>
      <Panel style={{ padding: 18, gap: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
          <Txt v="largeTitle" tabular style={{ fontSize: 36, lineHeight: 44, fontWeight: "300" }}>
            {types ? i18n.bytes(used) : " "}
          </Txt>
          <Txt v="secondary" color={c.textTertiary} style={{ paddingBottom: 6 }}>
            {types ? t("dl.count", { count }) : " "}
          </Txt>
        </View>
        {usage.length > 0 ? (
          <>
            <Surface style={{ flexDirection: "row", height: 12, borderRadius: 6, overflow: "hidden", gap: 2, backgroundColor: c.surface }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {usage.map((x) => (
                <View key={x.group} style={{ flexGrow: Math.max(x.bytes / used, 0.02), flexBasis: 0, backgroundColor: hueGlyph(USAGE_HUE[x.group], scheme), borderRadius: 3 }} />
              ))}
            </Surface>
            <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 18, rowGap: 6 }}>
              {usage.map((x) => (
                <View key={x.group} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: hueGlyph(USAGE_HUE[x.group], scheme) }} />
                  <Txt v="footnote" color={c.textSecondary} tabular>
                    {`${t(`st.group.${x.group}`)} ${i18n.bytes(x.bytes)}`}
                  </Txt>
                </View>
              ))}
            </View>
          </>
        ) : types ? null : (
          // The place of the bar and its labels, so that nothing jumps when the numbers are there.
          <>
            <View style={{ height: 12, borderRadius: 6, backgroundColor: c.bgSecondary }} />
            <Txt v="footnote"> </Txt>
          </>
        )}
        <Txt v="footnote" color={c.textTertiary} room={20}>
          {platform === "ios" ? t("m.storage.deviceLocationIos", { app: profile.brand.latin, root: library?.rootName ?? "" }) : target && allThere(sync) ? t("st.where.both", { place: i18n.storage(target.kind) }) : t("st.where")}
        </Txt>
      </Panel>

      {target ? (
        <View style={{ gap: 12 }}>
          <SettingsPanel title={t("st.backup")}>
            {/* The bar's own ground, there also without a bar: nothing below moves when a pass begins or ends. */}
            <View style={{ paddingBottom: 7 }}>
              <SettingRow
                icon={PLACE[target.kind]?.icon ?? "cloud"}
                hue={PLACE[target.kind]?.hue ?? "sky"}
                label={i18n.storage(target.kind)}
                // Who and where: a mail address and a server's name do not fit into one line.
                desc={[target.accountLabel.replace(" · ", "\n"), sync.progress ? t(sync.progress.direction === "up" ? "st.sending" : "st.fetching", { done: i18n.number(sync.progress.done), total: i18n.number(sync.progress.total) }) : syncedAt ? t("st.last", { time: i18n.moment(syncedAt) }) : t("m.sync.never")].filter(Boolean).join("\n")}
                // Not yet there: the line under the name says it already.
                right={backup && backup !== "local" ? <SyncBadge state={backup} /> : null}
              />
              <View style={{ position: "absolute", left: 62, right: 16, bottom: 9, height: 4 }} pointerEvents="none" onLayout={(e) => setBar(e.nativeEvent.layout.width)}>
                {sync.running && bar > 0 ? <ProgressBar value={sync.progress ? sync.progress.done / sync.progress.total : null} width={bar} height={4} /> : null}
              </View>
            </View>
            {waiting > 0 && !sync.running ? <SettingRow icon="clock" hue="ink" label={t("sync.pending", { count: waiting })} /> : null}
            {canMirror ? <MirrorRow /> : null}
          </SettingsPanel>
          {stopped !== null ? (
            <Banner
              kind={backup === "offline" ? "info" : "error"}
              text={syncErrorText(t, stopped, target.kind)}
              action={mend ? { label: t(mend), onPress: () => router.push({ pathname: "/me/connect", params: { kind: target.kind, again: "1" } }) } : undefined}
            />
          ) : null}
          {conflict ? <Banner kind="warning" text={t("m.sync.conflicts", { count: sync.counts.conflict })} action={{ label: t("common.open"), onPress: () => router.push({ pathname: "/conflict/[id]", params: { id: conflict } }) }} /> : null}
          {basic ? <BasicModeNote /> : null}
          <View style={{ flexDirection: "row", gap: 10 }}>
            {basic ? null : <Button title={t("m.sync.now")} kind="tonal" icon="sync" style={{ flex: 1 }} loading={sync.running} onPress={() => void syncController.syncNow()} />}
            <Button title={t("m.sync.disconnect")} kind="dangerGhost" style={{ flex: 1 }} loading={ending === "sync"} disabled={ending !== null} onPress={disconnect} />
          </View>
          {isGoogle(target.kind) && !basic ? <Button title={t("gg.end")} kind="ghost" size="sm" style={{ alignSelf: "center" }} loading={ending === "access"} disabled={ending !== null} onPress={askWithdraw} /> : null}
        </View>
      ) : basic ? (
        <View style={{ gap: 12 }}>
          <SettingsPanel title={t("st.backup")}>{canMirror ? <MirrorRow /> : null}</SettingsPanel>
          <BasicModeNote />
        </View>
      ) : (
        <SettingsPanel title={t("st.backup")} footer={t("st.backup.note")}>
          {/* Google Drive comes first, where there is one. */}
          {places.filter((s) => isGoogle(s.kind)).map(placeRow)}
          {canMirror ? <MirrorRow /> : null}
          {places.filter((s) => !isGoogle(s.kind)).map(placeRow)}
        </SettingsPanel>
      )}

      <SettingsPanel title={t("st.files")} footer={t("st.versions", { count: KEEP_VERSIONS })}>
        <SettingRow icon="export" hue="emerald" label={exporting !== null ? t("m.storage.exporting") : t("storage.exportAll")} desc={t("st.export.d")} value={exporting ? `${Math.round(exporting * 100)}%` : undefined} disabled={!library || count === 0} right={exporting !== null ? <ActivityIndicator color={c.primary} /> : null} chevron={exporting === null} onPress={() => void exportAll()} />
        <SettingRow icon="inbox" hue="violet" label={t("st.import")} desc={t("st.import.d")} onPress={() => router.push("/import?from=files" as never)} />
        <SettingRow icon="trash" hue="ink" label={t("nav.trash")} onPress={() => router.push("/trash")} />
        <SettingToggle icon="doc" hue="sky" label={t("st.sidecars")} desc={t("st.sidecars.d")} value={settings.writeSidecars} onChange={(v) => update((s) => ({ ...s, writeSidecars: v }))} />
      </SettingsPanel>
    </BarScreen>
  );
}
