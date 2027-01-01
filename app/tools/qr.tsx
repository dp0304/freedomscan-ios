/**
 * Codes (掃碼): point the phone at a QR code or bar code and see what it says before anything opens.
 * Several codes in view can be tapped one by one; "one after another" collects a whole shelf or a
 * pile of invoices into a list. `?image=<file uri>` reads the codes in that picture.
 */
import * as Haptics from "expo-haptics";
import { router, Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { joinCodes, lineOf, wantsHalf, type CodeContent, type CodeType } from "../../src/lib/codes/content.ts";
import type { CodeRecord } from "../../src/lib/codes/history.ts";
import { canReadCodes, forgetCode, readCodes, recallCode, rememberCode, useCodeHistory } from "../../src/native/codes.ts";
import { pickImages } from "../../src/native/platform.ts";
import { ScanCamera, type CameraErrorCode, type CameraReadyEvent, type ScannedBarcode } from "../../src/native/scan-camera.tsx";
import { useApp } from "../../src/state/app.tsx";
import { useCameraAccess } from "../../src/state/camera-access.ts";
import { usePref } from "../../src/state/prefs.ts";
import { HueTile } from "../../src/ui/art.tsx";
import { CodeHistory } from "../../src/ui/codes/code-history.tsx";
import { CodeMarks, type SeenCode } from "../../src/ui/codes/code-marks.tsx";
import { CodeSheet, type OpenCode } from "../../src/ui/codes/code-sheet.tsx";
import { kindName, KINDS } from "../../src/ui/codes/kinds.ts";
import { BUTTON_COLUMN } from "../../src/ui/column.tsx";
import { DARK_BAR_H, DarkPill, DarkScreen, DarkSwitch, dimText } from "../../src/ui/dark.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Icon, type IconName } from "../../src/ui/icons.tsx";
import { IconButton, ListRow, Sheet, Txt } from "../../src/ui/kit.tsx";
import { useReducedMotion } from "../../src/ui/motion.ts";
import { goBack } from "../../src/ui/nav-bar.tsx";
import { NotAllowed } from "../../src/ui/pictures/tool-camera.tsx";
import { Press } from "../../src/ui/press.tsx";
import { DARK_THEME, LIGHT_THEME, onCamera, ThemeContext, themeFor } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";
import { useBack } from "../../src/ui/use-back.ts";

interface Seen extends SeenCode {
  type: CodeType;
  text: string;
  more?: string;
}
type Way = "one" | "row";
const isWay = (v: unknown): v is Way => v === "one" || v === "row";

/** Long enough for a second code to show up, too short to be noticed. */
const SETTLE_MS = 240;
/** An e-invoice whose left code says that goods stand in the right one, which is not read yet. */
const SETTLE_HALF_MS = 900;
const FOOT = 92;

/** `at`: the corners in one measure for both directions, so that near is near. */
const asSeen = (codes: readonly { type: CodeType; text: string; view: ScannedBarcode["view"]; at: readonly { x: number; y: number }[] | null }[]): Seen[] =>
  joinCodes(codes).map((c) => ({ key: `${c.type}:${c.text}`, type: c.type, text: c.text, content: c.content, view: c.view, ...(c.more ? { more: c.more } : {}) }));
const isHalf = (c: Seen): boolean => c.content.kind === "invoice" && c.content.half === true;

export default function ScanCodes() {
  const { image } = useLocalSearchParams<{ image?: string }>();
  const { t, scheme, locked } = useApp();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const focused = useIsFocused() && !locked;
  const still = useReducedMotion();
  const [access, askAccess] = useCameraAccess();
  const [way, setWay] = usePref<Way>("codes.way", "one", isWay);
  const [torch, setTorch] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [ratio, setRatio] = useState(1);
  const [ready, setReady] = useState<CameraReadyEvent | null>(null);
  const [error, setError] = useState<CameraErrorCode | null>(null);
  const [seen, setSeen] = useState<Seen[]>([]);
  const [open, setOpen] = useState<(OpenCode & { record?: CodeRecord }) | null>(null);
  const [several, setSeveral] = useState<Seen[] | null>(null);
  const [history, setHistory] = useState(false);
  const [reading, setReading] = useState(false);
  /** Noted since the camera is open, in "one after another". */
  const [noted, setNoted] = useState<ReadonlySet<string>>(new Set());
  /** Closed by the user while it is still in view: it doesn't open again by itself. */
  const waved = useRef<string | null>(null);
  /** Noted with both codes. */
  const whole = useRef(new Set<string>());
  const past = useCodeHistory();
  useBack(history ? () => setHistory(false) : null);

  const show = (c: { type: CodeType; text: string; content: CodeContent; more?: string }) => {
    waved.current = `${c.type}:${c.text}`;
    rememberCode({ type: c.type, text: c.text, ...(c.more ? { more: c.more } : {}) });
    setOpen({ text: c.text, content: c.content });
  };

  const live = focused && !history && open === null && several === null;
  // One code alone opens by itself; with several, people choose. Half an invoice waits for the other half.
  const alone = way === "one" && live && seen.length === 1 && !isHalf(seen[0] as Seen) ? (seen[0] as Seen) : null;
  useEffect(() => {
    if (!alone || waved.current === alone.key) return undefined;
    const id = setTimeout(() => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      show(alone);
    }, !alone.more && wantsHalf(alone.text) ? SETTLE_HALF_MS : SETTLE_MS);
    return () => clearTimeout(id);
  }, [alone?.key, alone?.more]);
  const onCodes = (codes: ScannedBarcode[]) => {
    const now = asSeen(codes.map((c) => ({ ...c, at: c.view ? c.view.map((p) => ({ x: p.x * width, y: p.y * height })) : null })));
    if (waved.current && !now.some((c) => c.key === waved.current)) waved.current = null;
    setSeen(now);
    if (way !== "row" || !live) return;
    const fresh = now.filter((c) => !noted.has(c.key) && !isHalf(c));
    // Its second code came into view later: the entry is completed, and nothing is counted twice.
    for (const c of now) {
      if (!c.more || whole.current.has(c.key)) continue;
      whole.current.add(c.key);
      if (noted.has(c.key)) rememberCode({ type: c.type, text: c.text, more: c.more });
    }
    if (fresh.length === 0) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    for (const c of fresh) rememberCode({ type: c.type, text: c.text, ...(c.more ? { more: c.more } : {}) });
    setNoted((s) => new Set([...s, ...fresh.map((c) => c.key)]));
  };

  const readPicture = async (uri: string) => {
    setReading(true);
    try {
      const found = asSeen((await readCodes(uri)).map((c) => ({ type: c.type, text: c.text, view: null, at: c.corners && c.corners.length === 8 ? [0, 2, 4, 6].map((i) => ({ x: c.corners![i]!, y: c.corners![i + 1]! })) : null })));
      if (found.length === 0) toast(t("cd.none"), { tone: "warning" });
      else if (found.length === 1) show(found[0] as Seen);
      else setSeveral(found);
    } catch (e) {
      toastError(t, e);
    } finally {
      setReading(false);
    }
  };
  useEffect(() => {
    if (image) void readPicture(image);
  }, [image]);
  const pick = async () => {
    try {
      const [file] = await pickImages(false);
      if (file) await readPicture(file.uri);
    } catch (e) {
      toastError(t, e);
    }
  };
  const make = (text: string) => {
    setOpen(null);
    router.push({ pathname: "/tools/qr-make", params: { text } } as never);
  };

  const remove = (r: CodeRecord) => {
    setOpen(null);
    forgetCode(r.id);
    toast(t("cd.deleted"), { label: t("common.undo"), onPress: () => recallCode(r) });
  };

  const sheets = (
    <ThemeContext.Provider value={scheme === "dark" ? DARK_THEME : LIGHT_THEME}>
      <CodeSheet code={open} onClose={() => setOpen(null)} onMake={make} onDelete={open?.record ? () => remove(open.record as CodeRecord) : undefined} />
      <Sheet visible={several !== null} onClose={() => setSeveral(null)} title={t("cd.several", { count: several?.length ?? 0 })} closeLabel={t("common.close")}>
        <View style={{ marginHorizontal: -20 }}>
          {(several ?? []).map((c) => (
            <ListRow
              key={c.key}
              left={<HueTile icon={KINDS[c.content.kind].icon} hue={KINDS[c.content.kind].hue} size={36} />}
              title={lineOf(c.content) || kindName(t, c.content.kind)}
              subtitle={kindName(t, c.content.kind)}
              onPress={() => {
                setSeveral(null);
                setTimeout(() => show(c), 330);
              }}
            />
          ))}
        </View>
      </Sheet>
    </ThemeContext.Provider>
  );

  if (history)
    return (
      <ThemeContext.Provider value={themeFor(scheme)}>
        <CodeHistory onBack={() => setHistory(false)} onOpen={(record, e) => setOpen({ text: record.text, content: e.content, record })} />
        {sheets}
      </ThemeContext.Provider>
    );
  if (access === "wait") return <DarkScreen />;
  if (access !== "yes")
    return (
      <>
        <NotAllowed
          art="qr_scan"
          title={t("tool2.qr_scan")}
          blocked={access === "blocked"}
          other={canReadCodes ? { icon: "photos", label: t("cd.picture"), busy: reading, onPress: () => void pick() } : undefined}
          onAllow={askAccess}
          onBack={goBack}
        />
        {sheets}
      </>
    );

  const top = insets.top + DARK_BAR_H;
  const bottom = Math.max(insets.bottom, 10) + 8 + FOOT;
  const maxZoom = ready?.maxZoom ?? 1;
  const zoomTo = (r: number) => {
    const lo = ready?.minZoom ?? 1;
    setZoom(Math.min(1, Math.max(0, (1 / lo - 1 / r) / Math.max(1e-6, 1 / lo - 1 / maxZoom))));
    setRatio(r);
  };
  // Closed, but still in view: the word on it opens it again.
  const again = seen.length === 1 && waved.current === seen[0]?.key;
  const marks = seen.map((c) => (way === "row" && noted.has(c.key) ? { ...c, done: true } : c));
  const hint = seen.length > 0 && seen.every(isHalf) ? t("cd.inv.both") : way === "row" ? (noted.size > 0 ? t("cd.row.count", { count: noted.size }) : t("cd.row.hint")) : seen.length > 1 ? t("cd.choose") : seen.length === 0 ? t("cd.hint") : null;

  return (
    <DarkScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <ScanCamera
        style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}
        active={focused && !history}
        flash={torch ? "torch" : "off"}
        zoom={zoom}
        aspect="16:9"
        detect="none"
        barcodes
        onBarcodes={onCodes}
        onCameraReady={(e) => {
          setReady(e);
          setError(null);
        }}
        onMountError={(e) => setError(e.code)}
        onZoom={(e) => {
          setZoom(e.zoom);
          setRatio(e.ratio);
        }}
      />
      <CodeMarks codes={marks} width={width} height={height} bottom={bottom + 62} tags={seen.length > 1 || again} onPress={show} />

      <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, height: top + 36, backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.62) 0%, rgba(0,0,0,0.36) 55%, rgba(0,0,0,0) 100%)" }} />
      <View style={{ height: top, paddingTop: insets.top, paddingHorizontal: 6, flexDirection: "row", alignItems: "center" }}>
        <IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={goBack} />
        <Txt v="headline" color={onCamera} lines={1} header style={{ flex: 1, paddingLeft: 6, fontSize: 17 }}>
          {t("tool2.qr_scan")}
        </Txt>
        <IconButton size={44} icon="torch" color={torch ? DARK_THEME.c.primary : onCamera} selected={torch} disabled={ready?.hasFlash === false} label={`${t("cd.torch")}, ${t(torch ? "ca.flash.on" : "ca.flash.off")}`} onPress={() => setTorch(!torch)} />
      </View>

      <View pointerEvents="box-none" style={{ alignItems: "center", paddingTop: 10, minHeight: 60 }}>
        {hint && !error ? (
          <Animated.View key={way === "row" ? "row" : hint} entering={still ? undefined : FadeIn.duration(160)} exiting={still ? undefined : FadeOut.duration(120)}>
            <DarkPill text={hint} />
          </Animated.View>
        ) : null}
      </View>

      {error ? (
        <View accessibilityLiveRegion="polite" style={{ position: "absolute", left: 32, right: 32, top, bottom, alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon name="camera" size={40} color={dimText} />
          <Txt v="headline" color={onCamera} center>
            {t(`ca.e.${error === "permission" ? "failed" : error}`)}
          </Txt>
          <Txt v="footnote" color={dimText} center>
            {t(`ca.e.${error === "permission" ? "failed" : error}.d`)}
          </Txt>
        </View>
      ) : null}

      <View style={{ flex: 1 }} pointerEvents="none" />
      {ready && maxZoom >= 2 && !error ? (
        <Press
          accessibilityRole="button"
          accessibilityLabel={t("ca.zoom", { ratio: `${ratio.toFixed(1)}×` })}
          onPress={() => zoomTo(ratio < 1.9 ? 2 : 1)}
          hitSlop={8}
          style={{ position: "absolute", right: 14, bottom: bottom + 12, minWidth: 40, height: 40, borderRadius: 20, paddingHorizontal: 8, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", overflow: "hidden" }}
        >
          <Txt v="label" color={onCamera} tabular weight="600">
            {`${ratio % 1 < 0.05 || ratio % 1 > 0.95 ? Math.round(ratio) : ratio.toFixed(1)}×`}
          </Txt>
        </Press>
      ) : null}
      <View style={{ alignItems: "center", paddingBottom: 15 }}>
        <View style={{ borderRadius: 17, backgroundColor: "rgba(0,0,0,0.42)" }}>
          <DarkSwitch
            options={[
              { value: "one", label: t("cd.way.one") },
              { value: "row", label: t("cd.way.row") },
            ]}
            value={way}
            onChange={(v) => {
              setWay(v);
              setNoted(new Set());
              whole.current.clear();
              waved.current = null;
            }}
          />
        </View>
      </View>
      <View style={{ height: bottom, paddingBottom: bottom - FOOT, backgroundColor: "rgba(0,0,0,0.72)", borderTopLeftRadius: 24, borderTopRightRadius: 24, flexDirection: "row", alignItems: "center", paddingHorizontal: Math.max(14, (width - BUTTON_COLUMN) / 2) }}>
        {canReadCodes ? <Foot icon="photos" label={t("cd.picture")} busy={reading} onPress={() => void pick()} /> : null}
        <Foot icon="qrCode" label={t("cd.make")} onPress={() => router.push("/tools/qr-make" as never)} />
        <Foot icon="history" label={t("cd.history")} count={way === "row" ? noted.size : 0} disabled={past.length === 0} onPress={() => setHistory(true)} />
      </View>
      {sheets}
    </DarkScreen>
  );
}

function Foot({ icon, label, onPress, busy, disabled, count }: { icon: IconName; label: string; onPress: () => void; busy?: boolean; disabled?: boolean; count?: number }) {
  const off = busy || disabled;
  return (
    <Press accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count}` : label} accessibilityState={{ busy: Boolean(busy), disabled: Boolean(disabled) }} disabled={off} onPress={onPress} ripple={false} scaleOnAndroid style={{ flex: 1, minHeight: 64, alignItems: "center", justifyContent: "center", gap: 6, opacity: off ? 0.4 : 1 }}>
      <View>
        <Icon name={icon} size={25} color={onCamera} />
        {count ? (
          <View style={{ position: "absolute", top: -7, left: 16, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: DARK_THEME.c.accent, alignItems: "center", justifyContent: "center" }}>
            <Txt v="caption" color={DARK_THEME.c.onAccent} tabular weight="700" style={{ fontSize: 11, lineHeight: 14 }}>
              {count}
            </Txt>
          </View>
        ) : null}
      </View>
      <Txt v="label" color={dimText} lines={1} style={{ fontSize: 12, lineHeight: 16 }}>
        {label}
      </Txt>
    </Press>
  );
}
