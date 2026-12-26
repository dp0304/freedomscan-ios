/**
 * Home: brand header with search, eight tools, short notices, then the most recent documents.
 * With an empty library the space shows what the app does instead.
 */
import { router } from "expo-router";
import { useRef } from "react";
import { Animated, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { splitName } from "../../src/lib/doc-line.ts";
import { expiringItems } from "../../src/lib/home.ts";
import type { AppI18n } from "../../src/lib/i18n/index.ts";
import type { NewsLine } from "../../src/lib/server/news.ts";
import { permissionsAllowed, shouldAskNotifications } from "../../src/lib/onboarding.ts";
import { comingUp, dueDays } from "../../src/lib/smart.ts";
import { isoDate } from "../../src/lib/time.ts";
import { homeTools } from "../../src/lib/tools.ts";
import { useLeftEdits } from "../../src/native/edit-notes.ts";
import { allowReminders } from "../../src/native/reminders.ts";
import { news, useNews } from "../../src/native/news.ts";
import { useRequests } from "../../src/native/requests.ts";
import { useUnfinished } from "../../src/native/unfinished.ts";
import { useApp, useArriving, useSyncProgress } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { ArtIcon, HueTile, Panel, Scene, SectionTitle, ToolGrid } from "../../src/ui/art.tsx";
import { leaveBasicMode } from "../../src/ui/basic-mode.tsx";
import { continueScan, throwScanAway } from "../../src/ui/capture/unfinished.ts";
import { useColumn } from "../../src/ui/column.tsx";
import { DocLine } from "../../src/ui/doc-row.tsx";
import { goOnEditing, leftArt, throwEditAway } from "../../src/ui/editor/left.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { Banner, Button, IconButton, isCjkText, Txt } from "../../src/ui/kit.tsx";
import { openCamera } from "../../src/ui/navigate.ts";
import { Notice } from "../../src/ui/notice.tsx";
import { BrandTile, PaperThumb } from "../../src/ui/paper.tsx";
import { Press } from "../../src/ui/press.tsx";
import { NewsArt, openNews, useNewsWords } from "../../src/ui/server/news-row.tsx";
import { useRequestPapers } from "../../src/ui/server/request-card.tsx";
import { alpha, barHeight, pageInset, scanButtonRise, useTheme } from "../../src/ui/theme.ts";

const RECENT = 12;
/** What is due in a month is worth a notice; the rest of it waits in its list. */
const SOON_DAYS = 30;

export default function Home() {
  const app = useApp();
  const { t, i18n, library, settings, update, useProfile } = app;
  const unfinished = useUnfinished();
  const left = useLeftEdits();
  const arriving = useArriving();
  const { c, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const y = useRef(new Animated.Value(0)).current;
  const data = useLibraryQuery(
    async () => {
      if (!library) return null;
      const { repo } = library;
      const [recent, count, toSort, reminders, edited] = await Promise.all([
        // Exercises kept in the mistakes book are looked up there.
        repo.listDocuments({ sort: "captured_at", notType: "mistake", limit: RECENT }),
        repo.countDocuments(),
        repo.countDocuments({ needsReview: true }),
        repo.listReminders(comingUp(new Date(), SOON_DAYS)),
        Promise.all(left.map(async (note) => ({ note, doc: await repo.getDocument(note.docId) }))),
      ]);
      const due = dueDays(reminders);
      return {
        recent,
        count,
        toSort,
        edited: edited.flatMap(({ note, doc }) => (doc && !doc.trashedAt ? [{ note, title: doc.title }] : [])),
        expiring: expiringItems(
          reminders.filter((r) => due.get(r.documentId ?? "") === r.dueDate).map((r) => ({ id: r.id, documentId: r.documentId, title: r.title, dueDate: r.dueDate })),
          new Date(),
          SOON_DAYS,
        ).slice(0, 3),
      };
    },
    [library, left],
    null,
  );
  const o = settings.onboarding;
  const askNotifications =
    permissionsAllowed(o, "notifications") &&
    shouldAskNotifications({ onboarding: o, firstDocumentSavedAt: settings.firstDocumentSavedAt, notificationsAsked: settings.notifications.asked || settings.notifications.granted });
  const empty = data !== null && data.count === 0;
  const asked = useRequests().list?.filter((r) => r.status === "pending") ?? [];
  const { locked } = useRequestPapers();
  const told = useNews().lines?.filter((l) => l.fresh) ?? [];
  // Scans and edits that wait to be finished, the latest first.
  const waiting = [
    ...unfinished.map((s) => ({
      key: s.id,
      at: s.startedAt,
      art: <PaperThumb uri={s.pages[0]?.thumbUri} width={34} maxHeight={42} pages={s.pages.length} seed={s.id} />,
      title: t("uf.title", { count: s.pages.length }),
      name: s.title ?? i18n.mode(s.mode),
      goOn: () => void continueScan(app, s.id),
      drop: () => throwScanAway(t, s.id, s.pages.length),
    })),
    ...(data?.edited ?? []).map(({ note, title }) => ({
      key: `${note.docId}.${note.kind}`,
      at: note.at,
      art: leftArt(note),
      title: t(`el.${note.kind}`),
      name: splitName(title).name,
      goOn: () => goOnEditing(note),
      drop: () => throwEditAway(t, note),
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const count = data ? (arriving ? 1 : 0) + (asked.length > 0 ? 1 : 0) + (told.length > 0 ? 1 : 0) + waiting.length + (askNotifications ? 1 : 0) + (data.toSort > 0 ? 1 : 0) + data.expiring.length : 0;
  const alone = count === 1;
  const glow = scheme === "dark" ? 0.26 : 0.2;
  const headerH = insets.top + barHeight;
  const { side } = useColumn();
  const fill = y.interpolate({ inputRange: [24, 64], outputRange: [0, 1], extrapolate: "clamp" });

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.ScrollView
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true })}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: scanButtonRise + 44 }}
      >
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            height: insets.top + 260,
            backgroundImage: [
              `linear-gradient(180deg, transparent 0%, ${c.bg} 100%)`,
              `radial-gradient(circle at 8% 0%, ${alpha("#3D68FF", glow)} 0%, transparent 62%)`,
              `radial-gradient(circle at 96% 6%, ${alpha("#7A5AF8", glow)} 0%, transparent 58%)`,
              `radial-gradient(circle at 62% 34%, ${alpha("#2BB5E8", glow * 0.7)} 0%, transparent 52%)`,
            ].join(", "),
          }}
        />
        <View style={{ paddingTop: headerH, paddingHorizontal: pageInset + side, gap: 16 }}>
          <Press
            accessibilityRole="search"
            accessibilityLabel={t("h.search")}
            onPress={() => router.push("/search")}
            scaleOnAndroid
            style={{ flexDirection: "row", alignItems: "center", height: 50, borderRadius: 25, backgroundColor: c.surface, paddingLeft: 18, paddingRight: 6, gap: 10, overflow: "hidden" }}
          >
            <Icon name="search" size={21} color={c.textTertiary} />
            <Txt v="callout" color={c.textTertiary} lines={1} style={{ flex: 1 }}>
              {t("h.search")}
            </Txt>
            <View style={{ width: StyleSheet.hairlineWidth, height: 20, backgroundColor: c.borderStrong }} />
            <IconButton icon="qr" label={t("h.scanCode")} onPress={() => router.push("/tools/qr" as never)} color={c.textSecondary} />
          </Press>

          <Panel style={{ paddingVertical: 16, paddingHorizontal: 6 }}>
            <ToolGrid tools={[...homeTools(useProfile, settings.homeTools), "all"]} size={48} gap={16} />
          </Panel>

          {o.basicMode ? <Banner text={t("m.home.basicMode")} action={{ label: t("m.basic.go"), onPress: leaveBasicMode }} /> : null}
        </View>

        {count > 0 && data ? (
          <ScrollView
            horizontal
            scrollEnabled={!alone}
            showsHorizontalScrollIndicator={false}
            style={{ marginTop: 14 }}
            contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingVertical: 4, gap: 10, ...(alone ? { width: "100%" } : null) }}
          >
            {arriving ? (
              <Arriving wide={alone} />
            ) : null}
            {asked.length > 0 ? (
              <Notice
                art={<ArtIcon name="ask" size={36} />}
                wide={alone}
                title={t("rq.title")}
                body={asked.length > 1 ? t("rq.waiting", { count: asked.length }) : locked(asked[0]!) ? t("rq.locked") : asked[0]!.summary}
                onPress={() => router.push("/requests" as never)}
              />
            ) : null}
            {told.length > 0 ? <Told lines={told} wide={alone} /> : null}
            {waiting.map((w) => (
              <Notice key={w.key} art={w.art} wide={alone} title={w.title} body={`${w.name} · ${whenText(i18n, w.at)}`} action={{ label: t("uf.go"), onPress: w.goOn }} onPress={w.goOn} onClose={w.drop} closeLabel={t("uf.drop")} />
            ))}
            {data.toSort > 0 ? (
              <Notice
                art={<ArtIcon name="pages" size={36} />}
                wide={alone}
                title={t("h.toSort", { count: data.toSort })}
                body={t("h.toSort.body")}
                onPress={() => router.push({ pathname: "/smart/[id]", params: { id: "toSort" } })}
              />
            ) : null}
            {data.expiring.map((r) => (
              <Notice
                key={r.id}
                art={<ArtIcon name="wallet" size={36} />}
                wide={alone}
                title={splitName(r.title).name}
                body={t("m.home.expiringRow", { date: i18n.date(r.dueDate, "short"), relative: i18n.relativeDays(r.dueDate) })}
                tone={r.daysLeft <= 14 ? c.danger : c.warning}
                onPress={() => (r.documentId ? router.push({ pathname: "/document/[id]", params: { id: r.documentId } }) : router.push("/smart/expiring" as never))}
              />
            ))}
            {askNotifications ? (
              <Notice
                art={<ArtIcon name="wallet" size={36} />}
                wide={alone}
                title={t("h.remind.title")}
                body={t("h.remind.body")}
                action={{ label: t("h.remind.yes"), onPress: () => void allowReminders(app) }}
                onClose={() => update((s) => ({ ...s, notifications: { ...s.notifications, asked: true } }))}
                closeLabel={t("common.close")}
              />
            ) : null}
          </ScrollView>
        ) : null}

        <View style={{ paddingHorizontal: pageInset + side, marginTop: 24 }}>
          {empty ? (
            <FirstRun />
          ) : data ? (
            <>
              <SectionTitle title={t("h.recent")} link={t("h.all")} onLink={() => router.navigate("/documents")} />
              <Panel style={{ overflow: "hidden", paddingVertical: 4 }}>
                {data.recent.map((d, i) => (
                  <View key={d.id}>
                    {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 82, marginRight: 14 }} /> : null}
                    <DocLine doc={d} />
                  </View>
                ))}
              </Panel>
              <Txt v="label" center color={c.textTertiary} style={{ marginTop: 18 }}>
                {t("h.free")}
              </Txt>
            </>
          ) : null}
        </View>
      </Animated.ScrollView>

      {/* Fixed top bar: brand and AI; it fills in once content scrolls under it. */}
      <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: headerH }}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: fill, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border }]} />
        <View pointerEvents="box-none" style={{ marginTop: insets.top, height: barHeight, flexDirection: "row", alignItems: "center", paddingHorizontal: pageInset + side, gap: 10 }}>
          <BrandTile size={30} />
          <Txt v="title" header lines={1} style={{ flex: 1, fontSize: 21, lineHeight: 28, fontWeight: "700" }}>
            {t("app.name")}
          </Txt>
          <AiPill />
        </View>
      </View>
    </View>
  );
}

