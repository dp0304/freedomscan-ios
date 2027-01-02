/**
 * Me: where the documents are and how much room they take, the private corners of the library, the
 * settings, and what the app stands for. Nothing here asks for an account.
 */
import { Paths } from "expo-file-system";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import type { DocumentType } from "@freedomscan/schema";
import type { IconArt } from "@freedomscan/ui/art/native";
import type { HueName } from "@freedomscan/ui/tokens";
import { backupState, needsLook, notThere, syncWord } from "../../src/lib/backup-words.ts";
import { SOURCE_URL } from "../../src/lib/links.ts";
import { reachable } from "../../src/lib/network.ts";
import { CARD_TYPES } from "../../src/lib/smart.ts";
import { isoDate } from "../../src/lib/time.ts";
import { appVersion } from "../../src/native/platform.ts";
import { useApp, useSyncStatus } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { ArtIcon, HueTile, Panel, Scene } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { Icon, type IconName } from "../../src/ui/icons.tsx";
import { BAR_LABEL, IconButton, Txt } from "../../src/ui/kit.tsx";
import { BrandTile } from "../../src/ui/paper.tsx";
import { Press } from "../../src/ui/press.tsx";
import { TitleScreen } from "../../src/ui/screen.tsx";
import { NewsBell } from "../../src/ui/server/bell.tsx";
import { placeIcon } from "../../src/ui/storage-place.ts";
import { Hatch } from "../../src/ui/hatch.tsx";
import { alpha, gradient, isCjkText, onBrand, onHue, pageInset, radius, themeFor, useTheme } from "../../src/ui/theme.ts";

