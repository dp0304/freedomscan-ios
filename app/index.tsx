/**
 * Home: the paper that was just scanned with what to do next, the other papers below it, and one field at the bottom for
 * everything else. What is due says so under its paper. Scans and edits nobody saved yet come back with "Continue".
 */
import { Redirect, router } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { Animated, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { splitName } from "../src/lib/doc-line.ts";
import type { EditNote } from "../src/lib/edit-note.ts";
import { firstWord, homeView, isJustNow, ROWS, SHELF, SOON_DAYS, type Word } from "../src/lib/home.ts";
import { pagePictureUri } from "../src/lib/library/pages.ts";
import type { ListedDocument } from "../src/lib/library/types.ts";
import { isOnboardingComplete, permissionsAllowed, shouldAskNotifications } from "../src/lib/onboarding.ts";
import type { CaptureSession } from "../src/lib/session.ts";
import { comingUp, dueDays } from "../src/lib/smart.ts";
import { NEXT_STEPS, suggestTools } from "../src/lib/suggest.ts";
import { useLeftEdits } from "../src/native/edit-notes.ts";
import { news, useNews } from "../src/native/news.ts";
import { allowReminders } from "../src/native/reminders.ts";
import { useRequests } from "../src/native/requests.ts";
import { useUnfinished } from "../src/native/unfinished.ts";
import { useApp, useArriving, useBackupTrouble, useSyncProgress } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { AddSheet } from "../src/ui/add-sheet.tsx";
import { leaveBasicMode } from "../src/ui/basic-mode.tsx";
import { continueScan, throwScanAway } from "../src/ui/capture/unfinished.ts";
import { columnsIn, useColumn } from "../src/ui/column.tsx";
import { cameIn, openDoc, openMenu, usePagePicture, useThumbUri } from "../src/ui/doc-row.tsx";
import { goOnEditing, throwEditAway } from "../src/ui/editor/left.tsx";
import { Canvas } from "../src/ui/ground.tsx";
import { HomeBar, useBarRoom } from "../src/ui/home-bar.tsx";
import { Icon } from "../src/ui/icons.tsx";
import { IconButton, Txt } from "../src/ui/kit.tsx";
import { openCamera, openToolOn } from "../src/ui/navigate.ts";
import { PaperThumb } from "../src/ui/paper.tsx";
import { Press, spokenActions } from "../src/ui/press.tsx";
import { BigTitle } from "../src/ui/screen.tsx";
import { openNews, useNewsWords } from "../src/ui/server/news-row.tsx";
import { useRequestPapers } from "../src/ui/server/request-card.tsx";
import { ShelfPaper, useUnderName } from "../src/ui/shelf.tsx";
import { isCjkText, onBrand, pageInset, useTheme } from "../src/ui/theme.ts";

/** A little more air at the sides than other screens: the papers have no cards around them. */
const INSET = pageInset + 4;
const GAP = 20;

export default function Index() {
  const { settings } = useApp();
  return isOnboardingComplete(settings.onboarding) ? <Home /> : <Redirect href="/onboarding" />;
}

/** A scan or an edit that was not finished. */
interface Left {
  key: string;
  at: string;
  /** What it is, and what it is called. */
  state: string;
  name: string;
  pages: number;
  uri: string | null;
  /** The same page with more pixels, for the large paper. */
  sharp: string | null;
  goOn: () => void;
  drop: () => void;
}

function Home() {
  const app = useApp();
  const { t, i18n, library, settings } = app;
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, side } = useColumn();
  const room = useBarRoom();
  const thumb = useThumbUri();
  const scans = useUnfinished();
  const edits = useLeftEdits();
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const y = useRef(new Animated.Value(0)).current;
  const data = useLibraryQuery(
    async () => {
      if (!library) return null;
      const { repo } = library;
      const [recent, count, toSort, reminders, edited] = await Promise.all([
        // Exercises kept in the mistakes book are looked up there.
        repo.listDocuments({ sort: "captured_at", notType: "mistake", limit: SHELF + 1 }),
        repo.countDocuments(),
        repo.countDocuments({ needsReview: true }),
        repo.listReminders(comingUp(new Date(), SOON_DAYS)),
        Promise.all(
          edits.map(async (note) => {
            const doc = await repo.getDocument(note.docId);
            return { note, doc, sharp: doc && (await pagePictureUri(library.files, doc)) };
          }),
        ),
      ]);
      const due = dueDays(reminders);
      const known = new Map(recent.map((d) => [d.id, d]));
      const soon = await Promise.all([...due.keys()].map(async (id): Promise<ListedDocument | null> => known.get(id) ?? (await repo.getDocument(id))));
      return {
        recent,
        count,
        toSort,
        days: Object.fromEntries(due),
        soon: soon.filter((d): d is ListedDocument => d !== null && !d.trashedAt),
        edited: edited.flatMap(({ note, doc, sharp }) => (doc && !doc.trashedAt ? [{ note, doc: doc as ListedDocument, sharp }] : [])),
      };
    },
    [library, edits],
    null,
  );

  const scanLeft = (s: CaptureSession): Left => ({
    key: s.id,
    at: s.startedAt,
    state: t("uf.title", { count: s.pages.length }),
    name: s.title ?? i18n.mode(s.mode),
    pages: s.pages.length,
    uri: s.pages[0]?.thumbUri ?? null,
    sharp: s.pages[0]?.outputUri ?? null,
    goOn: () => void continueScan(app, s.id),
    drop: () => throwScanAway(t, s.id, s.pages.length),
  });
  const editLeft = ({ note, doc, sharp }: { note: EditNote; doc: ListedDocument; sharp: string | null }): Left => ({
    key: `${note.docId}.${note.kind}`,
    at: note.at,
    state: t(`el.${note.kind}`),
    name: splitName(doc.title).name,
    pages: 1,
    uri: thumb(doc),
    sharp,
    goOn: () => goOnEditing(note),
    drop: () => throwEditAway(t, note),
  });
  // A scan that waits shows at once; the library may take a moment longer to open.
  const view = homeView({ waiting: [...scans.map(scanLeft), ...(data?.edited ?? []).map(editLeft)], recent: data?.recent ?? [], due: data?.soon ?? [] });
  const rows = all ? view.waiting : view.waiting.slice(0, ROWS);
  const hidden = view.waiting.length - rows.length;

  const inner = width - INSET * 2;
  const columns = columnsIn(inner, 132, GAP, 3);
  const cell = Math.floor((inner - GAP * (columns - 1)) / columns);
  const empty = data !== null && view.first === null;
  const fill = y.interpolate({ inputRange: [4, 24], outputRange: [0, 1], extrapolate: "clamp" });

  return (
    <Canvas>
      <Animated.ScrollView
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true })}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingTop: insets.top + 6, paddingBottom: insets.bottom + room, paddingHorizontal: INSET + side }}
      >
        <View style={{ flexDirection: "row", justifyContent: "flex-end", marginRight: 12 - INSET, zIndex: 1 }}>
          <IconButton icon="importImage" label={t("hm.import")} color={c.text} size={48} onPress={() => setAdding(true)} />
          <IconButton icon="documents" label={t("hm.files")} color={c.text} size={48} onPress={() => router.push("/documents")} />
          <MeButton />
        </View>
        {empty ? (
          <Empty />
        ) : (
          <View style={{ gap: 28, marginTop: -16 }}>
            {view.first?.kind === "waiting" ? <LeftFirst left={view.first.item} width={inner} /> : view.first ? <DocFirst doc={view.first.doc} due={data?.days[view.first.doc.id]} width={inner} /> : null}
            <View style={{ gap: 10 }}>
              {rows.map((x) => (
                <LeftRow key={x.key} left={x} />
              ))}
              {hidden > 0 ? <Line text={t("hm.waiting.more", { count: hidden })} onPress={() => setAll(true)} /> : null}
              {data ? <WordLine /> : null}
            </View>
            {data ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: GAP, rowGap: GAP }}>
                {view.shelf.map((d) => (
                  <ShelfPaper key={d.id} doc={d} width={cell} height={Math.round(cell * 1.31)} due={data.days[d.id]} />
                ))}
              </View>
            ) : null}
            {data && data.count > 1 ? (
              <View style={{ gap: 10 }}>
                {data.toSort > 0 ? <Line text={t("hm.toSort", { count: data.toSort })} onPress={() => router.push({ pathname: "/smart/[id]", params: { id: "toSort" } })} /> : null}
                <Line text={t("hm.filesCount", { count: i18n.number(data.count) })} onPress={() => router.push("/documents")} />
              </View>
            ) : null}
          </View>
        )}
      </Animated.ScrollView>
      <Animated.View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, height: insets.top, backgroundColor: c.bgTop, opacity: fill }} />
      {/* Before the library has answered: as it was the last time, so that the button doesn't come and go. */}
      <HomeBar scan={data ? !empty : settings.firstDocumentSavedAt !== null} />
      <AddSheet visible={adding} folders={false} onClose={() => setAdding(false)} />
    </Canvas>
  );
}

