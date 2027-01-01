/**
 * Make a code (製作 QR 碼): what it should say first, then how it looks. The code is there while people
 * change it, and the app reads it back the whole time: a code nobody can scan never leaves unnoticed.
 */
import type { BarcodeStyle, QrPosterId } from "@freedomscan/studio/compose";
import { QR_POSTER_COLORS, qrText } from "@freedomscan/studio/compose/codes";
import { Image } from "expo-image";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { lineOf, readCode } from "../../src/lib/codes/content.ts";
import { contentOf, fieldsFor, LOOKS, MAKE_KINDS, problem, styleOf, tooLong, valuesFrom, type LookId, type MadeCode, type MakeField, type MakeKind, type MakeValues } from "../../src/lib/codes/make.ts";
import { pageLang } from "../../src/lib/pictures/lang.ts";
import { coordsText } from "../../src/lib/pictures/place.ts";
import { isRough, kilometres } from "../../src/lib/pictures/position.ts";
import { isoDate } from "../../src/lib/time.ts";
import { canReadCodes, readCodes } from "../../src/native/codes.ts";
import { engine } from "../../src/native/engine/index.ts";
import { keepAndStay, printPictures, sharePictures, toAlbum } from "../../src/native/picture-out.ts";
import { useTile } from "../../src/native/tiles.ts";
import { useWhere } from "../../src/native/where.ts";
import { useApp } from "../../src/state/app.tsx";
import { usePref } from "../../src/state/prefs.ts";
import { HueTile } from "../../src/ui/art.tsx";
import { KINDS, kindName } from "../../src/ui/codes/kinds.ts";
import { useColumn } from "../../src/ui/column.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Canvas, Surface } from "../../src/ui/ground.tsx";
import { Button, Chip, Sheet, TextField, ToggleRow, Txt, useKeyboardHeight } from "../../src/ui/kit.tsx";
import { goBack } from "../../src/ui/nav-bar.tsx";
import { AddPictures, type AddedPicture } from "../../src/ui/pictures/add-pictures.tsx";
import { DateField } from "../../src/ui/pictures/slot-form.tsx";
import { ActionTile, AddTile, ColorRow, FieldTile, OptionRows, OptionStrip, OptionTile, StagePill, Studio, WordChoice } from "../../src/ui/pictures/studio.tsx";
import { useJob, useRender } from "../../src/ui/pictures/use-render.ts";
import { Press } from "../../src/ui/press.tsx";
import { pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";

type T = ReturnType<typeof useApp>["t"];
const nameOf = (t: T, kind: MakeKind): string => (kind === "barcode" ? t("cd.m.barcode") : kindName(t, kind));
const tileOf = (kind: MakeKind) => (kind === "barcode" ? KINDS.product : KINDS[kind]);

export default function MakeCodeScreen() {
  const { text } = useLocalSearchParams<{ text?: string }>();
  const { t } = useApp();
  const given = useMemo(() => (text ? valuesFrom(readCode(text), text) : null), [text]);
  const [kind, setKind] = useState<MakeKind | null>(given?.kind ?? null);
  const [step, setStep] = useState<"form" | "look">(given && contentOf(given.kind, given.values) ? "look" : "form");
  // Going back keeps what was written.
  const [drafts, setDrafts] = useState<Partial<Record<MakeKind, MakeValues>>>(given ? { [given.kind]: given.values } : {});
  const [me, setMe] = usePref<string>("codes.me", "");
  const back = () => {
    if (step === "look") return setStep("form");
    setKind(null);
  };
  useBack(kind && !(given && step === "look") ? back : null);

  const start = (k: MakeKind): MakeValues => {
    if (k === "contact" && me) {
      try {
        return JSON.parse(me) as MakeValues;
      } catch {
        return {};
      }
    }
    return k === "event" ? { day: isoDate() } : {};
  };
  if (!kind)
    return (
      <ToolScreen title={t("tool2.qr_make")}>
        <Kinds
          onPick={(k) => {
            setKind(k);
            setStep("form");
          }}
        />
      </ToolScreen>
    );
  const values = drafts[kind] ?? start(kind);
  if (step === "form") return <Form key={kind} kind={kind} values={values} onChange={(v) => setDrafts((d) => ({ ...d, [kind]: v }))} onBack={back} onDone={() => setStep("look")} />;
  const code = contentOf(kind, values);
  if (!code) return null;
  return <Look kind={kind} code={code} values={values} onEdit={() => setStep("form")} onBack={given ? goBack : back} onOut={() => kind === "contact" && setMe(JSON.stringify(values))} />;
}

// What it should say ------------------------------------------------------------------------------------

function Kinds({ onPick }: { onPick: (kind: MakeKind) => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const { width, fontScale } = useColumn();
  const cols = width > 700 ? 4 : fontScale > 1.5 ? 1 : 2;
  const w = Math.floor((width - pageInset * 2 - 12 * (cols - 1)) / cols);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
      {MAKE_KINDS.map((k) => (
        <Press ground="surface" key={k} accessibilityRole="button" accessibilityLabel={`${nameOf(t, k)}, ${t(`cd.m.${k}.d`)}`} onPress={() => onPick(k)} scaleOnAndroid style={{ width: w, minHeight: 116, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 14, gap: 12, overflow: "hidden" }}>
          <HueTile icon={tileOf(k).icon} hue={tileOf(k).hue} size={40} />
          <View style={{ gap: 1 }}>
            <Txt v="headline" lines={1}>
              {nameOf(t, k)}
            </Txt>
            <Txt v="footnote" lines={2} color={c.textSecondary}>
              {t(`cd.m.${k}.d`)}
            </Txt>
          </View>
        </Press>
      ))}
    </View>
  );
}

function Form({ kind, values, onChange, onBack, onDone }: { kind: MakeKind; values: MakeValues; onChange: (v: MakeValues) => void; onBack: () => void; onDone: () => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  // Complaints come after somebody left a field or wants to go on, not while they type.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [tried, setTried] = useState(false);
  const fields = fieldsFor(kind, values);
  const set = (key: string, v: string | boolean | undefined) => onChange({ ...values, [key]: v });
  const said = (f: MakeField): string | null => {
    const v = values[f.key];
    const empty = typeof v !== "string" || v.trim() === "";
    if (empty) return tried && f.need ? t("cd.e.need") : null;
    const p = tried || left.has(f.key) ? problem(kind, f, values) : null;
    return p ? t(p.key, p.params) : null;
  };
  const code = contentOf(kind, values);
  const long = code?.type === "qr" && tooLong(qrText(code.data));
  const endsEarly = kind === "event" && !code && tried && fields.every((f) => said(f) === null);
  const go = () => {
    setTried(true);
    if (code && !long) onDone();
  };
  return (
    // The button stays in reach while people type.
    <Canvas style={{ paddingBottom: Math.max(0, keyboard - insets.bottom) }}>
      <ToolScreen title={nameOf(t, kind)} onBack={onBack} bar={<Button kind="hero" icon={kind === "barcode" ? "barcode" : "qrCode"} title={t("cd.m.go")} onPress={go} />} gap={18}>
      {fields.map((f, i) => (
        <View key={f.key} style={{ gap: 8 }}>
          {f.kind === "switch" ? (
            <View style={{ marginHorizontal: -16 }}>
              <ToggleRow title={t(f.label)} value={values[f.key] === true} onChange={(v) => set(f.key, v)} />
            </View>
          ) : f.kind === "date" ? (
            <DateField label={t(f.label)} value={typeof values[f.key] === "string" && values[f.key] ? (values[f.key] as string) : null} onChange={(v) => set(f.key, v)} />
          ) : (
            <TextField
              label={t(f.label)}
              value={typeof values[f.key] === "string" ? (values[f.key] as string) : ""}
              onChangeText={(v) => set(f.key, v)}
              onBlur={() => setLeft((s) => new Set([...s, f.key]))}
              placeholder={f.eg}
              autoFocus={i === 0 && fields.length <= 2 && !values[f.key]}
              multiline={f.kind === "lines"}
              secure={f.kind === "secret"}
              revealLabel={f.kind === "secret" ? t("cd.show") : undefined}
              keyboardType={f.kind === "url" ? "url" : f.kind === "email" ? "email-address" : f.kind === "phone" ? "phone-pad" : f.kind === "time" || f.kind === "coords" ? "numbers-and-punctuation" : "default"}
              autoCapitalize={f.kind === "url" || f.kind === "email" || f.kind === "secret" || f.kind === "code" ? "none" : undefined}
              autoCorrect={f.kind === "line" || f.kind === "lines" ? undefined : false}
              error={long && f.need ? t("cd.e.long") : endsEarly && f.key === "endClock" ? t("cd.e.end") : said(f)}
            />
          )}
          {f.kind === "date" && said(f) ? <Complaint text={said(f) as string} /> : null}
          {f.kind === "coords" ? <Here typed={values[f.key]} onHere={(at, label) => onChange({ ...values, [f.key]: at, ...(label && !values.label ? { label } : {}) })} /> : null}
        </View>
      ))}
      </ToolScreen>
    </Canvas>
  );
}

function Complaint({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <Txt v="footnote" color={c.danger}>
      {text}
    </Txt>
  );
}

/** Fills in where the phone is, when asked. `typed`: what the field says; whoever typed something meanwhile keeps it. */
function Here({ typed, onHere }: { typed: unknown; onHere: (at: string, label: string) => void }) {
  const { t } = useApp();
  /** What the field said when somebody asked. */
  const [asked, setAsked] = useState<{ typed: unknown } | null>(null);
  const [no, setNo] = useState<string | null>(null);
  const where = useWhere(asked !== null);
  const { c } = useTheme();
  useEffect(() => {
    if (!asked || where.state === "off" || where.state === "finding") return;
    // A code leads people to the door, not into the next street: a better answer is worth the wait, as long as there may be one.
    if (where.looking && (where.state === "none" || (where.state === "found" && (where.where.accuracy ?? Infinity) > 30))) return;
    if (where.state !== "found") setNo(t("cd.m.nowhere"));
    else if (isRough(where.where)) setNo(t("cd.m.rough", { km: kilometres(where.where) }));
    else if (typed === asked.typed) onHere(coordsText(where.where), where.where.place);
    setAsked(null);
  }, [asked, where]);
  return (
    <View style={{ alignItems: "flex-start", gap: 6 }}>
      <Chip icon="location" label={t(asked ? "cd.m.finding" : "cd.m.here")} onPress={() => (setNo(null), setAsked({ typed }))} disabled={asked !== null} />
      {no ? (
        <Txt v="footnote" color={c.textSecondary}>
          {no}
        </Txt>
      ) : null}
    </View>
  );
}

// How it looks --------------------------------------------------------------------------------------------

type Tab = "content" | "layout" | "look" | "color" | "logo";
const INKS = ["#101828", "#1D4ED8", "#6D28D9", "#0F766E", "#166534", "#9F1239", "#9A3412"] as const;
const PAPERS = ["#FFFFFF", "#F4EFE4", "#EAF1FF", "#EAF7F0", "#FFF0EC", "#FFF7DB"] as const;
const isLook = (v: unknown): v is LookId => LOOKS.includes(v as LookId);
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const POSTER: Partial<Record<MakeKind, QrPosterId>> = { wifi: "qr-poster-wifi", contact: "qr-poster-contact" };
/** Pixels: enough for a print as large as a hand, and for a poster on A5. */
const FULL = { code: 1600, poster: 1800 };
type Texts = { title?: string; text?: string; footer?: string };
type Verdict = "easy" | "large" | "no";

/** Reads the picture back: small, as from a step away, then as it is. */
async function verdictOf(uri: string, type: "qr" | "ean13" | "code128", said: string): Promise<Verdict> {
  const same = (found: { text: string }[]) => found.some((f) => f.text === said);
  if (same(await readCodes(uri, { kinds: [type], side: type === "qr" ? 230 : 420 }))) return "easy";
  return same(await readCodes(uri, { kinds: [type], side: 1600 })) ? "large" : "no";
}

function Look({ kind, code, values, onEdit, onBack, onOut }: { kind: MakeKind; code: MadeCode; values: MakeValues; onEdit: () => void; onBack: () => void; onOut: () => void }) {
  const app = useApp();
  const { t, i18n, locale } = app;
  const { c, shadow } = useTheme();
  const lang = pageLang(locale);
  const job = useJob();
  const bars = code.type === "barcode";
  const [tab, setTab] = useState<Tab>(bars ? "look" : "layout");
  const [look, setLook] = usePref<LookId>("codes.look", "rounded", isLook);
  const [ink, setInk] = usePref<string>("codes.ink", INKS[0], isHex);
  const [paper, setPaper] = usePref<string>("codes.paper", PAPERS[0], isHex);
  const [gradient, setGradient] = usePref<boolean>("codes.gradient", false);
  const [poster, setPoster] = useState(false);
  const [texts, setTexts] = useState<Texts>({});
  const [writing, setWriting] = useState(false);
  const [logo, setLogo] = useState<AddedPicture | null>(null);
  const [adding, setAdding] = useState(false);
  const [tall, setTall] = usePref<"low" | "mid" | "tall">("codes.bars", "mid", (v): v is "low" | "mid" | "tall" => v === "low" || v === "mid" || v === "tall");
  const [digits, setDigits] = usePref<boolean>("codes.digits", true);

  const said = code.type === "qr" ? qrText(code.data) : code.data.type === "ean13" ? code.data.digits : code.data.text;
  const symbol = code.type === "qr" ? "qr" : code.data.type;
  const line = lineOf(readCode(said, symbol)).slice(0, 40);
  const title = `${nameOf(t, kind)} ${line}`.trim();
  const design = POSTER[kind] ?? "qr-poster-link";
  const own = QR_POSTER_COLORS[design];
  const make = (full: boolean, signal: AbortSignal): Promise<{ uri: string; width: number; height: number }> => {
    if (code.type === "barcode") {
      const bar = full ? 8 : 5;
      const style: BarcodeStyle = { bar, height: bar * { low: 34, mid: 60, tall: 100 }[tall], text: digits, ...(code.title ? { title: code.title } : {}) };
      return engine.call("compose.barcode", { data: code.data, style }, { signal });
    }
    const mark = logo ? { logo: logo.uri } : {};
    if (poster) return engine.call("compose.qr", { data: code.data, poster: { design, lang, width: full ? FULL.poster : 960, ...(ink !== INKS[0] ? { accent: ink } : {}), ...filled(texts) }, ...mark }, { signal });
    return engine.call("compose.qr", { data: code.data, style: { ...styleOf({ look, color: ink, gradient, background: paper, logo: logo !== null }, said), size: full ? FULL.code : 720 }, ...mark }, { signal });
  };
  const pic = useRender((signal) => make(false, signal), [said, look, ink, paper, gradient, poster, texts, logo?.uri, tall, digits, code.type === "barcode" ? code.title : ""], 50);
  const check = useRender(pic.value && canReadCodes ? () => verdictOf((pic.value as { uri: string }).uri, symbol, said).then((v) => ({ v, uri: (pic.value as { uri: string }).uri })) : null, [pic.value?.uri], 0);
  const verdict = check.value && check.value.uri === pic.value?.uri ? check.value.v : null;
  const lastVerdict = useRef<Verdict | null>(null);
  if (verdict) lastVerdict.current = verdict;
  const shown = verdict ?? lastVerdict.current;

  const finish = (name: string, fn: (made: { uri: string; width: number; height: number }, signal: AbortSignal) => Promise<unknown>) =>
    void job.run(name, async (signal) => {
      try {
        const made = await make(true, signal);
        if (signal.aborted) return;
        await fn(made, signal);
        onOut();
      } catch (e) {
        if (!signal.aborted) toastError(t, e, title);
      }
    });
  const valueOf = (f: MakeField): string => {
    const v = values[f.key];
    if (typeof v === "boolean") return v ? t("ca.flash.on") : "";
    if (!v) return "";
    return f.kind === "secret" ? "••••••" : f.kind === "date" ? i18n.date(v, "medium") : v;
  };
  // A Wi-Fi password doesn't belong into the text that search looks through.
  const words = kind === "wifi" ? String(values.ssid ?? "") : said;
  const fields = fieldsFor(kind, values).filter((f) => f.kind !== "switch" || values[f.key] === true);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <Studio<Tab>
        title={nameOf(t, kind)}
        subtitle={kind === "barcode" ? (symbol === "ean13" ? "EAN-13" : "Code 128") : line}
        onBack={onBack}
        stage={(box) => {
          const p = pic.value;
          const ratio = p ? p.width / p.height : 1;
          const flat = !poster;
          const pad = flat ? 14 : 0;
          const room = { width: Math.min(box.width - 56, flat && !bars ? 340 : 460), height: box.height - 76 };
          const w = Math.min(room.width - pad * 2, (room.height - pad * 2) * ratio);
          const back = bars ? "#FFFFFF" : paper;
          return (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingBottom: 40 }}>
              <View accessible accessibilityRole="image" accessibilityLabel={title} style={{ padding: pad, borderRadius: flat ? 24 : 10, backgroundColor: flat ? back : c.bgSecondary, overflow: "hidden", boxShadow: shadow.lg }}>
                <View style={{ width: w, height: w / ratio }}>{p ? <Image source={{ uri: p.uri }} cachePolicy="memory" contentFit="fill" transition={120} style={{ flex: 1 }} /> : null}</View>
              </View>
            </View>
          );
        }}
        wait={pic}
        float={shown ? <StagePill icon={shown === "no" ? "warning" : shown === "large" ? "info" : "checkCircle"} text={t(`cd.v.${shown}`)} /> : null}
        tabs={
          bars
            ? [
                { id: "content", icon: "edit", label: t("cd.tab.content") },
                { id: "look", icon: "barcode", label: t("cd.tab.look") },
              ]
            : [
                { id: "content", icon: "edit", label: t("cd.tab.content") },
                { id: "layout", icon: "layout", label: t("cd.tab.layout"), dot: poster },
                ...(poster ? [] : [{ id: "look" as const, icon: "qrCode" as const, label: t("cd.tab.look") }]),
                { id: "color", icon: "palette", label: t("cd.tab.color") },
                { id: "logo", icon: "photo", label: t("cd.tab.logo"), dot: logo !== null },
              ]
        }
        tab={tab}
        onTab={setTab}
        options={
          tab === "content" ? (
            <OptionStrip>
              {fields.map((f) => (
                <FieldTile key={f.key} label={t(f.label)} value={valueOf(f)} empty={t("pi.form.empty")} onPress={onEdit} width={f.kind === "lines" || fields.length === 1 ? 220 : 142} />
              ))}
            </OptionStrip>
          ) : tab === "layout" ? (
            <OptionStrip gap={12}>
              <OptionTile label={t("cd.layout.code")} on={!poster} onPress={() => setPoster(false)} width={76} height={68}>
                <LookTile look={look} size={56} />
              </OptionTile>
              <OptionTile
                label={t("cd.layout.poster")}
                on={poster}
                onPress={() => {
                  setPoster(true);
                }}
                width={76}
                height={68}
              >
                <PosterTile design={design} />
              </OptionTile>
              {poster
                ? (["title", "text", "footer"] as const).map((k) => <FieldTile key={k} label={t(`cd.poster.${k}`)} value={texts[k] ?? ""} empty={t("cd.poster.ready")} onPress={() => setWriting(true)} width={132} />)
                : null}
            </OptionStrip>
          ) : tab === "look" ? (
            bars ? (
              <OptionRows>
                <WordChoice label={t("cd.bars.height")} options={(["low", "mid", "tall"] as const).map((v) => ({ value: v, label: t(`cd.bars.${v}`) }))} value={tall} onChange={setTall} />
                <WordChoice label={t("cd.bars.text")} options={[{ value: "on", label: t("cd.bars.show") }, { value: "off", label: t("cd.bars.hide") }]} value={digits ? "on" : "off"} onChange={(v) => setDigits(v === "on")} />
              </OptionRows>
            ) : (
              <OptionStrip gap={10}>
                {LOOKS.map((l) => (
                  <OptionTile key={l} label={t(`cd.look.${l}`)} on={l === look} onPress={() => setLook(l)} width={72} height={68}>
                    <LookTile look={l} size={56} />
                  </OptionTile>
                ))}
                <ActionTile icon="palette" label={t("cd.look.gradient")} on={gradient} onPress={() => setGradient(!gradient)} width={76} />
              </OptionStrip>
            )
          ) : tab === "color" ? (
            <OptionRows>
              {poster ? (
                // The sign's own colour stands where a plain code has black.
                <ColorRow label={t("cd.color.accent")} colors={[own, ...INKS.slice(1)]} value={ink === INKS[0] ? own : ink} onChange={(v) => setInk(v === own ? INKS[0] : v)} more />
              ) : (
                <>
                  <ColorRow label={t("cd.color.code")} colors={INKS} value={ink} onChange={setInk} more />
                  <ColorRow label={t("cd.color.paper")} colors={PAPERS} value={paper} onChange={setPaper} more />
                </>
              )}
            </OptionRows>
          ) : (
            <OptionStrip>
              {logo ? (
                <>
                  <Image source={{ uri: logo.uri }} contentFit="contain" style={{ width: 84, height: 84, borderRadius: radius.md, backgroundColor: c.bgSecondary }} />
                  <AddTile icon="photos" label={t("cd.logo.other")} onPress={() => setAdding(true)} />
                  <AddTile icon="close" label={t("cd.logo.none")} onPress={() => setLogo(null)} />
                </>
              ) : (
                <AddTile icon="photos" label={t("cd.logo.add")} width={156} onPress={() => setAdding(true)} />
              )}
            </OptionStrip>
          )
        }
        side={[
          { icon: "photos", label: t("pi.out.album"), busy: job.running === "album", disabled: job.running !== null, onPress: () => finish("album", (m) => toAlbum(app, [m.uri], title)) },
          { icon: "print", label: t("cd.out.print"), busy: job.running === "print", disabled: job.running !== null, onPress: () => finish("print", (m, signal) => printPictures(app, title, [{ ...m, dpi: poster ? 300 : 254 }], signal)) },
          { icon: "importFile", label: t("pi.gr.keep"), busy: job.running === "keep", disabled: job.running !== null, onPress: () => finish("keep", (m) => keepAndStay(app, { title, pages: [{ ...m, dpi: poster ? 300 : 254 }], source: "photos", text: words })) },
        ]}
        main={{ title: t("common.share"), icon: "share", busy: job.running === "share", disabled: job.running !== null, onPress: () => finish("share", (m) => sharePictures(app, title, [m])) }}
      />
      <Sheet visible={writing} onClose={() => setWriting(false)} title={t("cd.poster.words")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={() => setWriting(false)} />}>
        <View style={{ gap: 16 }}>
          {(["title", "text", "footer"] as const).map((k) => (
            <TextField key={k} label={t(`cd.poster.${k}`)} value={texts[k] ?? ""} onChangeText={(v) => setTexts((x) => ({ ...x, [k]: v }))} placeholder={t("cd.poster.ready")} />
          ))}
        </View>
      </Sheet>
      <AddPictures single visible={adding} onClose={() => setAdding(false)} onAdd={([p]) => p && setLogo(p)} />
    </>
  );
}

const filled = (x: Texts): Texts => Object.fromEntries(Object.entries(x).filter(([, v]) => v?.trim())) as Texts;

function LookTile({ look, size }: { look: LookId; size: number }) {
  const uri = useTile(`qr.${look}`, () => engine.call("compose.qr", { data: "FREE", style: { ...styleOf({ look, color: INKS[0], gradient: false, background: "#FFFFFF", logo: false }, "FREE"), size: 240, margin: 1 } }));
  return <Surface style={{ width: size, height: size, borderRadius: 6, overflow: "hidden", backgroundColor: "#FFFFFF" }}>{uri ? <Image source={{ uri }} contentFit="fill" style={{ flex: 1 }} /> : null}</Surface>;
}

function PosterTile({ design }: { design: QrPosterId }) {
  const { locale } = useApp();
  const lang = pageLang(locale);
  const uri = useTile(`${design}.${lang}`, () => engine.call("compose.sample", { id: design, lang, width: 260 }));
  return <Surface style={{ width: 46, height: 58, borderRadius: 4, overflow: "hidden", backgroundColor: "#FFFFFF" }}>{uri ? <Image source={{ uri }} contentFit="cover" style={{ flex: 1 }} /> : null}</Surface>;
}