/** The time alone while it is today. */
const whenText = (i18n: AppI18n, at: string): string => (isoDate(new Date(at)) === isoDate(new Date()) ? i18n.moment(at).split(" ").pop()! : i18n.relativeDays(isoDate(new Date(at))));

function AiPill() {
  const { t } = useApp();
  const { c, shadow, scheme } = useTheme();
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={t("ai.title")}
      onPress={() => router.push("/ai" as never)}
      hitSlop={6}
      scaleOnAndroid
      style={{ height: 36, borderRadius: 18, paddingLeft: 6, paddingRight: 13, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: scheme === "dark" ? c.elevated : c.surface, boxShadow: shadow.xs, overflow: "hidden" }}
    >
      <ArtIcon name="ask" size={26} />
      <Txt v="subhead" weight="600" lines={1}>
        {t("ai.title")}
      </Txt>
    </Press>
  );
}

/** Files that come in from the cloud, counted while they do. */
function Arriving({ wide }: { wide: boolean }) {
  const { t, i18n, settings } = useApp();
  const n = useSyncProgress();
  if (!n) return null;
  return (
    <Notice
      art={<ArtIcon name="backup" size={36} />}
      wide={wide}
      title={t("st.fetching", { done: i18n.number(n.done), total: i18n.number(n.total) })}
      body={i18n.storage(settings.sync?.kind ?? "device")}
      onPress={() => router.push("/me/storage" as never)}
    />
  );
}

