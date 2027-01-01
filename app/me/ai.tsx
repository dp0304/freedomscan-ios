/** AI settings: the services the user connected, models on their own computer, models on the phone. */
import { presetsFor, type AiPreset, type AiPresetId, type LocalText } from "@freedomscan/ai";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { changeAccount, dropAccount, OWN_COMPUTER, type AiAccount } from "../../src/lib/ai/accounts.ts";
import { reachable } from "../../src/lib/network.ts";
import { isServerKind } from "../../src/lib/sync/targets.ts";
import { aiSettings, deleteKey, withAi } from "../../src/native/ai.ts";
import { offlineModels, useOfflineModels, type ModelState, type OfflineModel } from "../../src/native/models.ts";
import { useWaiting } from "../../src/native/requests.ts";
import { loadCredentials } from "../../src/native/sync.ts";
import { useApp } from "../../src/state/app.tsx";
import { CardRow, ServiceTile } from "../../src/ui/ai.tsx";
import { HueTile, Panel, Scene, SectionTitle, useHue } from "../../src/ui/art.tsx";
import { BasicModeNote, useBasicMode } from "../../src/ui/basic-mode.tsx";
import { ask } from "../../src/ui/ask.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { copyWords } from "../../src/ui/copy.ts";
import { TextSheet } from "../../src/ui/edit-sheets.tsx";
import { Canvas, Surface, Text } from "../../src/ui/ground.tsx";
import { Icon, type IconName } from "../../src/ui/icons.tsx";
import { Button, IconButton, MenuList, Sheet, StatusPill, Txt } from "../../src/ui/kit.tsx";
import { NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { ProgressBar } from "../../src/ui/progress.tsx";
import { SettingRow, SettingsPanel, SettingToggle } from "../../src/ui/setting-row.tsx";
import { SelectMark } from "../../src/ui/tool.tsx";
import { pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

const FIRST = 4;
const connect = (params: { preset?: AiPresetId; id?: string }) => router.push({ pathname: "/me/ai-connect", params } as never);

export default function AiSettingsScreen() {
  const { t, i18n, settings, update, locale, profile } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const ai = aiSettings(settings);
  const basic = useBasicMode();
  const place = reachable(settings);
  const say = (x: LocalText) => (locale === "zh-Hant" || locale === "zh-Hans" ? x[locale] : x.en);
  const presets = presetsFor(profile.edition);
  const nameOf = (a: AiAccount) => a.name ?? say((presets.find((p) => p.id === a.preset) ?? { name: { en: a.preset, "zh-Hant": a.preset, "zh-Hans": a.preset } }).name);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<AiAccount | null>(null);
  const [renaming, setRenaming] = useState<AiAccount | null>(null);
  const some = ai.accounts.length > 0;
  const { side } = useColumn();
  const { under, onScroll } = useUnder();

  // What can be tried without paying comes first.
  const services = presets.filter((p) => !OWN_COMPUTER.has(p.id) && p.id !== "custom").sort((a, b) => Number(!!b.free) - Number(!!a.free));
  const shown = all ? services : services.slice(0, some ? 0 : FIRST);

  const remove = (a: AiAccount) =>
    ask(t("aix.me.remove", { name: nameOf(a) }), t("aix.me.remove.d"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.remove"),
        style: "destructive",
        onPress: () => {
          update(withAi((s) => dropAccount(s, a.id)));
          void deleteKey(a.id);
          toast(t("aix.me.removed"));
        },
      },
    ]);

  return (
    <Canvas>
      <NavBar title={t("me2.ai")} line={under} />
      <ScrollView keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 28 }}>
        {basic ? <BasicModeNote /> : null}
        {some ? (
          <View>
            <SectionTitle title={t("aix.me.connected")} />
            <Panel style={{ overflow: "hidden" }}>
              {ai.accounts.map((a, i) => (
                <AccountRow key={a.id} account={a} name={nameOf(a)} model={a.models?.large ?? presets.find((p) => p.id === a.preset)?.models.large ?? ""} active={a.id === ai.active} first={i === 0} onUse={() => update(withAi((s) => ({ ...s, active: a.id })))} onMore={() => setMenu(a)} />
              ))}
            </Panel>
            <Txt v="footnote" color={c.textTertiary} style={{ marginTop: 9, paddingHorizontal: 4 }}>
              {ai.usage.calls > 0 ? t("aix.me.usage", { calls: ai.usage.calls, tokens: i18n.number(ai.usage.tokens) }) : t("aix.me.usage.none")}
            </Txt>
          </View>
        ) : (
          <Hero />
        )}

        <View>
          <SectionTitle title={t(some ? "aix.me.more" : "aix.me.services")} />
          <Panel style={{ overflow: "hidden" }}>
            {shown.map((p, i) => (
              <ServiceRow key={p.id} preset={p} name={say(p.name)} first={i === 0} />
            ))}
            {!all ? (
              <CardRow first={shown.length === 0} onPress={() => setAll(true)} label={t("aix.me.all", { count: services.length - shown.length })}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.bgSecondary, alignItems: "center", justifyContent: "center" }}>
                  <Icon name="more" size={22} color={c.textSecondary} />
                </View>
                <Txt v="callout" style={{ flex: 1 }}>
                  {t("aix.me.all", { count: services.length - shown.length })}
                </Txt>
                <Icon name="chevronDown" size={20} color={c.textTertiary} />
              </CardRow>
            ) : null}
          </Panel>
          {some ? null : (
            <Txt v="footnote" color={c.textTertiary} style={{ marginTop: 9, paddingHorizontal: 4 }}>
              {t("aix.me.noaccount")}
            </Txt>
          )}
        </View>

        <View>
          <SectionTitle title={t("aix.me.own")} />
          <Panel style={{ overflow: "hidden" }}>
            <PlainRow first preset="ollama" name="Ollama" desc={t("aix.me.own.d")} />
            <PlainRow preset="lmstudio" name="LM Studio" desc={t("aix.me.own.d")} />
            <PlainRow preset="custom" name={t("aix.me.custom")} desc={t("aix.me.custom.d")} />
          </Panel>
        </View>

        <OfflineModels />

        {place && isServerKind(place.kind) ? <OnServer targetId={place.targetId} /> : null}

        <SettingsPanel title={t("aix.me.privacy")}>
          <SettingToggle icon="shield" hue="emerald" label={t("aix.me.never")} desc={t("aix.me.never.d")} value={ai.sensitive === "never"} onChange={(v) => update(withAi((s) => ({ ...s, sensitive: v ? "never" : "ask" })))} />
        </SettingsPanel>
      </ScrollView>

      <Sheet visible={menu !== null} onClose={() => setMenu(null)} title={menu ? nameOf(menu) : ""} closeLabel={t("common.close")}>
        {menu ? (
          <MenuList
            items={[
              { icon: "key", label: t("aix.me.setup"), onPress: () => (setMenu(null), connect({ id: menu.id })) },
              { icon: "rename", label: t("aix.me.rename"), onPress: () => (setMenu(null), setRenaming(menu)) },
              { icon: "trash", label: t("common.remove"), danger: true, onPress: () => (setMenu(null), remove(menu)) },
            ]}
          />
        ) : null}
      </Sheet>
      <TextSheet
        visible={renaming !== null}
        title={t("aix.me.rename")}
        initial={renaming ? nameOf(renaming) : ""}
        onSave={(v) => {
          const id = renaming?.id;
          if (id) update(withAi((s) => changeAccount(s, id, { name: v.trim() || undefined })));
          setRenaming(null);
        }}
        onClose={() => setRenaming(null)}
      />
    </Canvas>
  );
}

