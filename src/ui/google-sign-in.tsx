/** Connecting Google Drive: what it means, then Google's own page in the browser. Nothing is typed in here. */
import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { folderIsThere, placeOf } from "../lib/google/drive.ts";
import { leftPlace } from "../lib/google/left.ts";
import { newId } from "../lib/ids.ts";
import type { SyncSettings } from "../lib/settings.ts";
import { accountLabel, syncRootPath } from "../lib/sync/targets.ts";
import { finishGoogle, googleReady, onGoogleAnswer, openGoogle, takeGoogleAnswer, type GoogleLogin } from "../native/google.ts";
import { forgetPlace, resumeGoogle, saveCredentials, syncController } from "../native/sync.ts";
import { useApp } from "../state/app.tsx";
import { Panel, Scene, useHue } from "./art.tsx";
import { ask } from "./ask.tsx";
import { googleErrorText } from "./errors.ts";
import { Canvas, Surface } from "./ground.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Banner, Button, Txt } from "./kit.tsx";
import { goBack, NavBar, useUnder } from "./nav-bar.tsx";
import { pageInset, radius, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";

const FACTS: readonly { icon: IconName; text: string }[] = [
  { icon: "lock", text: "gg.fact.browser" },
  { icon: "folder", text: "gg.fact.files" },
  { icon: "device", text: "gg.fact.optional" },
];

export function GoogleSignIn({ now }: { /** The Google Drive that is connected already. */ now: SyncSettings | null }) {
  const { t, settings, update, library } = useApp();
  const { c } = useTheme();
  const tone = useHue("sky");
  const insets = useSafeAreaInsets();
  const { under, onScroll } = useUnder();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  /** The answer is being looked at: coming back from the browser without one is something else. */
  const finishing = useRef(false);
  const answered = useRef(false);
  const root = library?.rootName ?? "";

  /** `old`: what is connected until now, another account or a folder that is gone (`gone`). */
  const connectNew = async (login: GoogleLogin, old: SyncSettings | null, gone: boolean) => {
    const left = gone ? undefined : settings.googleLeft.find((l) => l.accountId === login.accountId);
    const { folderId, again } = await placeOf(login.session.fetch, left, root);
    const targetId = newId();
    if (again) await resumeGoogle(library, again, targetId, login.session.fetch);
    if (old) await syncController.disconnect(old, library, { again: !gone });
    await saveCredentials(targetId, { ...login.keys });
    update((before) => {
      const s = old ? leftPlace(before, { again: !gone }) : before;
      return {
        ...s,
        onboarding: { ...s.onboarding, storage: "google_drive", storageChosenLater: false },
        googleLeft: s.googleLeft.filter((l) => l.accountId !== login.accountId),
        sync: { targetId, kind: "google_drive", rootPath: syncRootPath("google_drive", root), accountLabel: accountLabel("google_drive", { to: login.email, folder: root }), connectedAt: new Date().toISOString(), lastSyncAt: null, adopted: false, google: { accountId: login.accountId, folderId } },
      };
    });
    if (left) void forgetPlace(library, left.targetId).catch(() => undefined);
    toast(t("m.sync.connected"), { tone: "success" });
    goBack();
  };
  const fail = (e: unknown) => setNote({ kind: "error", text: googleErrorText(t, e) });
  const later = (go: () => Promise<void>) => () => {
    setBusy(true);
    void go()
      .catch(fail)
      .finally(() => setBusy(false));
  };

  const finish = async (address: string) => {
    if (finishing.current) return;
    finishing.current = answered.current = true;
    setBusy(true);
    setNote(null);
    try {
      const login = await finishGoogle(address);
      if (!now) return await connectNew(login, null, false);
      if (now.google?.accountId !== login.accountId) {
        return ask(t("sv.other.title"), t("sv.other.body", { old: now.accountLabel, new: login.email }), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("sv.other.go"), onPress: later(() => connectNew(login, now, false)) },
        ]);
      }
      const there = await folderIsThere(login.session.fetch, now.google.folderId);
      await saveCredentials(now.targetId, { ...login.keys });
      syncController.renew();
      if (!there) {
        return ask(t("gg.new.title"), t("gg.new.body"), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("gg.new.go"), onPress: later(() => connectNew(login, now, true)) },
        ]);
      }
      toast(t("sv.back"), { tone: "success" });
      goBack();
    } catch (e) {
      fail(e);
    } finally {
      finishing.current = false;
      setBusy(false);
    }
  };
  const latest = useRef(finish);
  latest.current = finish;
  useEffect(() => {
    const look = () => {
      const address = takeGoogleAnswer();
      if (address) void latest.current(address);
    };
    // Also what came while this screen was not there: Android may have ended the app behind the browser.
    look();
    return onGoogleAnswer(look);
  }, []);

  const start = async () => {
    answered.current = false;
    setNote(null);
    setBusy(true);
    try {
      await openGoogle(now?.accountLabel.split(" · ")[0]);
      if (!answered.current) setNote({ kind: "info", text: t("gg.cancelled") });
    } catch (e) {
      fail(e);
    } finally {
      if (!finishing.current) setBusy(false);
    }
  };

  return (
    <Canvas>
      <NavBar title={t(now ? "sv.signInAgain" : "gg.title")} line={under} />
      <ScrollView onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 8, paddingBottom: insets.bottom + 28, gap: 18, width: "100%", maxWidth: 560, alignSelf: "center" }}>
        <Surface style={{ flexDirection: "row", alignItems: "center", borderRadius: radius.card, overflow: "hidden", backgroundColor: tone.tint, backgroundImage: tone.css }}>
          <Scene name="backup" width={148} style={{ marginLeft: -14, marginVertical: 8 }} />
          <Txt v="footnote" color={c.text} style={{ flex: 1, paddingRight: 16, paddingVertical: 14 }}>
            {t("gg.note", { root })}
          </Txt>
        </Surface>
        <Panel style={{ padding: 16, gap: 14 }}>
          {FACTS.map((f) => (
            <View key={f.text} style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ paddingTop: 1 }}>
                <Icon name={f.icon} size={20} color={c.textSecondary} />
              </View>
              <Txt v="callout" style={{ flex: 1 }}>
                {t(f.text)}
              </Txt>
            </View>
          ))}
        </Panel>
        {googleReady ? null : <Banner kind="warning" title={t("gg.notConfigured.title")} text={t("gg.notConfigured")} />}
        {note ? <Banner kind={note.kind} text={note.text} /> : null}
        <Button title={t("gg.signIn")} icon="externalLink" loading={busy} disabled={!googleReady} onPress={() => void start()} />
        <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 4 }}>
          {t("gg.keys")}
        </Txt>
      </ScrollView>
    </Canvas>
  );
}
