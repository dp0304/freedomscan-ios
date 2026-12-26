/**
 * Connecting one service: how to get a key, paste it, and see at once whether it works. The same screen
 * changes a connection (`?id=`). Models on the user's own computer need an address instead of a key.
 */
import { explainError, listModels, presetsFor, testConnection, type AiConnection, type AiModel, type AiPreset, type AiPresetId, type AiProblem, type ConnectionTest, type LocalText, type ModelChoice } from "@freedomscan/ai";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cleanKey, connectionOf, keyEnd, looksLikeKey, OWN_COMPUTER, putAccount } from "../../src/lib/ai/accounts.ts";
import { closeUp } from "../../src/lib/ai/text.ts";
import { newId } from "../../src/lib/ids.ts";
import { aiFetch, aiSettings, readKey, withAi, writeKey } from "../../src/native/ai.ts";
import { useApp } from "../../src/state/app.tsx";
import { AiProblemCard, CardRow, ServiceTile, Thinking } from "../../src/ui/ai.tsx";
import { Panel, SectionTitle } from "../../src/ui/art.tsx";
import { BasicModeNote, useBasicMode } from "../../src/ui/basic-mode.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { Button, Chip, ChipRow, EmptyState, TextField, TextLink, Txt, useKeyboardHeight } from "../../src/ui/kit.tsx";
import { ModelRow, ModelSheet } from "../../src/ui/model-sheet.tsx";
import { BarScreen, goBack, NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

type Check = { kind: "idle" } | { kind: "busy" } | { kind: "ok"; test: Extract<ConnectionTest, { ok: true }> } | { kind: "bad"; problem: AiProblem };
/** The key may be fine: the network or the service was not there. */
const MAYBE: ReadonlySet<AiProblem["kind"]> = new Set<AiProblem["kind"]>(["offline", "busy", "timeout", "rate_limit"]);

export default function ConnectAi() {
  const { preset: wanted, id } = useLocalSearchParams<{ preset?: string; id?: string }>();
  const { t, settings, profile } = useApp();
  const { c } = useTheme();
  const saved = aiSettings(settings).accounts.find((a) => a.id === id);
  // The account is written while this screen is open: keep the one it was opened with.
  const [account] = useState(saved);
  const preset = presetsFor(profile.edition).find((p) => p.id === (account?.preset ?? (wanted as AiPresetId | undefined)));
  if (useBasicMode())
    return (
      <BarScreen bar={{ title: t("me2.ai") }}>
        <BasicModeNote />
      </BarScreen>
    );
  if (!preset) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={t("me2.ai")} />
        <EmptyState icon="sparkle" title={t("m.common.unavailable")} />
      </View>
    );
  }
  return <Form preset={preset} account={account} />;
}