/** What the user's own server has to tell. A single line leads where it belongs. */
function Told({ lines, wide }: { lines: readonly NewsLine[]; wide: boolean }) {
  const { t } = useApp();
  const wordsOf = useNewsWords();
  const only = lines.length === 1 ? lines[0]! : null;
  const { title, body } = only ? wordsOf(only) : { title: t("nw.count", { count: lines.length }), body: wordsOf(lines[0]!).title };
  return (
    <Notice
      art={only ? <NewsArt line={only} size={34} /> : <HueTile icon="bell" hue="cobalt" size={34} />}
      wide={wide}
      title={title}
      body={body}
      onPress={() => (only?.go && !only.locked ? openNews(only) : router.push("/news" as never))}
      onClose={() => news.saw(lines.map((l) => l.id))}
      closeLabel={t("nw.read")}
    />
  );
}

/** Empty library: what the app does, in one picture, and two ways to start. */
function FirstRun() {
  const { t, useProfile } = useApp();
  const { c } = useTheme();
  return (
    <Panel style={{ overflow: "hidden", alignItems: "center", paddingBottom: 20 }}>
      <View style={{ alignSelf: "stretch", alignItems: "center", paddingTop: 14, backgroundImage: `linear-gradient(180deg, ${c.primarySubtle} 0%, ${c.surface} 100%)` }}>
        <Scene name="hero" width={318} />
      </View>
      <View style={{ paddingHorizontal: 22, gap: 8, alignItems: "center" }}>
        <Txt v="title" center style={{ fontSize: 20, lineHeight: isCjkText() ? 30 : 26 }}>
          {t("h.hero.title")}
        </Txt>
        <Txt v="secondary" center color={c.textSecondary}>
          {t("h.hero.body")}
        </Txt>
      </View>
      <View style={{ alignSelf: "stretch", paddingHorizontal: 20, gap: 10, marginTop: 20 }}>
        <Button kind="hero" icon="scan" title={t("h.hero.scan")} onPress={() => openCamera(useProfile.cameraDefaultMode)} />
        <Button kind="ghost" title={t("h.hero.import")} onPress={() => router.push("/import?from=photos" as never)} />
      </View>
    </Panel>
  );
}