/** Everything that is not a document: settings, storage, the trash. A dot when something there needs a look. */
function MeButton() {
  const { t } = useApp();
  const { c } = useTheme();
  const trouble = useBackupTrouble();
  return (
    <View>
      <IconButton icon="me" label={trouble ? `${t("nav.me")}, ${t("me2.backupLook")}` : t("nav.me")} color={c.text} size={48} onPress={() => router.push("/me")} />
      {trouble ? <View pointerEvents="none" style={{ position: "absolute", right: 9, top: 9, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: c.bgTop, backgroundColor: c.badge }} /> : null}
    </View>
  );
}

/** The first paper and what stands beside it. Very large type goes below it instead. */
function First({ uri, sharp, seed, pages, width, name, under, urgent, label, onPress, onLongPress, children }: { uri: string | null; sharp?: string | null; seed: string; pages: number; width: number; name: string; under: string; urgent?: boolean; label: string; onPress: () => void; onLongPress?: () => void; children: ReactNode }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { fontScale } = useWindowDimensions();
  const paper = Math.min(210, Math.round(width * 0.483));
  const below = fontScale > 1.45;
  return (
    <View style={below ? { gap: 16 } : { flexDirection: "row", gap: 24 }}>
      <Press accessibilityRole="button" accessibilityLabel={label} {...(onLongPress ? spokenActions([{ label: t("common.more"), run: onLongPress }]) : {})} onPress={onPress} onLongPress={onLongPress} ripple={false} scaleOnAndroid style={{ alignSelf: "flex-start" }}>
        <PaperThumb uri={uri} sharp={sharp} width={paper} crop={Math.round(paper * 1.5)} pages={pages} seed={seed} />
      </Press>
      <View style={{ flex: below ? undefined : 1, paddingTop: below ? 0 : 30 }}>
        <Txt v="title" lines={3} maxScale={1.6} style={{ fontSize: 23, lineHeight: isCjkText() ? 32 : 29, fontWeight: "400" }}>
          {name}
        </Txt>
        <Txt v="secondary" color={urgent ? c.warning : c.textSecondary} weight={urgent ? "500" : undefined} style={{ marginBottom: 20 }}>
          {under}
        </Txt>
        <View style={{ gap: 10 }}>{children}</View>
      </View>
    </View>
  );
}

