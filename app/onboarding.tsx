/**
 * First run (§8.1, §13.1, §13.2, §13.16), driven by the pure state machine in src/lib/onboarding.ts:
 * what the app does (shown, not told), what for, where files live, the camera. Every question can be
 * skipped, and allowing the camera leads straight to the first scan.
 */
import { sceneAspect, type SceneArt } from "@freedomscan/ui/art/native";
import type { HueName } from "@freedomscan/ui/tokens";
import { UseCase, type StorageKind } from "@freedomscan/schema";
import { useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, useWindowDimensions } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeInLeft, FadeInRight, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { canGoBack, visibleSteps, type OnboardingStep } from "../src/lib/onboarding.ts";
import { backupOptions } from "../src/lib/region.ts";
import { canMirror } from "../src/native/mirror.ts";
import { openSystemSettings } from "../src/native/platform.ts";
import { useApp } from "../src/state/app.tsx";
import { HueTile, Panel, Scene, useHue } from "../src/ui/art.tsx";
import { Canvas, Surface, View } from "../src/ui/ground.tsx";
import { Icon, type IconName } from "../src/ui/icons.tsx";
import { Banner, BottomBar, Button, IconButton, TextLink, Txt } from "../src/ui/kit.tsx";
import { useReducedMotion } from "../src/ui/motion.ts";
import { openCamera } from "../src/ui/navigate.ts";
import { ScanDemo } from "../src/ui/onboarding/scan-demo.tsx";
import { BrandTile } from "../src/ui/paper.tsx";
import { Press } from "../src/ui/press.tsx";
import { MirrorRow } from "../src/ui/mirror-row.tsx";
import { SettingRow, SettingsPanel } from "../src/ui/setting-row.tsx";
import { PLACE } from "../src/ui/storage-place.ts";
import { LightSigns } from "../src/ui/system-buttons.tsx";
import { alpha, onBrand, pageInset, radius, useTheme } from "../src/ui/theme.ts";
import { useBack } from "../src/ui/use-back.ts";

/** Long texts and cards stay readable on a tablet. */
const MAX_WIDTH = 560;

export default function Onboarding() {
  const { settings, onboard } = useApp();
  const reduced = useReducedMotion();
  const o = settings.onboarding;
  /** A button that knows where to go next does it itself. */
  const leaving = useRef(false);
  // Started again from the settings, home lies below: one is enough.
  useEffect(() => {
    if (o.step === "done" && !leaving.current) router.dismissTo("/");
  }, [o.step]);
  useBack(canGoBack(o) ? () => onboard({ type: "BACK" }) : null);

  const steps = visibleSteps(o);
  const index = steps.indexOf(o.step);
  const before = useRef(index);
  const forward = index >= before.current;
  useEffect(() => {
    before.current = index;
  }, [index]);
  // A fade is what remains with reduced motion; left to the system's setting it would not run at all.
  const enter = reduced ? FadeIn.duration(160).reduceMotion(ReduceMotion.Never) : (forward ? FadeInRight : FadeInLeft).duration(260);

  /** Ends the first run with something better than an empty home screen on top of it. */
  const finishWith = (path: string) => {
    leaving.current = true;
    onboard({ type: o.step === "camera" ? "SKIP_CAMERA" : "SKIP_FIRST_SCAN" });
    router.dismissTo("/");
    router.push(path as never);
  };

  return (
    <Canvas>
      {o.step === "welcome" ? (
        <Welcome />
      ) : (
        <Animated.View key={o.step} entering={enter} style={{ flex: 1 }}>
          {o.step === "consent" ? <Consent /> : null}
          {o.step === "uses" ? <Uses /> : null}
          {o.step === "storage" ? <Storage /> : null}
          {o.step === "camera" ? <CameraStep onPhoto={() => finishWith("/import?from=photos")} /> : null}
          {o.step === "firstScan" ? <FirstScan onPhoto={() => finishWith("/import?from=photos")} /> : null}
        </Animated.View>
      )}
    </Canvas>
  );
}

