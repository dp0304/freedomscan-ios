/**
 * Greeting cards (賀卡): designs by occasion with the next holiday first; then ready words, names, a
 * photo and the shape. The card itself is what people look at while they change it.
 */
import type { CardAspect, CardContent } from "@freedomscan/studio/compose";
import { sampleContent, templateInfo } from "@freedomscan/studio/compose/registry";
import { Image } from "expo-image";
import { Stack } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView } from "react-native";
import { upcoming, type Upcoming } from "../../src/lib/pictures/holidays.ts";
import { pageLang } from "../../src/lib/pictures/lang.ts";
import { phrases } from "../../src/lib/pictures/phrases.ts";
import { isoDate } from "../../src/lib/time.ts";
import { deviceCountry } from "../../src/native/country.ts";
import { engine } from "../../src/native/engine/index.ts";
import { keepAndStay, sharePictures, toAlbum } from "../../src/native/picture-out.ts";
import { useTile } from "../../src/native/tiles.ts";
import { useApp } from "../../src/state/app.tsx";
import { usePref } from "../../src/state/prefs.ts";
import { SectionTitle } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Button, Sheet, Txt } from "../../src/ui/kit.tsx";
import { AddPictures } from "../../src/ui/pictures/add-pictures.tsx";
import { CropModal, type CropInput } from "../../src/ui/pictures/crop-modal.tsx";
import { SlotForm, type SlotValues } from "../../src/ui/pictures/slot-form.tsx";
import { AddTile, FieldTile, OptionStrip, OptionTile, Studio } from "../../src/ui/pictures/studio.tsx";
import { useJob, useRender } from "../../src/ui/pictures/use-render.ts";
import { Press } from "../../src/ui/press.tsx";
import { View } from "../../src/ui/ground.tsx";
import { pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";

const LIFE = ["card-wedding", "card-full-month", "card-housewarming", "card-opening", "card-graduation", "card-invitation", "card-award"] as const;
const ANY = ["card-birthday", "card-thank-you", "card-good-morning"] as const;
/** These mean little without names, so the form comes first. */
const NAMES_FIRST = new Set<string>(["card-wedding", "card-full-month", "card-opening", "card-graduation", "card-invitation", "card-award", "card-housewarming"]);
/** The day is part of the news: people have to say which. */
const OWN_DATE = new Set<string>(["card-wedding", "card-full-month", "card-opening", "card-invitation", "card-housewarming"]);
const SHAPES: readonly CardAspect[] = ["3:4", "1:1", "9:16"];
const RATIO: Record<CardAspect, number> = { "3:4": 3 / 4, "1:1": 1, "9:16": 9 / 16 };
const isShape = (v: unknown): v is CardAspect => SHAPES.includes(v as CardAspect);

interface Draft {
  values: SlotValues;
  photo: { original: CropInput; used: CropInput } | null;
}

export default function Greeting() {
  const { t, locale } = useApp();
  const lang = pageLang(locale);
  const [open, setOpen] = useState<string | null>(null);
  // Going back to the designs keeps what was written.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [from] = usePref<string>("card.from", "");
  const today = isoDate(new Date());
  // The phone's region says which Father's Day it is; without one, the language does.
  const country = deviceCountry() ?? (lang === "zh-Hant" ? "TW" : lang === "zh-Hans" ? "CN" : "US");
  const next = useMemo(() => upcoming(today, country), [today, country]);
  useBack(open ? () => setOpen(null) : null);

  const start = (id: string): Draft => {
    const sample = sampleContent<CardContent>(id, lang);
    const day = next.find((n) => n.card === id)?.date;
    const has = (key: string) => templateInfo(id).slots.some((s) => s.key === key);
    return {
      photo: null,
      values: {
        title: sample.title ?? "",
        message: phrases(id, lang)[0] ?? "",
        ...(has("from") && from ? { from } : {}),
        ...(has("date") && !OWN_DATE.has(id) ? { date: day ?? today } : {}),
        ...(has("year") ? { year: (day ?? today).slice(0, 4) } : {}),
      },
    };
  };
  if (open) return <CardEditor key={open} id={open} draft={drafts[open] ?? start(open)} onDraft={(d) => setDrafts((all) => ({ ...all, [open]: d }))} onBack={() => setOpen(null)} />;
  return (
    <ToolScreen title={t("tool2.greeting")}>
      <Gallery next={next} onOpen={setOpen} />
    </ToolScreen>
  );
}

// Designs --------------------------------------------------------------------------------------------

function Gallery({ next, onOpen }: { next: readonly Upcoming[]; onOpen: (id: string) => void }) {
  const { t, locale } = useApp();
  const { width, side, fontScale } = useColumn();
  const cols = fontScale > 1.35 ? 2 : 3;
  const small = Math.floor((width - pageInset * 2 - 12 * (cols - 1)) / cols);
  const big = Math.min(230, Math.round(width * 0.54));
  const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale, { month: "short", day: "numeric" });
  const when = (u: Upcoming) => (u.days < 0 ? day(u.date) : `${u.days === 0 ? t("pi.gr.today") : t("pi.gr.days", { count: u.days })} · ${day(u.date)}`);
  return (
    <>
      <View style={{ gap: 12 }}>
        <SectionTitle title={t("pi.gr.next")} />
        <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} decelerationRate="fast" snapToInterval={big + 14} style={{ marginHorizontal: -(pageInset + side), flexGrow: 0 }} contentContainerStyle={{ gap: 14, paddingHorizontal: pageInset + side, paddingBottom: 8 }}>
          {next.map((u) => (
            <Design key={u.card} id={u.card} date={u.date} width={big} note={when(u)} onPress={() => onOpen(u.card)} />
          ))}
        </ScrollView>
      </View>
      {[
        { title: t("pi.gr.any"), ids: ANY },
        { title: t("pi.gr.life"), ids: LIFE },
      ].map((g) => (
        <View key={g.title} style={{ gap: 12 }}>
          <SectionTitle title={g.title} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 18 }}>
            {g.ids.map((id) => (
              <Design key={id} id={id} width={small} onPress={() => onOpen(id)} />
            ))}
          </View>
        </View>
      ))}
    </>
  );
}