function Form({ preset, account }: { preset: AiPreset; account: ReturnType<typeof aiSettings>["accounts"][number] | undefined }) {
  const { t, i18n, update, locale } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { under, onScroll } = useUnder();
  const say = (x: LocalText) => (locale === "zh-Hant" || locale === "zh-Hans" ? x[locale] : x.en);
  const name = say(preset.name).replace(/\s*[(（].*[)）]$/, "");
  const own = OWN_COMPUTER.has(preset.id);
  const custom = preset.id === "custom";
  const accountId = useRef(account?.id ?? newId()).current;

  const [key, setKey] = useState("");
  const [address, setAddress] = useState(account?.baseUrl ?? "");
  const [models, setModels] = useState<ModelChoice>(account?.models ?? {});
  const [found, setFound] = useState<AiModel[] | null>(null);
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  const [picking, setPicking] = useState<keyof ModelChoice | null>(null);
  const running = useRef<AbortController | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (account) void readKey(account.id).then((k) => k && setKey((now) => now || k));
    return () => running.current?.abort();
  }, []);

  const connection = (o: { key?: string; address?: string; models?: ModelChoice } = {}): AiConnection => connectionOf({ preset: preset.id, baseUrl: (o.address ?? address).trim() || undefined, models: o.models ?? (Object.keys(models).length ? models : undefined), learned: account?.learned }, cleanKey(o.key ?? key) || null);

  const store = (test: Extract<ConnectionTest, { ok: true }> | null, o: { key?: string; address?: string; models?: ModelChoice }) => {
    const k = cleanKey(o.key ?? key);
    const chosen = o.models ?? models;
    if (k) void writeKey(accountId, k);
    update(
      withAi((s) =>
        putAccount(s, {
          id: accountId,
          preset: preset.id,
          addedAt: account?.addedAt ?? new Date().toISOString(),
          ...(account?.name ? { name: account.name } : {}),
          ...((o.address ?? address).trim() ? { baseUrl: (o.address ?? address).trim() } : {}),
          ...(Object.keys(chosen).length ? { models: chosen } : {}),
          ...(test ? { learned: test.learned } : account?.learned ? { learned: account.learned } : {}),
          ...(k ? { keyEnd: keyEnd(k) } : {}),
          ...(account?.told && !(o.address && o.address !== account.baseUrl) ? { told: true } : {}),
        }),
      ),
    );
  };

  /** Tries what is on the screen; what works is saved at once. */
  const test = async (o: { key?: string; address?: string; models?: ModelChoice } = {}) => {
    running.current?.abort();
    const stop = new AbortController();
    running.current = stop;
    setCheck({ kind: "busy" });
    try {
      let chosen = o.models ?? models;
      // A computer at home has whatever models were put on it: show them, and start with one that can see.
      if ((own || custom) && !chosen.large) {
        const list = await listModels(connection(o), { fetch: aiFetch, signal: stop.signal }).catch((e: unknown) => {
          if (custom && !stop.signal.aborted && explainError(e, locale).kind === "model_missing") return [];
          throw e;
        });
        setFound(list);
        const first = list.find((m) => m.images) ?? list[0];
        if (first) {
          chosen = { small: first.id, large: first.id, ...(first.images === false ? {} : { vision: first.id }) };
          setModels(chosen);
        }
      }
      const r = await testConnection(connection({ ...o, models: Object.keys(chosen).length ? chosen : undefined }), { fetch: aiFetch, locale, signal: stop.signal });
      if (stop.signal.aborted) return;
      if (r.ok) {
        store(r, { ...o, models: chosen });
        setCheck({ kind: "ok", test: r });
      } else setCheck({ kind: "bad", problem: r.error });
    } catch (e) {
      if (!stop.signal.aborted) setCheck({ kind: "bad", problem: explainError(e, locale) });
    } finally {
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80);
    }
  };

  const paste = async () => {
    const text = cleanKey(await Clipboard.getStringAsync());
    if (!text) return toast(t("aix.con.paste.none"));
    if (!looksLikeKey(text)) return toast(t("aix.con.paste.odd"), { tone: "warning" });
    setKey(text);
    void test({ key: text });
  };

  const edit = (fn: () => void) => {
    running.current?.abort();
    fn();
    setCheck({ kind: "idle" });
  };
  const choose = (which: keyof ModelChoice, value: string | null) => {
    const next = { ...models };
    if (value) next[which] = value;
    else delete next[which];
    setModels(next);
    if (cleanKey(key) || !preset.keyUrl) void test({ models: next });
  };
  const chooseAll = (m: AiModel) => {
    const next: ModelChoice = { small: m.id, large: m.id, ...(m.images === false ? {} : { vision: m.id }) };
    setModels(next);
    void test({ models: next });
  };

  const steps = preset.keySteps[locale === "zh-Hant" || locale === "zh-Hans" ? locale : "en"];
  const ready = own || custom ? /^(https?:\/\/)?[\w-]+(\.[\w-]+)*(:\d+)?(\/\S*)?$/i.test(address.trim()) : looksLikeKey(cleanKey(key));
  const keyField = (
    <View style={{ gap: 10 }}>
      <TextField
        label={custom ? t("aix.con.key") : undefined}
        accessibilityLabel={t("aix.con.key")}
        value={key}
        onChangeText={(v) => edit(() => setKey(v))}
        placeholder={custom ? t("aix.con.optional") : (preset.keyExample ?? t("aix.con.key"))}
        secure
        revealLabel={t("aix.con.key.show")}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={() => ready && void test()}
      />
      {custom ? null : <Button size="sm" kind={key ? "secondary" : "primary"} icon="copy" title={t("aix.con.paste")} onPress={() => void paste()} />}
    </View>
  );
  const addressField = (
    <TextField
      label={custom ? t("aix.con.address.custom") : undefined}
      accessibilityLabel={t(custom ? "aix.con.address.custom" : "aix.con.address")}
      value={address}
      onChangeText={(v) =>
        edit(() => {
          setAddress(v);
          setFound(null);
          setModels({});
        })
      }
      placeholder={custom ? "https://api.example.com/v1" : "192.168.1.20"}
      helper={/^http:/i.test(address.trim()) ? t("m.sync.plain") : undefined}
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="url"
      returnKeyType="done"
      onSubmitEditing={() => ready && void test()}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={account ? (account.name ?? name) : closeUp(t("aix.con.title", { name }))} line={under} />
      <ScrollView
        ref={scroll}
        onScroll={onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 8, paddingBottom: Math.max(keyboard, insets.bottom) + 28, gap: 20, width: "100%", maxWidth: 560, alignSelf: "center" }}
      >
        <Panel style={{ padding: 16, gap: 12 }}>
          <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
            <ServiceTile preset={preset.id} size={52} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="title" style={{ fontSize: 19, lineHeight: 27 }}>
                {name}
              </Txt>
              <Txt v="footnote" color={c.textSecondary}>
                {own ? t("aix.me.own.d") : custom ? t("aix.me.custom.d") : t("aix.me.place", { place: t(`aix.place.${preset.processedIn}`) })}
              </Txt>
            </View>
          </View>
          {own || custom ? null : (
            <Txt v="footnote" color={c.textSecondary}>
              {preset.free ? say(preset.free) : t("aix.con.paid")}
            </Txt>
          )}
          {preset.privacyUrl ? <TextLink small label={t("aix.con.privacy")} onPress={() => void Linking.openURL(preset.privacyUrl as string)} /> : null}
        </Panel>

        {custom ? (
          <Panel style={{ padding: 16, gap: 16 }}>
            {addressField}
            {keyField}
          </Panel>
        ) : (
          <Panel style={{ padding: 16, paddingBottom: 18 }}>
            {steps.map((s, i) => {
              const last = i === steps.length - 1;
              return (
                <Step key={s} n={i + 1} text={s} last={last}>
                  {i === 0 && preset.keyUrl ? <Button size="sm" kind={key ? "secondary" : "tonal"} icon="externalLink" title={t("aix.con.keypage")} onPress={() => void Linking.openURL(preset.keyUrl as string)} /> : null}
                  {last ? (own ? addressField : keyField) : null}
                </Step>
              );
            })}
            {preset.otherBaseUrls?.length ? (
              <View style={{ gap: 8, marginTop: 14, paddingLeft: 36 }}>
                <Txt v="label" color={c.textSecondary}>
                  {t("aix.con.address.which")}
                </Txt>
                <ChipRow>
                  <Chip label={host(preset.baseUrl)} selected={!address || address === preset.baseUrl} onPress={() => edit(() => setAddress(""))} />
                  {preset.otherBaseUrls.map((o) => (
                    <Chip key={o.baseUrl} label={say(o.label)} selected={address === o.baseUrl} onPress={() => edit(() => setAddress(o.baseUrl))} />
                  ))}
                </ChipRow>
              </View>
            ) : null}
          </Panel>
        )}

        {found && found.length > 1 ? (
          <View>
            <SectionTitle title={t("aix.con.pick")} />
            <Panel style={{ overflow: "hidden" }}>
              {found.slice(0, 12).map((m, i) => (
                <ModelRow key={m.id} model={m} first={i === 0} selected={models.large === m.id} onPress={() => chooseAll(m)} />
              ))}
            </Panel>
          </View>
        ) : null}

        {check.kind === "busy" ? (
          <View style={{ borderRadius: radius.card, backgroundColor: c.bgSecondary, padding: 16, flexDirection: "row", gap: 12, alignItems: "center" }}>
            <Thinking />
            <Txt v="callout" color={c.textSecondary}>
              {t("aix.con.testing", { name })}
            </Txt>
          </View>
        ) : null}
        {check.kind === "ok" ? <Works test={check.test} seconds={i18n.number(Math.max(0.1, check.test.ms / 1000), { maximumFractionDigits: 1 })} /> : null}
        {check.kind === "bad" ? <AiProblemCard problem={check.problem.action === "check_key" || check.problem.action === "change_address" ? { ...check.problem, action: "none" } : check.problem} onRetry={() => void test()} /> : null}

        {check.kind === "ok" ? (
          <Button title={t("common.done")} icon="check" onPress={() => goBack()} />
        ) : (
          <View style={{ gap: 6 }}>
            {ready || own || custom ? <Button title={t(own && !found ? "aix.con.find" : "aix.con.test")} icon="link" loading={check.kind === "busy"} disabled={!ready} onPress={() => void test()} /> : null}
            {check.kind === "bad" && MAYBE.has(check.problem.kind) ? (
              <Button
                kind="text"
                title={t("aix.con.keep")}
                onPress={() => {
                  store(null, {});
                  goBack();
                }}
              />
            ) : null}
          </View>
        )}

        {ready ? (
          <View>
            <SectionTitle title={t("aix.con.advanced")} />
            <Panel style={{ overflow: "hidden" }}>
              {(["small", "large", "vision"] as const).map((k, i) => (
                <CardRow key={k} first={i === 0} onPress={() => setPicking(k)} label={`${t(`aix.con.${k}`)}, ${models[k] ?? preset.models[k] ?? t("aix.con.default")}`}>
                  <View style={{ flex: 1, gap: 1 }}>
                    <Txt v="callout">{t(`aix.con.${k}`)}</Txt>
                    <Txt v="label" color={c.textTertiary} style={{ fontWeight: "400" }}>
                      {t(`aix.con.${k}.d`)}
                    </Txt>
                  </View>
                  <Txt v="footnote" color={models[k] ? c.primaryText : c.textSecondary} lines={2} style={{ maxWidth: "52%", textAlign: "right" }}>
                    {models[k] ?? preset.models[k] ?? t("aix.con.default")}
                  </Txt>
                  <Icon name="chevron" size={18} color={c.textTertiary} />
                </CardRow>
              ))}
            </Panel>
            <Txt v="footnote" color={c.textTertiary} style={{ marginTop: 9, paddingHorizontal: 4 }}>
              {say(preset.imageModels)}
            </Txt>
          </View>
        ) : null}
      </ScrollView>
      <ModelSheet
        visible={picking !== null}
        title={picking ? t(`aix.con.${picking}`) : ""}
        connection={connection()}
        value={picking ? (models[picking] ?? null) : null}
        automatic={picking && !own && !custom ? preset.models[picking] : undefined}
        onPick={(m) => picking && choose(picking, m)}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