function DocFirst({ doc, due, width }: { doc: ListedDocument; due: string | undefined; width: number }) {
  const { t, i18n } = useApp();
  const uri = useThumbUri();
  const sharp = usePagePicture(doc);
  const line = useUnderName(doc, due);
  const { name } = splitName(doc.title);
  const scanned = doc.meta.source.kind === "camera" || doc.meta.source.kind === "photos";
  const under = line.urgent ? line.text : isJustNow(doc.capturedAt, new Date()) ? t(scanned ? "hm.just.scanned" : "hm.just.added") : cameIn(i18n, doc.capturedAt);
  return (
    <First uri={uri(doc)} sharp={sharp} seed={doc.id} pages={doc.pages} width={width} name={name} under={under} urgent={line.urgent} label={`${doc.title}, ${under}`} onPress={() => openDoc(doc.id)} onLongPress={() => openMenu(doc.id)}>
      {suggestTools(doc)
        .slice(0, NEXT_STEPS)
        .map((id) => (
          <Step key={id} title={t(`do.${id}`)} onPress={() => openToolOn(id, doc.id)} />
        ))}
    </First>
  );
}

function LeftFirst({ left, width }: { left: Left; width: number }) {
  const { t } = useApp();
  return (
    <First uri={left.uri} sharp={left.sharp} seed={left.key} pages={left.pages} width={width} name={left.name} under={left.state} label={`${left.name}, ${left.state}`} onPress={left.goOn}>
      <Step title={t("uf.go")} strong onPress={left.goOn} />
      <Step title={t("uf.drop")} plain onPress={left.drop} />
    </First>
  );
}

