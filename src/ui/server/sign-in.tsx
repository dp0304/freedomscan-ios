/** Connecting a Freedomscan server of one's own: where it is and who you are, then the code that comes by mail. */
import { useEffect, useRef, useState } from "react";
import { Keyboard, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { newId } from "../../lib/ids.ts";
import { findServer, looksRight, sendCode, ServerError, serverAddresses, signIn, tidyTo, type FoundServer, type ServerLogin } from "../../lib/server/client.ts";
import type { SyncSettings } from "../../lib/settings.ts";
import { accountLabel, syncRootPath, type Credentials } from "../../lib/sync/targets.ts";
import { deviceName, platform } from "../../native/platform.ts";
import { loadCredentials, saveCredentials, serverFetch, syncController } from "../../native/sync.ts";
import { useApp } from "../../state/app.tsx";
import { Panel, Scene, useHue } from "../art.tsx";
import { ask } from "../ask.tsx";
import { serverErrorText } from "../errors.ts";
import { ActivityIndicator, Canvas, Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { Banner, Button, TextField, TextLink, Txt, useKeyboardHeight } from "../kit.tsx";
import { goBack, NavBar, useUnder } from "../nav-bar.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { useBack } from "../use-back.ts";
import { CodeField } from "./code-field.tsx";

/** Seconds until another code can be asked for. */
const PAUSE = 30;

interface Found extends FoundServer {
  /** The address it was found for. */
  typed: string;
}

export function ServerSignIn({ again }: { /** Signed out by the server: the place that is connected. */ again: SyncSettings | null }) {
  const { t, locale, update, library } = useApp();
  const { c } = useTheme();
  const tone = useHue("sky");
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { under, onScroll } = useUnder();
  const [step, setStep] = useState<"who" | "code">("who");
  const [address, setAddress] = useState("");
  const [to, setTo] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"look" | "send" | "in" | null>(null);
  const [wrong, setWrong] = useState<{ at: "address" | "to" | "code" | null; text: string } | null>(null);
  const [wait, setWait] = useState(0);
  const old = useRef<Credentials | null>(null);

  useEffect(() => {
    if (!again) return;
    void loadCredentials(again.targetId)
      .catch(() => null)
      .then((k) => {
        old.current = k;
        if (k?.baseUrl) setAddress((v) => v || (k.baseUrl as string));
        if (k?.to) setTo((v) => v || (k.to as string));
      });
  }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);
  const back = () => {
    setStep("who");
    setCode("");
    setWrong(null);
  };
  useBack(step === "code" ? back : null);

  const typed = address.trim();
  const here = found?.typed === typed ? found : null;
  const by = here?.by ?? "email";
  const say = (e: unknown, at: "address" | "to" | "code" | null) => setWrong({ at, text: serverErrorText(t, e, true) });

  const look = async (): Promise<Found> => {
    if (here) return here;
    const f = { ...(await findServer(serverFetch, typed)), typed };
    setFound(f);
    return f;
  };
  /** The field was left: whether a server is there is told before anything is sent. */
  const lookEarly = () => {
    if (!typed || here || busy) return;
    setBusy("look");
    look()
      .catch((e: unknown) => say(e, "address"))
      .finally(() => setBusy((b) => (b === "look" ? null : b)));
  };
  const send = async () => {
    setWrong(null);
    if (!serverAddresses(typed).length) return setWrong({ at: "address", text: typed ? t("er.srv.offline") : t("m.sync.needed") });
    if (!to.trim()) return setWrong({ at: "to", text: t("m.sync.needed") });
    setBusy("send");
    let at: "address" | "to" = "address";
    try {
      const server = await look();
      at = "to";
      if (!looksRight(server.by, to)) throw new ServerError(server.by);
      await sendCode(serverFetch, server, to, locale);
      setCode("");
      setWait(PAUSE);
      setStep("code");
    } catch (e) {
      say(e, e instanceof ServerError && (e.trouble === "tooOften" || e.trouble === "server") ? null : at);
    } finally {
      setBusy(null);
    }
  };

  const connect = async (login: ServerLogin) => {
    if (!library) return;
    // As long as the field is there: a keyboard whose field is gone would stay open on the page below.
    Keyboard.dismiss();
    // A phone that was set up from the backup of an old one has no keys: then what was written under the name has to do.
    const same = again && (old.current?.accountId ? old.current.accountId === login.accountId : again.accountLabel.startsWith(`${login.to} `));
    const keep: Credentials = { baseUrl: login.baseUrl, accessToken: login.accessToken, to: login.to, accountId: login.accountId };
    const label = accountLabel("self_hosted", keep);
    if (same) {
      // The server may have moved to another address meanwhile.
      await saveCredentials(again.targetId, keep);
      update((s) => (s.sync?.targetId === again.targetId ? { ...s, sync: { ...s.sync, accountLabel: label } } : s));
      syncController.renew();
      toast(t("sv.back"), { tone: "success" });
      return goBack();
    }
    if (again) await syncController.disconnect(again, library);
    const targetId = newId();
    await saveCredentials(targetId, keep);
    update((s) => ({
      ...s,
      onboarding: { ...s.onboarding, storage: "self_hosted", storageChosenLater: false },
      sync: { targetId, kind: "self_hosted", rootPath: syncRootPath("self_hosted", library.rootName), accountLabel: label, connectedAt: new Date().toISOString(), lastSyncAt: null, adopted: false },
    }));
    toast(t("m.sync.connected"), { tone: "success" });
    goBack();
  };
  const finish = async (digits: string) => {
    if (!found || busy) return;
    setWrong(null);
    setBusy("in");
    try {
      const login = await signIn(serverFetch, found, to, digits, { name: deviceName, platform });
      if (again && old.current?.accountId && old.current.accountId !== login.accountId) {
        ask(t("sv.other.title"), t("sv.other.body", { old: again.accountLabel, new: login.to }), [
          { text: t("common.cancel"), style: "cancel", onPress: back },
          { text: t("sv.other.go"), onPress: () => void connect(login).catch((e: unknown) => say(e, null)) },
        ]);
      } else await connect(login);
    } catch (e) {
      setCode("");
      say(e, "code");
    } finally {
      setBusy(null);
    }
  };

  const plain = here ? here.url.startsWith("http:") : /^http:/i.test(typed);
  return (
    <Canvas>
      <NavBar title={t(again ? "sv.signInAgain" : "sv.title")} line={under} onBack={step === "code" ? back : undefined} />
      <ScrollView
        onScroll={onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 8, paddingBottom: Math.max(keyboard, insets.bottom) + 28, gap: 18, width: "100%", maxWidth: 560, alignSelf: "center" }}
      >
        <Surface style={{ flexDirection: "row", alignItems: "center", borderRadius: radius.card, overflow: "hidden", backgroundColor: tone.tint, backgroundImage: tone.css, minHeight: 112 }}>
          <Scene name={step === "code" ? "delivered" : "send_pc"} width={step === "code" ? 104 : 124} style={{ marginLeft: 16, marginRight: 14, marginVertical: 12 }} />
          <Txt v={step === "code" ? "callout" : "footnote"} color={c.text} style={{ flex: 1, paddingRight: 16, paddingVertical: 14 }}>
            {step === "code" ? t(here?.inLog ? "sv.inLog" : "sv.sent", { to: tidyTo(by, to) }) : t("sv.note")}
          </Txt>
        </Surface>

        {step === "who" ? (
          <>
            <Panel style={{ padding: 16, gap: 16 }}>
              <TextField
                label={t("sv.address")}
                value={address}
                onChangeText={(v) => {
                  setAddress(v);
                  setWrong(null);
                }}
                onBlur={lookEarly}
                error={wrong?.at === "address" ? wrong.text : null}
                helper={busy === "look" ? t("sv.looking") : here ? undefined : plain ? t("m.sync.plain") : t("sv.address.hint")}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="next"
              />
              {here ? (
                <View style={{ gap: 3, marginTop: -8 }} accessibilityLiveRegion="polite">
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Icon name="checkCircle" size={17} color={c.success} />
                    <Txt v="footnote" color={c.success}>
                      {t("sv.found")}
                    </Txt>
                  </View>
                  {plain ? (
                    <Txt v="footnote" color={c.textTertiary}>
                      {t("m.sync.plain")}
                    </Txt>
                  ) : null}
                </View>
              ) : null}
              <TextField
                label={t(by === "email" ? "sv.email" : "sv.phone")}
                value={to}
                onChangeText={(v) => {
                  setTo(v);
                  setWrong(null);
                }}
                error={wrong?.at === "to" ? wrong.text : null}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete={by === "email" ? "email" : "tel"}
                keyboardType={by === "email" ? "email-address" : "phone-pad"}
                returnKeyType="send"
                onSubmitEditing={() => void send()}
              />
            </Panel>
            {wrong?.at === null ? <Banner kind="error" text={wrong.text} /> : null}
            <Button title={t("sv.send")} icon="send" loading={busy === "send"} onPress={() => void send()} />
            {again ? null : (
              <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 4 }}>
                {t("sv.new")}
              </Txt>
            )}
          </>
        ) : (
          <>
            <Panel style={{ padding: 18, gap: 14 }}>
              <Txt v="subhead" center>
                {t("sv.code")}
              </Txt>
              <CodeField label={t("sv.code")} value={code} onChange={(v) => (setCode(v), v && setWrong(null))} onDone={(v) => void finish(v)} wrong={wrong !== null} busy={busy === "in"} />
              <View style={{ minHeight: 24, alignItems: "center", justifyContent: "center" }} accessibilityLiveRegion="polite">
                {busy === "in" ? <ActivityIndicator color={c.primary} /> : null}
                {wrong && !busy ? (
                  <Txt v="footnote" color={c.danger} center>
                    {wrong.text}
                  </Txt>
                ) : null}
              </View>
              <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", columnGap: 26, rowGap: 6, flexWrap: "wrap" }}>
                {wait > 0 ? (
                  <Txt v="subhead" color={c.textTertiary} tabular>
                    {t("sv.againIn", { n: wait })}
                  </Txt>
                ) : (
                  <TextLink label={t("sv.again")} onPress={() => void send()} />
                )}
                <TextLink label={t(by === "email" ? "sv.change.email" : "sv.change.phone")} onPress={back} />
              </View>
            </Panel>
            {here?.inLog ? null : (
              <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 4 }}>
                {t("sv.noMail")}
              </Txt>
            )}
          </>
        )}
      </ScrollView>
    </Canvas>
  );
}