export default function Me() {
  const { t, library } = useApp();
  const { c } = useTheme();
  const stats = useLibraryQuery(
    async () => {
      if (!library) return null;
      const [types, reminders] = await Promise.all([library.repo.countByType(), library.repo.listReminders({ enabledOnly: true, fromDate: isoDate(new Date()) })]);
      const sum = (what: "count" | "bytes", of: (type: DocumentType) => boolean = () => true) => types.reduce((n, x) => n + (of(x.type) ? x[what] : 0), 0);
      return { count: sum("count"), bytes: sum("bytes"), cards: sum("count", (x) => CARD_TYPES.includes(x)), mistakes: sum("count", (x) => x === "mistake"), reminders: reminders.length };
    },
    [library],
    null,
  );
  const n = (v: number | undefined) => (v ? String(v) : "");
  return (
    <TitleScreen
      title={t("nav.me")}
      gap={22}
      actions={
        <>
          <NewsBell />
          <IconButton icon="settings" label={t("nav.settings")} onPress={() => router.push("/me/settings")} />
        </>
      }
    >
      <StorageHeader held={stats} />

      <View style={{ flexDirection: "row", gap: 10 }}>
        <Corner art="wallet" label={t("tool2.wallet")} count={n(stats?.cards)} onPress={() => router.push("/wallet" as never)} />
        <Corner art="mistakes" label={t("tool2.mistakes")} count={n(stats?.mistakes)} onPress={() => router.push("/tools/mistakes" as never)} />
        {/* No second bell beside the one of the notifications. */}
        <Corner icon="alarm" hue="coral" due label={t("me2.reminders")} count={n(stats?.reminders)} onPress={() => router.push("/reminders" as never)} />
        <Corner icon="trash" hue="ink" label={t("nav.trash")} onPress={() => router.push("/trash")} />
      </View>

      <Rows
        rows={[
          { icon: "profileCard", hue: "teal", label: t("dc.title"), desc: t("dc.desc"), go: "/me/cards" },
          { icon: "wand", hue: "coral", label: t("al.ai"), desc: t("tb.ai.body"), go: "/ai" },
          { icon: "sparkle", hue: "violet", label: t("me2.ai"), desc: t("me2.ai.d"), go: "/me/ai" },
          { icon: "camera", hue: "cobalt", label: t("me2.scan"), desc: t("me2.scan.d"), go: "/me/scan" },
          { icon: "smartFolder", hue: "amber", label: t("ru.title"), desc: t("ru.desc"), go: "/me/rules" },
          { icon: "storage", hue: "sky", label: t("me2.storage"), desc: t("me2.storage.d"), go: "/me/storage" },
        ]}
      />
      <Rows
        rows={[
          { icon: "lock", hue: "emerald", label: t("me2.privacy"), desc: t("me2.privacy.d"), go: "/me/privacy" },
          { icon: "star", hue: "pink", label: t("cm.title"), desc: t("cm.d"), go: "/me/often" },
          { icon: "language", hue: "teal", label: t("me2.look"), desc: t("me2.look.d"), go: "/me/settings" },
          { icon: "help", hue: "amber", label: t("tool2.guide"), desc: t("tool2.guide.d"), go: "/guide" },
        ]}
      />

      <FreeCard />

      <Press accessibilityRole="link" accessibilityLabel={t("me2.source")} onPress={() => void Linking.openURL(SOURCE_URL)} ripple={false} style={{ alignItems: "center", gap: 6, paddingTop: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <BrandTile size={22} />
          <Txt v="subhead" weight="600">
            {t("app.name")}
          </Txt>
          <Txt v="footnote" color={c.textTertiary} tabular>
            {appVersion}
          </Txt>
        </View>
        <Txt v="footnote" color={c.primary}>
          {t("me2.source")}
        </Txt>
      </Press>
    </TitleScreen>
  );
}

/** Where the documents are, how much room they take and how much is left on the phone. `held` is empty until they are counted: a "0 documents" for a second would be a fright. */
function StorageHeader({ held }: { held: { count: number; bytes: number } | null }) {
  const { t, i18n, settings } = useApp();
  const sync = useSyncStatus();
  const { shadow, scheme } = useTheme();
  const { width } = useColumn();
  const bytes = held?.bytes ?? 0;
  const count = held ? t("common.documents", { count: held.count }) : "";
  const size = held ? i18n.bytes(bytes) : "";
  const disk = useMemo(() => {
    try {
      return { free: Paths.availableDiskSpace, total: Paths.totalDiskSpace };
    } catch {
      return null;
    }
  }, [bytes]);
  const [barW, setBarW] = useState(0);
  const used = disk && disk.total > 0 ? Math.min(1, (disk.total - disk.free) / disk.total) : 0;
  const mine = disk && disk.total > 0 ? Math.min(used, bytes / disk.total) : 0;
  // The block with the number that counts: the forest green on the pale ground, lime on the dark one.
  const dark = scheme === "dark";
  const forest = themeFor("light", "forest");
  const ink = dark ? onBrand : forest.c.text;
  const soft = dark ? alpha(onBrand, 0.82) : forest.c.textSecondary;
  const mark = dark ? onBrand : forest.c.accent;
  const target = reachable(settings);
  const backup = target ? backupState(sync) : null;
  const trouble = needsLook(backup);
  // With a place of one's own: whether the documents have arrived there. Its name alone would promise a backup that may not exist.
  const where = !target
    ? t("me2.here")
    : backup === "local" && sync.lastSyncAt
      ? t("sync.pending", { count: notThere(sync) })
      : `${i18n.storage(target.kind)} · ${t(syncWord(backup ?? "local"))}`;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={[where, count, size].filter(Boolean).join(", ")}
      onPress={() => router.push("/me/storage")}
      ground={dark ? undefined : "forest"}
      style={{ borderRadius: radius.xl, backgroundColor: forest.c.bar, backgroundImage: dark ? gradient.brandCss : undefined, boxShadow: shadow.brand, padding: 18, gap: 16, overflow: "hidden" }}
    >
      <View style={{ position: "absolute", right: -46, top: -58, width: 190, height: 190, borderRadius: 95, backgroundColor: alpha(onHue, dark ? 0.22 : 0.05) }} />
      <View style={{ position: "absolute", right: 40, bottom: -90, width: 170, height: 170, borderRadius: 85, backgroundColor: alpha(onHue, dark ? 0.16 : 0.04) }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View style={{ width: 46, height: 46, borderRadius: 15, backgroundColor: alpha(onHue, dark ? 0.42 : 0.12), alignItems: "center", justifyContent: "center" }}>
          <Icon name={placeIcon(target?.kind ?? "device")} size={26} color={ink} />
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {trouble ? <Icon name="warning" size={15} color={ink} /> : null}
            <Txt v="footnote" color={trouble ? ink : soft} weight={trouble ? "600" : undefined} lines={1} style={{ flexShrink: 1 }}>
              {where}
            </Txt>
          </View>
          <Txt v="title" color={ink} tabular lines={1} style={{ fontSize: 26, lineHeight: isCjkText() ? 36 : 33, fontWeight: "400" }}>
            {count}
          </Txt>
        </View>
        <Icon name="chevron" size={20} color={soft} />
      </View>
      {disk ? (
        <View style={{ gap: 8 }}>
          <View onLayout={(e) => setBarW(e.nativeEvent.layout.width)} style={{ height: 9, borderRadius: 5, backgroundColor: alpha(onHue, dark ? 0.34 : 0.12), overflow: "hidden", maxWidth: width - pageInset * 2 }}>
            <Hatch color={dark ? alpha(onBrand, 0.4) : forest.fx.hatch} />
            <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: barW * used, backgroundColor: alpha(mark, 0.42) }} />
            <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: Math.max(held?.count ? 6 : 0, barW * mine), borderRadius: 5, backgroundColor: mark }} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 12 }}>
            <Txt v="footnote" color={ink} tabular weight="500">
              {held ? t("me2.used", { size }) : ""}
            </Txt>
            <Txt v="footnote" color={soft} tabular>
              {t("me2.free", { size: i18n.bytes(disk.free) })}
            </Txt>
          </View>
        </View>
      ) : null}
    </Press>
  );
}