const host = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");

function Step({ n, text, last, children }: { n: number; text: string; last: boolean; children?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View style={{ alignItems: "center", width: 24 }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c.primarySubtle, alignItems: "center", justifyContent: "center" }}>
          <Txt v="label" color={c.primaryText} tabular>
            {n}
          </Txt>
        </View>
        {last ? null : <View style={{ flex: 1, width: 2, borderRadius: 1, backgroundColor: c.border, marginVertical: 4 }} />}
      </View>
      <View style={{ flex: 1, gap: 10, paddingBottom: last ? 0 : 18, paddingTop: 1 }}>
        <Txt v="callout">{text}</Txt>
        {children}
      </View>
    </View>
  );
}

function Works({ test, seconds }: { test: Extract<ConnectionTest, { ok: true }>; seconds: string }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <View accessibilityLiveRegion="polite" style={{ borderRadius: radius.card, backgroundColor: c.successBg, padding: 16, flexDirection: "row", gap: 12 }}>
      <Icon name="checkCircle" size={24} color={c.success} />
      <View style={{ flex: 1, gap: 4 }}>
        <Txt v="subhead" weight="600">
          {t("aix.con.ok")}
        </Txt>
        <Txt v="footnote" color={c.textSecondary}>
          {t("aix.con.ok.d", { model: test.model, seconds })}
        </Txt>
        {test.images !== undefined ? (
          <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
            <Icon name={test.images ? "eye" : "eyeOff"} size={16} color={test.images ? c.success : c.warning} />
            <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
              {t(test.images ? "aix.con.ok.sees" : "aix.con.ok.blind")}
            </Txt>
          </View>
        ) : null}
      </View>
    </View>
  );
}