/** One thing to do with the paper beside it. */
function Step({ title, strong, plain, onPress }: { title: string; /** The one that is meant. */ strong?: boolean; /** Leads nowhere else. */ plain?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press ground={strong ? "surface" : undefined} accessibilityRole="button" accessibilityLabel={title} onPress={onPress} hitSlop={{ top: 2, bottom: 2 }} scaleOnAndroid style={{ minHeight: 44, borderRadius: 22, backgroundColor: strong ? c.surface : plain ? "transparent" : c.quiet, flexDirection: "row", alignItems: "center", paddingLeft: 18, paddingRight: 12, paddingVertical: 8, overflow: "hidden" }}>
      <Txt v="callout" weight={strong ? "600" : "500"} color={plain ? c.textSecondary : c.text} lines={2} style={{ flex: 1 }}>
        {title}
      </Txt>
      {plain ? null : <Icon name="chevron" size={20} color={c.textTertiary} />}
    </Press>
  );
}

/** More scans and edits that wait, each with its own way on. */
function LeftRow({ left }: { left: Left }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderRadius: 28, backgroundColor: c.quiet, paddingRight: 6 }}>
      <Press accessibilityRole="button" accessibilityLabel={`${t("uf.go")}, ${left.name}, ${left.state}`} onPress={left.goOn} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 14, minHeight: 64, paddingLeft: 16, paddingVertical: 10, borderRadius: 28, overflow: "hidden" }}>
        <PaperThumb uri={left.uri} width={34} maxHeight={44} seed={left.key} />
        <View style={{ flex: 1 }}>
          <Txt v="secondary" weight="500" lines={2}>
            {left.name}
          </Txt>
          <Txt v="footnote" color={c.textSecondary} lines={2}>
            {left.state}
          </Txt>
        </View>
        <Txt v="secondary" weight="600" color={c.primary} maxScale={1.4}>
          {t("uf.go")}
        </Txt>
      </Press>
      <IconButton icon="close" label={`${t("uf.drop")}, ${left.name}`} color={c.textTertiary} onPress={left.drop} />
    </View>
  );
}

/** A line that leads somewhere; with `onClose` it can also be sent away. */
function Line({ text, action, onPress, onClose, closeLabel }: { text: string; action?: string; onPress: () => void; onClose?: () => void; closeLabel?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderRadius: 26, backgroundColor: c.quiet, paddingRight: onClose ? 6 : 0 }}>
      <Press accessibilityRole="button" accessibilityLabel={action ? `${text} ${action}` : text} onPress={onPress} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 26, overflow: "hidden" }}>
        <Txt v="secondary" lines={3} style={{ flex: 1 }}>
          {text}
        </Txt>
        {action ? (
          <Txt v="secondary" weight="600" color={c.primary} maxScale={1.4}>
            {action}
          </Txt>
        ) : (
          <Icon name="chevron" size={20} color={c.textTertiary} />
        )}
      </Press>
      {onClose ? <IconButton icon="close" label={closeLabel ?? ""} color={c.textTertiary} onPress={onClose} /> : null}
    </View>
  );
}

