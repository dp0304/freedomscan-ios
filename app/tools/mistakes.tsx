/**
 * The mistake notebook: what is due today, every question by day and subject, flash-card reviews, and
 * a fresh practice paper. The questions are documents, so search, backup and sync have them too.
 */
import { subjectName } from "@freedomscan/core";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Modal, useWindowDimensions } from "react-native";
import { moveToTrash, restoreFromTrash } from "../../src/lib/library/documents.ts";
import { byDay, comingUp, dueNow, subjectsOf, type Mistake } from "../../src/lib/study/mistakes.ts";
import { isoDate } from "../../src/lib/time.ts";
import { planReviews } from "../../src/native/mistakes.ts";
import { pickImages } from "../../src/native/platform.ts";
import { allowReminders } from "../../src/native/reminders.ts";
import { useApp } from "../../src/state/app.tsx";
import { useMistakes } from "../../src/state/mistakes.ts";
import { Panel, Scene } from "../../src/ui/art.tsx";
import { DocPicker } from "../../src/ui/doc-picker.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Canvas, View } from "../../src/ui/ground.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { BAR_LABEL, Button, Chip, ChipRow, IconButton, Sheet, Txt } from "../../src/ui/kit.tsx";
import { goBack, NavBar } from "../../src/ui/nav-bar.tsx";
import { openCamera } from "../../src/ui/navigate.ts";
import { Press } from "../../src/ui/press.tsx";
import { SettingRow, SettingsPanel } from "../../src/ui/setting-row.tsx";
import { Collect } from "../../src/ui/study/collect.tsx";
import { MistakeCard } from "../../src/ui/study/mistake-card.tsx";
import { MistakeSheet } from "../../src/ui/study/mistake-sheet.tsx";
import { PracticePaper } from "../../src/ui/study/practice-paper.tsx";
import { Review } from "../../src/ui/study/review.tsx";
import { pageInset, radius, themeFor, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";

type Mode = { kind: "book" } | { kind: "review"; items: readonly Mistake[] } | { kind: "paper" } | { kind: "photo"; uri: string };
type Row = { key: string } & ({ day: string } | { m: Mistake });
const ANY = "\u0000";
const WEEK = 7;

export default function Mistakes() {
  const { review, open } = useLocalSearchParams<{ review?: string; open?: string }>();
  const all = useMistakes();
  const [mode, setMode] = useState<Mode>({ kind: "book" });
  const [asked, setAsked] = useState(false);
  const { t } = useApp();
  const book = () => setMode({ kind: "book" });
  useBack(mode.kind === "book" ? null : book);
  // From the daily reminder: straight into the review.
  useEffect(() => {
    if (!review || asked || !all) return;
    setAsked(true);
    const due = dueNow(all, isoDate());
    if (due.length > 0) setMode({ kind: "review", items: due });
  }, [review, asked, all]);

  const hidden = <Stack.Screen options={{ headerShown: false }} />;
  if (mode.kind === "review")
    return (
      <>
        {hidden}
        <Review items={mode.items} onClose={book} />
      </>
    );
  if (mode.kind === "paper") return <PracticePaper all={all ?? []} onClose={book} />;
  if (mode.kind === "photo")
    return (
      <>
        {hidden}
        <Collect title={t("aix.mis.pick")} pages={[{ key: "photo", load: async () => mode.uri }]} current="photo" onBack={book} onDone={(count) => (book(), toast(t("aix.grade.added", { count }), { tone: "success" }))} />
      </>
    );
  return <Book key={open} all={all} first={open} onMode={setMode} />;
}

function Book({ all, first, onMode }: { all: Mistake[] | null; /** The question to show at once. */ first?: string; onMode: (m: Mode) => void }) {
  const app = useApp();
  const { t, i18n, locale, deps, refresh, settings } = app;
  const { c } = useTheme();
  const width = Math.min(useWindowDimensions().width, 640) - pageInset * 2;
  const today = isoDate();
  const [subject, setSubject] = useState(ANY);
  const [open, setOpen] = useState<string | null>(first ?? null);
  const [adding, setAdding] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const list = all ?? [];
  const due = useMemo(() => dueNow(list, today), [all, today]);
  const subjects = useMemo(() => subjectsOf(list), [all]);
  const shown = subjects.some((s) => s.subject === subject) ? list.filter((m) => m.subject === subject) : list;
  const rows = useMemo<Row[]>(() => byDay(shown).flatMap((d) => [{ key: d.day, day: d.day }, ...d.items.map((m) => ({ key: m.id, m }))]), [all, subject]);
  const opened = list.find((m) => m.id === open) ?? null;

  const remove = async (m: Mistake) => {
    if (!deps) return;
    setOpen(null);
    try {
      await moveToTrash(m.id, deps);
      refresh();
      await planReviews(app);
      toast(t("aix.mis.removed"), { label: t("common.undo"), onPress: () => void restoreFromTrash(m.id, deps).then(refresh) });
    } catch (e) {
      toastError(t, e);
    }
  };
  const album = async () => {
    setAdding(false);
    try {
      const [p] = await pickImages(false);
      if (p) onMode({ kind: "photo", uri: p.uri });
    } catch (e) {
      toastError(t, e);
    }
  };
  const ways = (
    <SettingsPanel>
      <SettingRow icon="camera" hue="cobalt" label={t("aix.mis.add.photo")} desc={t("aix.mis.add.photo.d")} onPress={() => (setAdding(false), openCamera("mistake"))} />
      <SettingRow icon="exam" hue="violet" label={t("aix.mis.add.paper")} desc={t("aix.mis.add.paper.d")} onPress={() => (setAdding(false), setChoosing(true))} />
      <SettingRow icon="photos" hue="teal" label={t("aix.mis.add.album")} onPress={() => void album()} />
    </SettingsPanel>
  );
  const picker = (
    <Modal visible={choosing} animationType="slide" onRequestClose={() => setChoosing(false)} statusBarTranslucent navigationBarTranslucent>
      <Canvas>
        <NavBar icon="close" title={t("aix.mis.add.paper")} onBack={() => setChoosing(false)} />
        <DocPicker
          exclude={list.map((m) => m.id)}
          onPick={(d) => {
            setChoosing(false);
            router.push(`/doc/${d.id}/mistakes` as never);
          }}
        />
      </Canvas>
    </Modal>
  );

  if (all && all.length === 0)
    return (
      <ToolScreen title={t("tool2.mistakes")} gap={18}>
        <Panel style={{ alignItems: "center", paddingBottom: 22, gap: 6 }}>
          <Scene name="mistakes" width={250} style={{ marginTop: 14 }} />
          <Txt v="title" center header>
            {t("aix.mis.start")}
          </Txt>
          <Txt v="callout" color={c.textSecondary} center style={{ paddingHorizontal: 24 }}>
            {t("aix.mis.start.d")}
          </Txt>
        </Panel>
        {ways}
        {picker}
      </ToolScreen>
    );
  return (
    <ToolScreen
      title={t("tool2.mistakes")}
      subtitle={all ? t("aix.mis.count", { count: all.length }) : undefined}
      onBack={goBack}
      scroll={false}
      actions={all ? <IconButton size={44} icon="print" label={t("aix.paper.title")} onPress={() => onMode({ kind: "paper" })} /> : null}
      bar={
        all ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind={due.length > 0 ? "secondary" : "hero"} icon="plus" title={t("aix.mis.add")} onPress={() => setAdding(true)} style={{ flex: 1 }} />
            {due.length > 0 ? <Button kind="hero" icon="refresh" title={t("aix.mis.review.n", { count: i18n.number(due.length) })} onPress={() => onMode({ kind: "review", items: due })} style={{ flex: 1.25 }} /> : null}
          </View>
        ) : null
      }
    >
      <FlatList
        keyboardShouldPersistTaps="handled"
        data={all ? rows : []}
        keyExtractor={(r) => r.key}
        initialNumToRender={6}
        windowSize={7}
        contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 4, paddingBottom: 24, alignSelf: "center", width: width + pageInset * 2 }}
        ListHeaderComponent={
          all ? (
            <View style={{ gap: 14, marginBottom: 6 }}>
              <Week all={list} today={today} due={due.length} />
              {settings.notifications.granted ? null : <Remind />}
              {subjects.length > 1 ? (
                <ChipRow scroll>
                  <Chip label={`${t("aix.grade.all")} ${i18n.number(list.length)}`} selected={!subjects.some((s) => s.subject === subject)} onPress={() => setSubject(ANY)} />
                  {subjects.map((s) => (
                    <Chip key={s.subject} label={`${s.subject ? (subjectName(s.subject, locale) ?? s.subject) : t("aix.mis.nosubject")} ${i18n.number(s.count)}`} selected={subject === s.subject} onPress={() => setSubject(s.subject)} />
                  ))}
                </ChipRow>
              ) : null}
            </View>
          ) : undefined
        }
        renderItem={({ item }) =>
          "day" in item ? (
            <Txt v="footnote" color={c.textTertiary} header style={{ marginTop: 12, marginBottom: 8 }}>
              {item.day === today ? t("aix.mis.today") : i18n.date(item.day)}
            </Txt>
          ) : (
            <View style={{ marginBottom: 12 }}>
              <MistakeCard m={item.m} width={width} onPress={() => setOpen(item.m.id)} />
            </View>
          )
        }
      />
      <Sheet visible={adding} onClose={() => setAdding(false)} title={t("aix.mis.add")} closeLabel={t("common.close")} background={c.bg}>
        {ways}
      </Sheet>
      <MistakeSheet mistake={opened} onClose={() => setOpen(null)} onReview={(m) => (setOpen(null), onMode({ kind: "review", items: [m] }))} onRemove={(m) => void remove(m)} />
      {picker}
    </ToolScreen>
  );
}