/** The other way round: an AI elsewhere that may read the library on the user's own server, and has to ask before it changes something. */
function OnServer({ targetId }: { targetId: string }) {
  const { t } = useApp();
  const waiting = useWaiting();
  const [url, setUrl] = useState("");
  useEffect(() => {
    void loadCredentials(targetId).then((c) => setUrl(c?.baseUrl ? `${c.baseUrl}/mcp` : ""), () => undefined);
  }, [targetId]);
  return (
    <SettingsPanel title={t("rq.section")}>
      <SettingRow icon="inbox" hue="violet" label={t("rq.title")} desc={waiting > 0 ? t("rq.waiting", { count: waiting }) : t("rq.none")} onPress={() => router.push("/requests" as never)} />
      {url ? <SettingRow icon="link" hue="sky" label={t("rq.connect")} desc={t("rq.connect.d", { url })} chevron={false} onPress={() => void copyWords(url, t("rq.connect.copied"))} /> : null}
    </SettingsPanel>
  );
}

function Hero() {
  const { t } = useApp();
  const { c } = useTheme();
  const tone = useHue("violet");
  return (
    <Surface style={{ flexDirection: "row", alignItems: "center", borderRadius: radius.card, overflow: "hidden", backgroundColor: tone.tint, backgroundImage: tone.css, paddingRight: 8 }}>
      <View style={{ flex: 1, padding: 18, paddingRight: 4, gap: 6 }}>
        <Txt v="title" style={{ fontSize: 21, lineHeight: 30 }}>
          {t("aix.me.hero")}
        </Txt>
        <Txt v="footnote" color={c.textSecondary}>
          {t("aix.me.hero.d")}
        </Txt>
      </View>
      <Scene name="ai" width={152} />
    </Surface>
  );
}

function AccountRow({ account: a, name, model, active, first, onUse, onMore }: { account: AiAccount; name: string; model: string; active: boolean; first: boolean; onUse: () => void; onMore: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: c.border, paddingRight: 6 }}>
      <View style={{ flex: 1 }}>
        <CardRow first onPress={onUse} label={`${name}, ${active ? t("aix.me.inUse") : t("aix.me.use")}`}>
          <SelectMark kind="single" selected={active} />
          <ServiceTile preset={a.preset} size={40} />
          <View style={{ flex: 1, gap: 1 }}>
            <Txt v="callout" weight="600" lines={1}>
              {name}
            </Txt>
            <Txt v="label" color={c.textSecondary} lines={1} style={{ fontWeight: "400" }}>
              {[model, a.keyEnd ? `••${a.keyEnd}` : a.baseUrl].filter(Boolean).join(" · ")}
            </Txt>
          </View>
        </CardRow>
      </View>
      <IconButton icon="more" label={`${name}, ${t("common.more")}`} onPress={onMore} color={c.textSecondary} />
    </View>
  );
}