/** A finished card with example words; holiday cards carry the coming date. */
function Design({ id, date, width, note, onPress }: { id: string; date?: string; width: number; note?: string; onPress: () => void }) {
  const { locale } = useApp();
  const { c, shadow } = useTheme();
  const lang = pageLang(locale);
  const name = templateInfo(id).name[lang];
  const uri = useTile(`${id}.${lang}.${date ?? "any"}`, () => {
    const s = sampleContent<CardContent>(id, lang);
    return engine.call("compose.card", { template: id as never, content: { ...s, ...(date ? { date, year: date.slice(0, 4) } : {}) }, options: { aspect: "3:4", width: 620, lang }, quality: 0.86 });
  });
  return (
    <Press accessibilityRole="button" accessibilityLabel={note ? `${name}, ${note}` : name} onPress={onPress} ripple={false} scaleOnAndroid style={{ width, gap: 8 }}>
      <View style={{ width, height: Math.round((width * 4) / 3), borderRadius: note ? 18 : 14, overflow: "hidden", backgroundColor: c.bgSecondary, boxShadow: shadow.sm }}>{uri ? <Image source={{ uri }} contentFit="cover" transition={160} style={{ flex: 1 }} /> : null}</View>
      <View style={{ paddingHorizontal: 2, gap: 1 }}>
        <Txt v={note ? "headline" : "subhead"} lines={1}>
          {name}
        </Txt>
        {note ? (
          <Txt v="footnote" lines={1} color={c.textSecondary}>
            {note}
          </Txt>
        ) : null}
      </View>
    </Press>
  );
}

// One card ---------------------------------------------------------------------------------------------

type Tab = "words" | "fields" | "photo" | "shape";
/** Wide enough for a print of 10 × 15 cm. */
const FULL = 1500;