/** What the app itself has to say, one thing at a time (`firstWord`). */
function WordLine() {
  const app = useApp();
  const { t, i18n, settings, update } = app;
  const o = settings.onboarding;
  const asked = useRequests().list?.filter((r) => r.status === "pending") ?? [];
  const { locked } = useRequestPapers();
  const told = useNews().lines?.filter((l) => l.fresh) ?? [];
  const wordsOf = useNewsWords();
  const arriving = useArriving();
  const files = useSyncProgress();
  const word: Word | null = firstWord({
    requests: asked.length > 0,
    arriving: arriving && files !== null,
    basic: o.basicMode,
    news: told.length > 0,
    remind: permissionsAllowed(o, "notifications") && shouldAskNotifications({ onboarding: o, firstDocumentSavedAt: settings.firstDocumentSavedAt, notificationsAsked: settings.notifications.asked || settings.notifications.granted }),
  });
  switch (word) {
    case "requests":
      return <Line text={asked.length > 1 ? `${t("rq.title")}: ${t("rq.waiting", { count: asked.length })}` : locked(asked[0]!) ? t("rq.locked") : asked[0]!.summary} action={t("hm.look")} onPress={() => router.push("/requests" as never)} />;
    case "arriving":
      return <Line text={t("st.fetching", { done: i18n.number(files!.done), total: i18n.number(files!.total) })} onPress={() => router.push("/me/storage")} />;
    case "basic":
      return <Line text={t("m.home.basicMode")} action={t("m.basic.go")} onPress={leaveBasicMode} />;
    case "news": {
      const only = told.length === 1 ? told[0]! : null;
      return (
        <Line
          text={only ? wordsOf(only).title : t("nw.count", { count: told.length })}
          action={t("hm.look")}
          onPress={() => (only?.go && !only.locked ? openNews(only) : router.push("/news" as never))}
          onClose={() => news.saw(told.map((l) => l.id))}
          closeLabel={t("nw.read")}
        />
      );
    }
    case "remind":
      return <Line text={t("h.remind.title")} action={t("h.remind.yes")} onPress={() => void allowReminders(app)} onClose={() => update((s) => ({ ...s, notifications: { ...s.notifications, asked: true } }))} closeLabel={t("common.close")} />;
    default:
      return null;
  }
}

/** Nothing there yet: one page to scan, or one to choose. */
function Empty() {
  const { t, useProfile } = useApp();
  const { c, shadow, fx } = useTheme();
  return (
    <View style={{ marginTop: 48, gap: 12 }}>
      <BigTitle>{t("hm.empty")}</BigTitle>
      <Txt color={c.textSecondary} room={18} style={{ marginBottom: 32 }}>
        {t("hm.empty.d")}
      </Txt>
      <Press accessibilityRole="button" accessibilityLabel={t("hm.empty.scan")} onPress={() => openCamera(useProfile.cameraDefaultMode)} scaleOnAndroid style={{ minHeight: 76, borderRadius: 38, backgroundColor: c.accent, boxShadow: `${shadow.md}, ${fx.highlight}`, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 24, overflow: "hidden" }}>
        <Icon name="scan" size={28} color={onBrand} />
        <Txt v="title" color={onBrand} lines={1} fit maxScale={1.4} style={{ fontSize: 21 }}>
          {t("hm.empty.scan")}
        </Txt>
      </Press>
      <Press ground="surface" accessibilityRole="button" accessibilityLabel={t("hm.empty.photo")} onPress={() => router.push("/import?from=photos" as never)} scaleOnAndroid style={{ minHeight: 64, borderRadius: 32, backgroundColor: c.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 24, overflow: "hidden" }}>
        <Icon name="photos" size={24} color={c.textSecondary} />
        <Txt v="headline" lines={1} fit maxScale={1.4}>
          {t("hm.empty.photo")}
        </Txt>
      </Press>
      <Press accessibilityRole="button" accessibilityLabel={t("hm.empty.file")} onPress={() => router.push("/import?from=files" as never)} style={{ minHeight: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, overflow: "hidden" }}>
        <Txt v="callout" color={c.textSecondary} center>
          {t("hm.empty.file")}
        </Txt>
      </Press>
    </View>
  );
}