function ServiceRow({ preset, name, first }: { preset: AiPreset; name: string; first: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const place = t("aix.me.place", { place: t(`aix.place.${preset.processedIn}`) });
  return (
    <CardRow first={first} onPress={() => connect({ preset: preset.id })} label={[name, preset.free ? t("aix.me.free") : "", place].filter(Boolean).join(", ")}>
      <ServiceTile preset={preset.id} size={40} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="callout" weight="600" lines={2}>
          {name}
        </Txt>
        <Txt v="label" color={c.textSecondary} lines={2} style={{ fontWeight: "400" }}>
          {preset.free ? <Text style={{ color: c.success, fontWeight: "500" }}>{`${t("aix.me.free")}  ·  `}</Text> : null}
          {place}
        </Txt>
      </View>
      <Icon name="chevron" size={18} color={c.textTertiary} />
    </CardRow>
  );
}

function PlainRow({ preset, name, desc, first }: { preset: AiPresetId; name: string; desc: string; first?: boolean }) {
  const { c } = useTheme();
  return (
    <CardRow first={first} onPress={() => connect({ preset })} label={`${name}, ${desc}`}>
      <ServiceTile preset={preset} size={40} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="callout" weight="600" lines={1}>
          {name}
        </Txt>
        <Txt v="label" color={c.textSecondary} lines={1} style={{ fontWeight: "400" }}>
          {desc}
        </Txt>
      </View>
      <Icon name="chevron" size={18} color={c.textTertiary} />
    </CardRow>
  );
}

const GROUP_ICON: Record<OfflineModel["group"], IconName> = { text: "text", translate: "language", formula: "formula", pictures: "user" };
const GROUP_HUE = { text: "cobalt", translate: "sky", formula: "violet", pictures: "pink" } as const;

function OfflineModels() {
  const { t } = useApp();
  // One language pack per pair: only those somebody wanted; the translation screen offers the others.
  const models = useOfflineModels().filter(({ model, state }) => model.group !== "translate" || state.kind !== "absent" || state.failed);
  if (models.length === 0) return null;
  return (
    <View>
      <SectionTitle title={t("aix.me.offline")} />
      <Panel style={{ overflow: "hidden" }}>
        {models.map(({ model, state }, i) => (
          <ModelLine key={model.id} model={model} state={state} first={i === 0} />
        ))}
      </Panel>
    </View>
  );
}

function ModelLine({ model: m, state, first }: { model: OfflineModel; state: ModelState; first: boolean }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const name = t(m.label);
  const size = m.bytes > 0 ? i18n.bytes(m.bytes) : "";
  const remove = () =>
    ask(t("aix.model.delete", { name }), t("aix.model.delete.d", { size }), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => offlineModels.remove(m.id) },
    ]);
  return (
    <View style={{ borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: c.border, flexDirection: "row", alignItems: "center", gap: 14, minHeight: 64, paddingLeft: 16, paddingRight: 10, paddingVertical: 10 }}>
      <HueTile icon={GROUP_ICON[m.group]} hue={GROUP_HUE[m.group]} size={36} />
      <View style={{ flex: 1, gap: 3 }}>
        <Txt v="callout" lines={1}>
          {name}
        </Txt>
        {state.kind === "loading" ? (
          <ProgressBar value={state.share} width={150} />
        ) : (
          <Txt v="label" color={state.kind === "absent" && state.failed ? c.danger : c.textSecondary} lines={state.kind === "absent" && state.failed ? undefined : 2} style={{ fontWeight: "400" }}>
            {state.kind === "absent" && state.failed ? t(`aix.model.${state.failed}`) : [t(m.desc), size].filter(Boolean).join(" · ")}
          </Txt>
        )}
      </View>
      {m.builtIn ? (
        <View style={{ paddingRight: 6 }}>
          <StatusPill tone="success" icon="check" label={t("aix.model.builtin")} />
        </View>
      ) : state.kind === "loading" ? (
        <IconButton icon="close" label={t("common.cancel")} onPress={() => offlineModels.cancel(m.id)} color={c.textSecondary} />
      ) : state.kind === "ready" ? (
        <IconButton icon="trash" label={`${t("common.delete")}, ${name}`} onPress={remove} color={c.textSecondary} />
      ) : (
        <Button size="sm" kind="tonal" title={t("aix.model.get")} accessibilityLabel={`${t("aix.model.get")}, ${name}`} onPress={() => void offlineModels.fetch(m.id).catch(() => undefined)} />
      )}
    </View>
  );
}