function Corner({ art, icon, hue, label, count, due, onPress }: { art?: IconArt; icon?: IconName; hue?: HueName; label: string; count?: string; /** They wait for somebody. */ due?: boolean; onPress: () => void }) {
  const { c, shadow } = useTheme();
  return (
    <Press ground="surface" accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count}` : label} onPress={onPress} style={{ flex: 1, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, alignItems: "center", paddingTop: 14, paddingBottom: 11, paddingHorizontal: 5, gap: 7, overflow: "hidden" }}>
      {art ? <ArtIcon name={art} size={40} /> : icon && hue ? <View style={{ padding: 2 }}><HueTile icon={icon} hue={hue} size={36} /></View> : null}
      {/* "Mistake book" just fits at the usual size: four names of the same size beside each other. */}
      <Txt v="label" center lines={1} maxScale={isCjkText() ? BAR_LABEL : 1} fit style={{ fontSize: 12.5 }}>
        {label}
      </Txt>
      {count ? (
        <View style={{ position: "absolute", right: 7, top: 7, minWidth: 19, height: 19, borderRadius: 10, paddingHorizontal: 5, backgroundColor: due ? c.badge : c.bgSecondary, alignItems: "center", justifyContent: "center" }}>
          <Txt v="caption" tabular color={due ? c.onBadge : c.textSecondary} style={{ lineHeight: 14, letterSpacing: 0 }}>
            {count}
          </Txt>
        </View>
      ) : null}
    </Press>
  );
}

function Rows({ rows }: { rows: readonly { icon: IconName; hue: HueName; label: string; desc: string; go: string }[] }) {
  const { c } = useTheme();
  return (
    <Panel style={{ overflow: "hidden", paddingVertical: 4 }}>
      {rows.map((r, i) => (
        <View key={r.go + r.label}>
          {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 64 }} /> : null}
          <Press accessibilityRole="button" accessibilityLabel={`${r.label}, ${r.desc}`} onPress={() => router.push(r.go as never)} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 62, paddingHorizontal: 16, paddingVertical: 8 }}>
            <HueTile icon={r.icon} hue={r.hue} size={34} />
            <View style={{ flex: 1 }}>
              <Txt v="callout" weight="500" lines={1}>
                {r.label}
              </Txt>
              <Txt v="label" color={c.textTertiary} lines={2} style={{ fontWeight: "400" }}>
                {r.desc}
              </Txt>
            </View>
            <Icon name="chevron" size={18} color={c.textTertiary} />
          </Press>
        </View>
      ))}
    </Panel>
  );
}

function FreeCard() {
  const { t } = useApp();
  const { c } = useTheme();
  const { width } = useColumn();
  const w = Math.min(132, width * 0.32);
  return (
    <Panel style={{ flexDirection: "row", alignItems: "center", overflow: "hidden", paddingLeft: 18, minHeight: 104 }}>
      <View style={{ flex: 1, gap: 4, paddingVertical: 16 }}>
        <Txt v="callout" weight="600">
          {t("me2.freeTitle")}
        </Txt>
        <Txt v="footnote" color={c.textSecondary}>
          {t("me2.freeBody")}
        </Txt>
      </View>
      <Scene name="sign" width={w} style={{ alignSelf: "flex-end" }} />
    </Panel>
  );
}
