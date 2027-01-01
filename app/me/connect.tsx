/**
 * Connecting a backup place of one's own: Google Drive by signing in with Google; NAS or WebDAV, Nutstore, S3 with address
 * and password; an own server with a code. With `again`, the place that is connected already: its password, its key or its address has changed.
 */
import type { StorageKind } from "@freedomscan/schema";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { newId } from "../../src/lib/ids.ts";
import type { SyncSettings } from "../../src/lib/settings.ts";
import { accountLabel, credentialFields, isCredentialKind, isGoogle, isServerKind, normalizeCredentials, samePlace, syncRootPath, type CredentialKind, type Credentials } from "../../src/lib/sync/targets.ts";
import { buildProvider, loadCredentials, saveCredentials, syncController, testAgain, testConnection } from "../../src/native/sync.ts";
import { backupOptions } from "../../src/lib/region.ts";
import { useApp } from "../../src/state/app.tsx";
import { Panel, Scene, useHue } from "../../src/ui/art.tsx";
import { ask } from "../../src/ui/ask.tsx";
import { BasicModeNote, useBasicMode } from "../../src/ui/basic-mode.tsx";
import { syncErrorText } from "../../src/ui/errors.ts";
import { GoogleSignIn } from "../../src/ui/google-sign-in.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { Banner, Button, EmptyState, TextField, Txt, useKeyboardHeight } from "../../src/ui/kit.tsx";
import { BarScreen, goBack, NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { ServerSignIn } from "../../src/ui/server/sign-in.tsx";
import { pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

export default function Connect() {
  const { kind: raw, again } = useLocalSearchParams<{ kind?: string; again?: string }>();
  const { t, settings, library, profile } = useApp();
  const { c } = useTheme();
  const kind = (raw ?? "") as StorageKind;
  if (useBasicMode())
    return (
      <BarScreen bar={{ title: t("st.backup") }}>
        <BasicModeNote />
      </BarScreen>
    );
  // (Any address can name a place. This one opens only where it is offered, and not on top of another that is connected.)
  if (library && isGoogle(kind) && (settings.sync ? settings.sync.kind === kind : backupOptions(profile).some((s) => s.kind === kind))) return <GoogleSignIn now={settings.sync} />;
  if (library && isServerKind(kind)) return <ServerSignIn again={again && isServerKind(settings.sync?.kind) ? settings.sync : null} />;
  if (library && isCredentialKind(kind)) return <ByPassword kind={kind} again={again && settings.sync?.kind === kind ? settings.sync : null} />;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={t("st.backup")} />
      <EmptyState icon="cloud" title={t("m.common.unavailable")} />
    </View>
  );
}

function ByPassword({ kind, again }: { kind: CredentialKind; /** The place that is connected, when it does not let the app in any more. */ again: SyncSettings | null }) {
  const { t, i18n, update, library } = useApp();
  const { c } = useTheme();
  const tone = useHue("sky");
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { under, onScroll } = useUnder();
  const [values, setValues] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(!again);
  const old = useRef<Credentials | null>(null);
  const fields = credentialFields(kind);
  const name = i18n.storage(kind);
  const rootPath = again?.rootPath ?? syncRootPath(kind, library?.rootName ?? "");

  useEffect(() => {
    if (!again) return;
    // Everything is filled in but what is secret.
    void loadCredentials(again.targetId)
      .catch(() => null)
      .then((k) => {
        old.current = k;
        if (k) setValues(Object.fromEntries(fields.filter((f) => !f.secret).map((f) => [f.key, k[f.key] ?? ""])));
        setReady(true);
      });
  }, []);

  /** A place that was not connected so far. */
  const connectNew = async (credentials: Credentials) => {
    await testConnection(buildProvider({ kind, rootPath }, credentials), rootPath);
    if (again) await syncController.disconnect(again, library);
    const targetId = newId();
    await saveCredentials(targetId, credentials);
    update((s) => ({
      ...s,
      onboarding: { ...s.onboarding, storage: kind, storageChosenLater: false },
      sync: { targetId, kind, rootPath, accountLabel: accountLabel(kind, credentials), connectedAt: new Date().toISOString(), lastSyncAt: null, adopted: false },
    }));
    toast(t("m.sync.connected"), { tone: "success" });
    goBack();
  };
  const attempt = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(syncErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    const { credentials, missing: empty } = normalizeCredentials(kind, values);
    setMissing(empty);
    setError(null);
    if (empty.length) return;
    if (!again) return attempt(() => connectNew(credentials));
    const label = accountLabel(kind, credentials);
    // A phone that was set up from the backup of an old one has no keys: then what was written under the name has to do.
    if (old.current ? !samePlace(kind, old.current, credentials) : again.accountLabel !== label) {
      return ask(t("m.sync.otherPlace"), t("sv.other.body", { old: again.accountLabel, new: label }), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("sv.other.go"), onPress: () => void attempt(() => connectNew(credentials)) },
      ]);
    }
    return attempt(async () => {
      await testAgain(buildProvider({ kind, rootPath }, credentials), rootPath);
      await saveCredentials(again.targetId, credentials);
      update((s) => (s.sync?.targetId === again.targetId ? { ...s, sync: { ...s.sync, accountLabel: label } } : s));
      syncController.renew();
      toast(t("m.sync.again.done"), { tone: "success" });
      goBack();
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={again ? t(kind === "s3" ? "m.sync.again.key" : "m.sync.again.password") : t("m.sync.connectTitle", { name })} line={under} />
      <ScrollView
        onScroll={onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 8, paddingBottom: Math.max(keyboard, insets.bottom) + 28, gap: 18, width: "100%", maxWidth: 560, alignSelf: "center" }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", borderRadius: radius.card, overflow: "hidden", backgroundColor: tone.tint, backgroundImage: tone.css }}>
          <Scene name="backup" width={148} style={{ marginLeft: -14, marginVertical: 8 }} />
          <Txt v="footnote" color={c.text} style={{ flex: 1, paddingRight: 16, paddingVertical: 14 }}>
            {again ? t("m.sync.again.note") : t("m.sync.folderNote", { root: rootPath.slice(1) })}
          </Txt>
        </View>
        <Panel style={{ padding: 16, gap: 16 }}>
          {fields.map((f, i) => (
            <TextField
              // The place for the password is ready to type in once the rest is there.
              key={ready ? f.key : `${f.key} empty`}
              autoFocus={Boolean(again && ready && f.secret)}
              label={t(f.label)}
              value={values[f.key] ?? ""}
              onChangeText={(v) => {
                setValues((o) => ({ ...o, [f.key]: v }));
                setError(null);
                if (missing.includes(f.key)) setMissing((m) => m.filter((k) => k !== f.key));
              }}
              error={missing.includes(f.key) ? t("m.sync.needed") : null}
              helper={kind === "jianguoyun" && f.secret ? t("m.sync.jianguoyunHint") : f.keyboard === "url" && /^http:/i.test((values[f.key] ?? "").trim()) ? t("m.sync.plain") : undefined}
              secure={f.secret}
              revealLabel={t("m.sync.reveal")}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={f.keyboard === "url" ? "url" : f.keyboard === "email" ? "email-address" : "default"}
              returnKeyType={i === fields.length - 1 ? "done" : "next"}
              placeholder={f.placeholder}
            />
          ))}
        </Panel>
        {error ? <Banner kind="error" text={error} /> : null}
        <Button title={t("m.sync.connect")} icon="link" loading={busy} onPress={() => void connect()} />
        <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 4 }}>
          <Icon name="lock" size={17} color={c.textTertiary} />
          <Txt v="footnote" color={c.textTertiary} style={{ flex: 1 }}>
            {t("m.sync.keychainNote")}
          </Txt>
        </View>
      </ScrollView>
    </View>
  );
}
