/**
 * The sheet before anything goes to an AI service: what is sent, to whom, and what is in it. The same
 * sheet hands a request over to an AI app on the phone. `AiConsentHost` is mounted once in the root
 * layout; `askToSend` is called by `useAi()`.
 */
import type { AiImage, Handoff, SendPreview } from "@freedomscan/ai";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { Share, StyleSheet, View } from "react-native";
import { closeUp } from "../lib/ai/text.ts";
import type { OutFile } from "../native/deliver.ts";
import { shareFiles } from "../native/share.ts";
import { useApp } from "../state/app.tsx";
import { useHue } from "./art.tsx";
import { copyWords } from "./copy.ts";
import { Surface } from "./ground.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Banner, Button, Sheet, Txt } from "./kit.tsx";
import { PaperLines } from "./paper.tsx";
import { isCjkText, radius, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";

export type SendQuestion =
  | { kind: "send"; preview: SendPreview; pictures: readonly AiImage[]; /** First time with this account. */ first: boolean }
  | { kind: "hand-off"; handoff: Handoff; files: readonly OutFile[]; pictures: readonly AiImage[] };

type Open = SendQuestion & { answer: (yes: boolean) => void };
let show: ((q: Open) => void) | null = null;

/** True: the user agreed (or the other app got it). */
export function askToSend(q: SendQuestion): Promise<boolean> {
  return new Promise((answer) => (show ? show({ ...q, answer }) : answer(false)));
}

export function AiConsentHost() {
  const [q, setQ] = useState<Open | null>(null);
  const [asking, setAsking] = useState(false);
  const { locked } = useApp();
  // What is asked for after a while of preparing would open above the lock, with the page on it: it waits.
  const visible = asking && !locked;
  useEffect(() => {
    show = (next) => {
      setQ((was) => {
        was?.answer(false);
        return next;
      });
      setAsking(true);
    };
    return () => {
      show = null;
    };
  }, []);
  if (!q) return null;
  const done = (yes: boolean) => {
    setAsking(false);
    q.answer(yes);
  };
  return q.kind === "send" ? <SendSheet q={q} visible={visible} onDone={done} /> : <HandOffSheet q={q} visible={visible} onDone={done} />;
}

/** The first picture as a small sheet of paper, more of them behind it; text is lines on paper. */
function Pile({ pictures, count }: { pictures: readonly AiImage[]; count: number }) {
  const { c, shadow } = useTheme();
  const first = pictures[0];
  const w = 52;
  const h = first ? Math.max(36, Math.min(70, (w * first.height) / Math.max(1, first.width))) : 68;
  const sheet = { width: w, height: h, borderRadius: radius.paper, backgroundColor: c.paper, boxShadow: shadow.paper } as const;
  return (
    <View style={{ width: w + 10, height: 74, alignItems: "center", justifyContent: "center" }}>
      {count > 1 ? <View style={[sheet, { position: "absolute", transform: [{ rotate: "7deg" }, { translateX: 5 }] }]} /> : null}
      <View style={[sheet, { overflow: "hidden" }]}>{first ? <Image cachePolicy="memory" source={{ uri: `data:${first.mime};base64,${first.base64}` }} style={{ width: w, height: h }} contentFit="cover" /> : <PaperLines width={w} height={h} seed="send" />}</View>
    </View>
  );
}

function Way({ pictures, count, to, icon }: { pictures: readonly AiImage[]; count: number; to: string; icon: IconName }) {
  const { c } = useTheme();
  const tone = useHue("violet");
  return (
    <Surface style={{ borderRadius: radius.card, backgroundColor: tone.tint, backgroundImage: tone.css, paddingVertical: 14, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18 }}>
      <Pile pictures={pictures} count={count} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }} importantForAccessibility="no-hide-descendants">
        {[0.25, 0.5, 0.8].map((o) => (
          <View key={o} style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: tone.glyph, opacity: o }} />
        ))}
        <Icon name="right" size={22} color={tone.glyph} />
      </View>
      <View style={{ alignItems: "center", gap: 6, maxWidth: 130 }}>
        <Surface style={{ width: 48, height: 48, borderRadius: 15, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
          <Icon name={icon} size={27} color={tone.text} />
        </Surface>
        <Txt v="label" center lines={2} color={c.text}>
          {to}
        </Txt>
      </View>
    </Surface>
  );
}