/** Back, how far along, and the way around this question. */
function TopBar({ skip }: { skip?: { label: string; hint?: string; onPress: () => void } }) {
  const { settings, onboard, t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const o = settings.onboarding;
  const asked: OnboardingStep[] = visibleSteps(o).filter((s) => s === "uses" || s === "storage" || s === "camera");
  const at = o.step === "firstScan" ? asked.length : asked.indexOf(o.step);
  return (
    <View style={{ paddingTop: insets.top, paddingHorizontal: 8 }}>
      <View style={{ height: 54, flexDirection: "row", alignItems: "center" }}>
        <View style={{ minWidth: 92, alignItems: "flex-start" }}>{canGoBack(o) ? <IconButton icon="back" label={t("common.back")} size={44} onPress={() => onboard({ type: "BACK" })} /> : null}</View>
        <View style={{ flex: 1, flexDirection: "row", justifyContent: "center", gap: 6 }} accessible={at >= 0} accessibilityLabel={at >= 0 ? t("common.pageOf", { page: Math.min(at + 1, asked.length), total: asked.length }) : undefined}>
          {at >= 0 ? asked.map((s, i) => <View key={s} style={{ width: 26, height: 5, borderRadius: 2.5, backgroundColor: i <= at ? c.primary : c.borderStrong }} />) : null}
        </View>
        <View style={{ minWidth: 92, alignItems: "flex-end", paddingRight: 8 }}>{skip ? <TextLink label={skip.label} accessibilityHint={skip.hint} color={c.textSecondary} onPress={skip.onPress} /> : null}</View>
      </View>
    </View>
  );
}

/** A question: bar, big title, choices, and the answer's button at the bottom. */
function Step({ title, body, children, actions, skip, centered, first }: { title: string; body?: string; children: ReactNode; actions: ReactNode; skip?: { label: string; hint?: string; onPress: () => void }; /** One picture instead of a list: in the middle of the room there is. */ centered?: boolean; /** The very first screen: whose it is, instead of a bar with nothing in it. */ first?: boolean }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <>
      {first ? <View style={{ height: insets.top }} /> : <TopBar skip={skip} />}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: first ? 36 : 14, paddingBottom: 24, gap: 14, flexGrow: 1, width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" }}>
        {first ? (
          <View style={{ marginBottom: 10 }}>
            <BrandTile size={56} />
          </View>
        ) : null}
        <View style={{ gap: 6, marginBottom: 8 }}>
          <Txt v="largeTitle" header>
            {title}
          </Txt>
          {body ? (
            <Txt v="callout" color={c.textSecondary} room={18}>
              {body}
            </Txt>
          ) : null}
        </View>
        {centered ? <View style={{ flexGrow: 1, justifyContent: "center", gap: 14, paddingBottom: 24 }}>{children}</View> : children}
      </ScrollView>
      <BottomBar style={{ width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center", paddingHorizontal: pageInset }}>{actions}</BottomBar>
    </>
  );
}

const PROMISES: readonly { key: string; icon: IconName; hue: HueName }[] = [
  { key: "onboarding.promise.free", icon: "heart", hue: "coral" },
  { key: "onboarding.promise.yourPlace", icon: "folder", hue: "cobalt" },
  { key: "onboarding.promise.aiConsent", icon: "shield", hue: "emerald" },
];

function Welcome() {
  const { t, onboard } = useApp();
  const { c, shadow } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const LAP = 30;
  // The picture takes what the promises and the button leave, within its own shape. How much they need depends on the
  // size of the type and the language, so it is measured; until then it is a guess.
  const [room, setRoom] = useState(height - insets.bottom - 92);
  const [words, setWords] = useState(202);
  const art = Math.round(Math.max(290, Math.min(room - words - 36 + LAP, width * 1.42, 680)));
  const rise = (i: number) => (reduced ? undefined : FadeInDown.delay(120 + i * 70).duration(360));
  return (
    <>
      {/* Over the picture of a dark desk, in both modes. */}
      <LightSigns />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }} bounces={false} onLayout={(e) => setRoom(e.nativeEvent.layout.height)}>
        <ScanDemo width={width} height={art} top={insets.top} bottom={LAP} />
        <View style={{ flexGrow: 1, marginTop: -LAP, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: c.bg, boxShadow: shadow.lg, paddingHorizontal: pageInset + 4, paddingTop: 24, paddingBottom: 12 }}>
          <View onLayout={(e) => setWords(e.nativeEvent.layout.height)} style={{ width: "100%", maxWidth: MAX_WIDTH - 60, alignSelf: "center", gap: 20 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
              <BrandTile size={52} />
              <View style={{ flex: 1, gap: 1 }}>
                <Txt v="largeTitle" header style={{ fontSize: 27, lineHeight: 36 }}>
                  {t("app.name")}
                </Txt>
                <Txt v="footnote" color={c.textSecondary}>
                  {t("ob.noAccount")}
                </Txt>
              </View>
            </View>
            <View style={{ gap: 13 }}>
              {PROMISES.map((p, i) => (
                <Animated.View key={p.key} entering={rise(i)} style={{ flexDirection: "row", gap: 13, alignItems: "center" }}>
                  <HueTile icon={p.icon} hue={p.hue} size={34} />
                  <Txt v="callout" style={{ flex: 1 }}>
                    {t(p.key)}
                  </Txt>
                </Animated.View>
              ))}
            </View>
          </View>
        </View>
      </ScrollView>
      <BottomBar style={{ width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center", paddingHorizontal: pageInset }}>
        <Button kind="hero" title={t("common.start")} onPress={() => onboard({ type: "START" })} />
      </BottomBar>
    </>
  );
}

const USE_ART: Record<UseCase, { scene: SceneArt; hue: HueName; h: number }> = {
  study: { scene: "grade", hue: "amber", h: 104 },
  work: { scene: "sign", hue: "cobalt", h: 108 },
  household: { scene: "receipt", hue: "emerald", h: 108 },
  applications: { scene: "id_card", hue: "teal", h: 108 },
};

function Uses() {
  const { t, onboard, settings } = useApp();
  const { width } = useWindowDimensions();
  const selected = settings.onboarding.uses;
  const col = (Math.min(width, MAX_WIDTH) - pageInset * 2 - 12) / 2;
  return (
    <Step
      title={t("onboarding.useQuestion")}
      body={t("ob.uses.d")}
      skip={{ label: t("common.skip"), hint: t("onboarding.useSkipHint"), onPress: () => onboard({ type: "SKIP_USES" }) }}
      actions={<Button title={t("common.next")} disabled={selected.length === 0} onPress={() => onboard({ type: "CONFIRM_USES" })} />}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {UseCase.options.map((u) => (
          <UseCard key={u} use={u} width={col} on={selected.includes(u)} onPress={() => onboard({ type: "TOGGLE_USE", use: u })} />
        ))}
      </View>
    </Step>
  );
}

function UseCard({ use, width, on, onPress }: { use: UseCase; width: number; on: boolean; onPress: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const art = USE_ART[use];
  const tone = useHue(art.hue);
  const name = t(`use.${use}`);
  return (
    <Press ground="surface"
      accessibilityRole="checkbox"
      accessibilityLabel={`${name}, ${t(`use.${use}.desc`)}`}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={{ width, borderRadius: radius.card, overflow: "hidden", backgroundColor: c.surface, boxShadow: on ? `0 0 0 2.5px ${c.primary}, ${shadow.md}` : shadow.sm }}
    >
      <Surface style={{ height: 116, overflow: "hidden", alignItems: "center", justifyContent: "flex-end", backgroundColor: tone.tint, backgroundImage: tone.css }}>
        <Scene name={art.scene} width={art.h * sceneAspect[art.scene]} />
      </Surface>
      <View style={{ paddingHorizontal: 14, paddingTop: 11, paddingBottom: 14, gap: 3, flexGrow: 1 }}>
        <Txt v="headline">{name}</Txt>
        <Txt v="footnote" color={c.textSecondary}>
          {t(`use.${use}.desc`)}
        </Txt>
      </View>
      <View style={{ position: "absolute", top: 10, right: 10 }}>
        <Tick on={on} />
      </View>
    </Press>
  );
}

/** Round check mark on a picture. */
function Tick({ on }: { on: boolean }) {
  const { c, scheme } = useTheme();
  return (
    <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.chosen : scheme === "dark" ? alpha(onBrand, 0.45) : "rgba(255,255,255,0.8)", borderWidth: on ? 0 : 1.5, borderColor: c.borderControl }}>
      {on ? <Icon name="check" size={18} color={c.onChosen} /> : null}
    </View>
  );
}

type Place = "device" | "own";

function Storage() {
  const { t, i18n, onboard, profile, settings } = useApp();
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const connected = settings.sync?.kind ?? null;
  // Nothing is preselected (decision #3), except what was just connected.
  const [choice, setChoice] = useState<Place | null>(connected ? "own" : null);
  const places = backupOptions(profile);
  const ready = choice === "device" || (choice === "own" && connected !== null);
  const next = () => {
    const kind: StorageKind = choice === "own" && connected ? connected : "device";
    onboard({ type: "CHOOSE_STORAGE", kind });
  };
  return (
    <Step
      title={t("ob.st.title")}
      body={t("ob.st.d")}
      skip={{ label: t("storage.chooseLater"), hint: t("storage.chooseLater.desc"), onPress: () => onboard({ type: "STORAGE_LATER" }) }}
      actions={<Button title={t("m.common.continue")} disabled={!ready} onPress={next} />}
    >
      <PlaceCard
        scene="device"
        hue="cobalt"
        title={t("ob.st.device")}
        facts={[
          { icon: "check", text: t("ob.st.device.1") },
          { icon: "info", text: t("ob.st.device.2") },
        ]}
        on={choice === "device"}
        onPress={() => setChoice("device")}
      />
      {places.length > 0 ? (
        <PlaceCard
          scene="backup"
          hue="sky"
          title={t("ob.st.own")}
          facts={[
            { icon: "check", text: t("ob.st.own.1") },
            { icon: "info", text: t(places.some((p) => p.kind === "google_drive") ? "ob.st.own.2.google" : places.some((p) => p.kind === "jianguoyun") ? "ob.st.own.2.cn" : "ob.st.own.2") },
          ]}
          on={choice === "own"}
          onPress={() => setChoice("own")}
        />
      ) : null}
      {choice === "own" ? (
        <Animated.View entering={reduced ? undefined : FadeInDown.duration(220)} style={{ gap: 8 }}>
          {connected ? (
            <Panel style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }}>
              <Icon name="checkCircle" size={24} color={c.success} />
              <Txt v="callout" weight="600" style={{ flex: 1 }}>
                {t("ob.st.connected", { name: i18n.storage(connected) })}
              </Txt>
            </Panel>
          ) : (
            <SettingsPanel title={t("ob.st.which")}>
              {places.map((p) => (
                <SettingRow key={p.kind} icon={PLACE[p.kind]?.icon ?? "cloud"} hue={PLACE[p.kind]?.hue ?? "sky"} label={t(`storage.${p.kind}`)} desc={t(`st.place.${p.kind}`)} onPress={() => router.push({ pathname: "/me/connect", params: { kind: p.kind } })} />
              ))}
            </SettingsPanel>
          )}
        </Animated.View>
      ) : null}
      {canMirror && choice ? (
        <Animated.View entering={reduced ? undefined : FadeInDown.duration(220)}>
          <SettingsPanel>
            <MirrorRow />
          </SettingsPanel>
        </Animated.View>
      ) : null}
    </Step>
  );
}

/** One answer to "where": picture, name, what speaks for it and what to keep in mind. */
function PlaceCard({ scene, hue, title, facts, on, onPress }: { scene: SceneArt; hue: HueName; title: string; facts: { icon: IconName; text: string }[]; on: boolean; onPress: () => void }) {
  const { c, shadow } = useTheme();
  const tone = useHue(hue);
  return (
    <Press ground="surface"
      accessibilityRole="radio"
      accessibilityLabel={[title, ...facts.map((f) => f.text)].join(", ")}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={{ borderRadius: radius.card, overflow: "hidden", flexDirection: "row", backgroundColor: c.surface, boxShadow: on ? `0 0 0 2.5px ${c.primary}, ${shadow.md}` : shadow.sm }}
    >
      <Surface style={{ width: 116, alignItems: "center", justifyContent: "center", overflow: "hidden", backgroundColor: tone.tint, backgroundImage: tone.css }}>
        <Scene name={scene} width={scene === "backup" ? 158 : 186} />
      </Surface>
      <View style={{ flex: 1, paddingVertical: 16, paddingLeft: 14, paddingRight: 14, gap: 7, justifyContent: "center", minHeight: 124 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <Txt v="headline" style={{ flex: 1 }}>
            {title}
          </Txt>
          <Tick on={on} />
        </View>
        {facts.map((f) => (
          <View key={f.text} style={{ flexDirection: "row", gap: 6 }}>
            <View style={{ paddingTop: 2 }}>
              <Icon name={f.icon} size={16} color={f.icon === "check" ? c.success : c.textTertiary} />
            </View>
            <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
              {f.text}
            </Txt>
          </View>
        ))}
      </View>
    </Press>
  );
}

/** Before and after, on a card that takes the width. */
function BeforeAfter() {
  const { width } = useWindowDimensions();
  const tone = useHue("cobalt");
  const w = Math.min(width, MAX_WIDTH) - pageInset * 2;
  return (
    <Surface style={{ borderRadius: radius.card, overflow: "hidden", alignItems: "center", paddingVertical: 44, backgroundColor: tone.tint, backgroundImage: tone.css }}>
      <Scene name="hero" width={Math.min(w - 24, 400)} />
    </Surface>
  );
}

function CameraStep({ onPhoto }: { onPhoto: () => void }) {
  const { t, onboard, settings, useProfile } = useApp();
  const [perm, request] = useCameraPermissions();
  const granted = perm?.granted === true;
  const denied = !granted && (settings.onboarding.camera === "denied" || (perm ? !perm.canAskAgain : false));
  const allow = async () => {
    const ok = granted || (await request()).granted;
    onboard({ type: "CAMERA_RESULT", granted: ok });
    if (ok) openCamera(useProfile.cameraDefaultMode);
  };
  return (
    <Step
      centered
      title={t("ob.cam.title")}
      body={t("ob.cam.d")}
      skip={{ label: t("common.skip"), onPress: () => onboard({ type: "SKIP_CAMERA" }) }}
      actions={
        <>
          <Button kind="hero" title={t(granted ? "m.ob.firstScan.go" : "m.ob.camera.allow")} icon="camera" onPress={() => void allow()} />
          <Button kind="ghost" title={t("ob.cam.photo")} icon="photos" onPress={onPhoto} />
        </>
      }
    >
      <BeforeAfter />
      {denied ? <Banner kind="warning" text={t("m.ob.camera.denied")} action={{ label: t("m.common.openSettings"), onPress: openSystemSettings }} /> : null}
    </Step>
  );
}

/** Seen only by someone who came back from the camera without a scan. */
function FirstScan({ onPhoto }: { onPhoto: () => void }) {
  const { t, onboard, useProfile, i18n } = useApp();
  const mode = useProfile.cameraDefaultMode;
  return (
    <Step
      centered
      title={t("ob.first.title")}
      body={t("ob.first.d", { mode: i18n.mode(mode) })}
      skip={{ label: t("common.skip"), onPress: () => onboard({ type: "SKIP_FIRST_SCAN" }) }}
      actions={
        <>
          <Button kind="hero" title={t("m.ob.firstScan.go")} icon="camera" onPress={() => openCamera(mode)} />
          <Button kind="ghost" title={t("ob.cam.photo")} icon="photos" onPress={onPhoto} />
        </>
      }
    >
      <BeforeAfter />
    </Step>
  );
}

const CONSENT: readonly { key: string; icon: IconName; hue: HueName }[] = [
  { key: "camera", icon: "camera", hue: "cobalt" },
  { key: "photos", icon: "photos", hue: "pink" },
  { key: "sensitive", icon: "lock", hue: "emerald" },
];

/** China edition, before anything else. Agree and disagree are equally prominent (§12.6). */
function Consent() {
  const { t, onboard } = useApp();
  const { c } = useTheme();
  const at = () => new Date().toISOString();
  return (
    <Step
      first
      title={t("consent.title")}
      body={t("consent.intro")}
      actions={
        <>
          <Txt v="footnote" center color={c.textSecondary} style={{ marginBottom: 2 }}>
            {t("ob.consent.basic")}
          </Txt>
          <Button kind="secondary" title={t("consent.agree")} onPress={() => onboard({ type: "AGREE", at: at() })} />
          <Button kind="secondary" title={t("consent.disagree")} onPress={() => onboard({ type: "DISAGREE", at: at() })} />
        </>
      }
    >
      <SettingsPanel>
        {CONSENT.map((x) => (
          <SettingRow key={x.key} icon={x.icon} hue={x.hue} label={t(`ob.consent.${x.key}`)} desc={t(`ob.consent.${x.key}.d`)} />
        ))}
      </SettingsPanel>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 20, rowGap: 6, paddingHorizontal: 4 }}>
        <TextLink label={t("ob.consent.doc", { name: t("lg.terms") })} onPress={() => router.push("/legal?doc=terms" as never)} />
        <TextLink label={t("ob.consent.doc", { name: t("lg.privacy") })} onPress={() => router.push("/legal?doc=privacy" as never)} />
      </View>
    </Step>
  );
}