/** "Mon", "週一". Noon keeps the day the same in every time zone. */
const weekday = (day: string, locale: string) => new Date(`${day}T12:00:00`).toLocaleDateString(locale, { weekday: "short" });

/** What waits today and in the next days. */
function Week({ all, today, due }: { all: readonly Mistake[]; today: string; due: number }) {
  const { t, i18n, locale } = useApp();
  const { c, scheme } = useTheme();
  const own = themeFor(scheme, "surface").fx;
  const days = useMemo(() => comingUp(all, today, WEEK), [all, today]);
  const most = Math.max(1, ...days.map((d) => d.count));
  const mastered = all.filter((m) => m.schedule.status === "mastered").length;
  return (
    <Panel style={{ padding: 18, gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="title" header>
            {due > 0 ? t("aix.mis.today.n", { count: i18n.number(due) }) : t("aix.mis.today.none")}
          </Txt>
          <Txt v="footnote" color={c.textSecondary}>
            {t("aix.mis.mastered", { count: i18n.number(mastered), total: i18n.number(all.length) })}
          </Txt>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }} accessible accessibilityLabel={days.map((d) => `${i18n.date(d.day)}: ${i18n.number(d.count)}`).join(", ")}>
        {days.map((d, i) => (
          <View key={d.day} style={{ flex: 1, alignItems: "center", gap: 5 }}>
            <Txt v="label" color={i === 0 ? c.warning : c.textSecondary} tabular style={{ opacity: d.count ? 1 : 0 }}>
              {i18n.number(d.count)}
            </Txt>
            <View collapsable={false} style={{ width: 22, height: 6 + (d.count / most) * 34, borderRadius: 6, backgroundColor: d.count === 0 ? c.bgSecondary : undefined, backgroundImage: d.count === 0 ? undefined : i === 0 ? own.barNow : own.bar }} />
            <Txt v="label" color={i === 0 ? c.text : c.textTertiary} lines={1} maxScale={BAR_LABEL} fit style={{ fontWeight: i === 0 ? "600" : "400" }}>
              {i === 0 ? t("aix.mis.today") : weekday(d.day, locale)}
            </Txt>
          </View>
        ))}
      </View>
    </Panel>
  );
}

/** Reviews only help when somebody remembers them. */
function Remind() {
  const app = useApp();
  const { t } = app;
  const { c } = useTheme();
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const on = async () => {
    if (await allowReminders(app, true)) toast(t("aix.mis.remind.on"), { tone: "success" });
    else setGone(true);
  };
  return (
    <Press ground="surface" accessibilityRole="button" accessibilityLabel={t("aix.mis.remind")} onPress={() => void on()} feedback="highlight" style={{ minHeight: 54, borderRadius: radius.card, backgroundColor: c.primarySubtle, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 }}>
      <Icon name="alarm" size={20} color={c.primaryText} />
      <Txt v="subhead" weight="600" color={c.primaryText} style={{ flex: 1 }}>
        {t("aix.mis.remind")}
      </Txt>
      <Icon name="chevron" size={18} color={c.primaryText} />
    </Press>
  );
}