function Fact({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  const { c } = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
      <Icon name={icon} size={20} color={c.textTertiary} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <Txt v="label" color={c.textTertiary} style={{ fontWeight: "400" }}>
          {label}
        </Txt>
        <Txt v="callout">{value}</Txt>
      </View>
    </View>
  );
}

function SendSheet({ q, visible, onDone }: { q: Extract<Open, { kind: "send" }>; visible: boolean; onDone: (yes: boolean) => void }) {
  const { t, i18n } = useApp();
  const p = q.preview;
  const what = [p.images > 0 ? t("aix.send.pictures", { count: p.images }) : "", p.characters > 0 ? t("aix.send.text", { count: i18n.number(p.characters) }) : ""].filter(Boolean).join(t("aix.and"));
  const where = p.local ? t(p.encrypted ? "aix.send.home" : "aix.send.home.plain", { host: p.host }) : t("aix.send.host", { host: p.host, place: t(`aix.place.${p.processedIn}`) });
  const personal = p.personalData.map((d) => t(`aix.pii.${d.kind}`, { count: d.count })).join(isCjkText() ? "、" : ", ");
  return (
    <Sheet
      visible={visible}
      onClose={() => onDone(false)}
      title={closeUp(t("aix.send.title", { name: p.provider }))}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button title={t("aix.send.go")} icon="send" onPress={() => onDone(true)} />
          <Button kind="text" title={t("aix.send.no")} onPress={() => onDone(false)} />
        </>
      }
    >
      <Way pictures={q.pictures} count={Math.max(1, p.images)} to={p.provider} icon={p.local ? "computer" : "cloud"} />
      <View style={{ gap: 14, paddingVertical: 6, paddingHorizontal: 4 }}>
        <Fact icon="doc" label={t("aix.send.what")} value={what} />
        <Fact icon={p.local ? "wifi" : "link"} label={t("aix.send.where")} value={where} />
        {personal ? <Fact icon="user" label={t("aix.send.inside")} value={personal} /> : null}
      </View>
      {p.needsConsent ? <Banner kind="warning" text={t("aix.send.sensitive")} /> : <Hint text={t("aix.send.once")} />}
    </Sheet>
  );
}

function Hint({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 4 }}>
      {text}
    </Txt>
  );
}

function HandOffSheet({ q, visible, onDone }: { q: Extract<Open, { kind: "hand-off" }>; visible: boolean; onDone: (yes: boolean) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { handoff: h, files } = q;
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    await copyWords(h.prompt, t("aix.hand.copied"));
    onDone(true);
  };
  const go = async () => {
    setBusy(true);
    try {
      if (files.length === 0) {
        const r = await Share.share({ message: h.prompt }, { dialogTitle: h.title });
        if (r.action === Share.dismissedAction) return;
      } else {
        await Clipboard.setStringAsync(h.prompt);
        await shareFiles(files);
      }
      onDone(true);
    } catch {
      toast(t("aix.hand.failed"), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const steps = files.length > 0 ? [t("aix.hand.step.app", { count: files.length }), t("aix.hand.step.paste"), t("aix.hand.step.send")] : [];
  return (
    <Sheet
      visible={visible}
      onClose={() => onDone(false)}
      title={t("aix.hand.title")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button title={t("aix.hand.go")} icon="share" loading={busy} onPress={() => void go()} />
          <Button kind="text" title={t("aix.hand.copy")} onPress={() => void copy()} />
        </>
      }
    >
      {steps.length > 0 ? (
        <View style={{ gap: 10, paddingVertical: 4 }}>
          {steps.map((s, i) => (
            <View key={s} style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              <Surface style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c.primarySubtle, alignItems: "center", justifyContent: "center" }}>
                <Txt v="label" color={c.primaryText} tabular>
                  {i + 1}
                </Txt>
              </Surface>
              <Txt v="callout" style={{ flex: 1 }}>
                {s}
              </Txt>
            </View>
          ))}
        </View>
      ) : null}
      <View style={{ borderRadius: radius.md, backgroundColor: c.bgSecondary, padding: 14, gap: 6 }}>
        <Txt v="label" color={c.textTertiary}>
          {t("aix.hand.what")}
        </Txt>
        <Txt v="footnote" color={c.textSecondary} lines={9} selectable>
          {h.prompt}
        </Txt>
      </View>
      {h.needsConsent ? <Banner kind="warning" text={t("aix.hand.sensitive")} /> : null}
      <View style={{ height: StyleSheet.hairlineWidth }} />
    </Sheet>
  );
}