function CardEditor({ id, draft, onDraft, onBack }: { id: string; draft: Draft; onDraft: (d: Draft) => void; onBack: () => void }) {
  const app = useApp();
  const { t, locale, i18n } = app;
  const { c, shadow } = useTheme();
  const lang = pageLang(locale);
  const info = templateInfo(id);
  const job = useJob();
  const [tab, setTab] = useState<Tab>(NAMES_FIRST.has(id) ? "fields" : "words");
  const [aspect, setAspect] = usePref<CardAspect>("card.shape", "3:4", isShape);
  const [, setFrom] = usePref<string>("card.from", "");
  const [form, setForm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [cropping, setCropping] = useState<CropInput | null>(null);
  const { values, photo } = draft;
  const ready = useMemo(() => phrases(id, lang), [id, lang]);
  const fields = info.slots.filter((s) => s.kind !== "photo");
  const hasPhoto = info.slots.some((s) => s.kind === "photo");
  const call = (width: number) => ({ template: id as never, content: clean(values), ...(photo ? { photo: photo.used.uri } : {}), options: { aspect, lang, width }, quality: 0.92 });
  const card = useRender((signal) => engine.call("compose.card", call(860), { signal }), [values, photo?.used.uri, aspect, lang], 80);
  const who = [values.name, values.to].find((v): v is string => typeof v === "string" && v.trim() !== "")?.trim();
  const title = who ? `${info.name[lang]} ${who}` : info.name[lang];
  const said = (key: string, kind: string): string => {
    const v = values[key];
    return typeof v !== "string" ? "" : kind === "date" && v ? i18n.date(v, "medium") : v;
  };
  const set = (v: SlotValues) => onDraft({ ...draft, values: v });
  const take = (p: CropInput) => onDraft({ ...draft, photo: { original: p, used: p } });
  const finish = (name: string, fn: (made: { uri: string; width: number; height: number }) => Promise<unknown>) =>
    void job.run(name, async (signal) => {
      try {
        const made = await engine.call("compose.card", { ...call(FULL), quality: 0.94 }, { signal });
        if (signal.aborted) return;
        await fn(made);
        setFrom(typeof values.from === "string" ? values.from.trim() : "");
      } catch (e) {
        if (!signal.aborted) toastError(t, e, title);
      }
    });

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <Studio<Tab>
        title={info.name[lang]}
        busy={card.busy}
        onBack={onBack}
        stage={(box) => {
          const ratio = card.value ? card.value.width / card.value.height : RATIO[aspect];
          const h = Math.min(box.height - 28, (box.width - 48) / ratio);
          return (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <View accessible accessibilityRole="image" accessibilityLabel={[values.title, values.message].filter((v) => typeof v === "string").join(". ")} style={{ width: h * ratio, height: h, borderRadius: 6, overflow: "hidden", backgroundColor: c.bgSecondary, boxShadow: shadow.lg }}>
                {card.value ? <Image source={{ uri: card.value.uri }} cachePolicy="memory" contentFit="fill" transition={140} style={{ flex: 1 }} /> : null}
              </View>
            </View>
          );
        }}
        wait={card}
        tabs={[
          { id: "words", icon: "heart", label: t("pi.gr.words") },
          { id: "fields", icon: "edit", label: t("pi.gr.fields") },
          ...(hasPhoto ? [{ id: "photo" as const, icon: "photo" as const, label: t("pi.gr.photo"), dot: photo !== null }] : []),
          { id: "shape", icon: "shapeRect", label: t("pi.gr.shape") },
        ]}
        tab={tab}
        onTab={setTab}
        options={
          tab === "words" ? (
            <OptionStrip>
              {ready.map((p) => {
                const on = values.message === p;
                return (
                  <Press ground={on ? "surface" : undefined} key={p} accessibilityRole="radio" accessibilityLabel={p} accessibilityState={{ checked: on }} onPress={() => set({ ...values, message: p })} ripple={false} scaleOnAndroid style={{ width: 216, height: 84, borderRadius: radius.md, borderWidth: 2, borderColor: on ? c.primary : "transparent", backgroundColor: on ? c.primarySubtle : c.bgSecondary, paddingHorizontal: 12, justifyContent: "center" }}>
                    <Txt v="footnote" lines={3} color={on ? c.primaryText : c.text}>
                      {p.replace(/\n/g, " ")}
                    </Txt>
                  </Press>
                );
              })}
              <AddTile icon="edit" label={t("pi.gr.own")} width={92} onPress={() => setForm(true)} />
            </OptionStrip>
          ) : tab === "fields" ? (
            <OptionStrip>
              {fields.map((s) => (
                <FieldTile key={s.key} label={s.label[lang]} value={said(s.key, s.kind)} empty={t("pi.form.empty")} onPress={() => setForm(true)} width={s.kind === "lines" ? 200 : 132} />
              ))}
            </OptionStrip>
          ) : tab === "photo" ? (
            <OptionStrip>
              {photo ? (
                <>
                  <Image source={{ uri: photo.used.uri }} contentFit="cover" style={{ width: 76, height: 84, borderRadius: radius.md }} />
                  <AddTile icon="crop" label={t("pi.gr.photo.crop")} onPress={() => setCropping(photo.original)} />
                  <AddTile icon="photos" label={t("pi.gr.photo.other")} onPress={() => setAdding(true)} />
                  <AddTile icon="palette" label={t("pi.gr.photo.none")} onPress={() => onDraft({ ...draft, photo: null })} />
                </>
              ) : (
                <AddTile icon="photos" label={t("pi.add.one")} width={148} onPress={() => setAdding(true)} />
              )}
            </OptionStrip>
          ) : (
            <OptionStrip gap={14}>
              {SHAPES.map((s) => (
                <OptionTile key={s} label={t(`pi.gr.shape.${s}`)} on={s === aspect} onPress={() => setAspect(s)} width={84} height={64}>
                  <View style={{ width: 44 * Math.min(1, RATIO[s]), height: 44 / Math.max(1, RATIO[s]), borderRadius: 4, borderWidth: 2, borderColor: s === aspect ? c.primary : c.textSecondary }} />
                </OptionTile>
              ))}
            </OptionStrip>
          )
        }
        side={[
          { icon: "photos", label: t("pi.out.album"), busy: job.running === "album", disabled: job.running !== null, onPress: () => finish("album", (m) => toAlbum(app, [m.uri], title)) },
          { icon: "importFile", label: t("pi.gr.keep"), busy: job.running === "keep", disabled: job.running !== null, onPress: () => finish("keep", (m) => keepAndStay(app, { title, pages: [{ ...m, dpi: 254 }], source: "photos", text: [values.title, values.to, values.message, values.from].filter((v) => typeof v === "string" && v).join("\n") })) },
        ]}
        main={{ title: t("pi.gr.share"), icon: "share", busy: job.running === "share", disabled: job.running !== null, onPress: () => finish("share", (m) => sharePictures(app, title, [m])) }}
      />
      <Sheet visible={form} onClose={() => setForm(false)} title={info.name[lang]} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={() => setForm(false)} />}>
        <SlotForm slots={info.slots} values={values} onChange={set} lang={lang} sample={sampleContent<CardContent>(id, lang) as SlotValues} />
      </Sheet>
      <AddPictures single visible={adding} onClose={() => setAdding(false)} onAdd={([p]) => p && take(p)} />
      <CropModal
        photo={cropping}
        hint={t("pi.gr.photo.hint")}
        onClose={() => setCropping(null)}
        onDone={(quad) => {
          setCropping(null);
          if (!photo) return;
          void engine
            .call("photo.cut", { uri: photo.original.uri, quad, quality: 0.95 })
            .then((used) => onDraft({ ...draft, photo: { original: photo.original, used } }))
            .catch((e: unknown) => toastError(t, e));
        }}
      />
    </>
  );
}

/** Only fields with something in them. */
const clean = (v: SlotValues): CardContent => Object.fromEntries(Object.entries(v).filter(([, x]) => (typeof x === "string" ? x.trim() !== "" : x !== undefined && x !== null))) as CardContent;

