/**
 * A résumé or a letter in the making: the finished page large, its content, design and colour below.
 * A tap on a line of the page opens the field it came from.
 */
import { templateInfo, templatesIn } from "@freedomscan/studio/compose/registry";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { byColumn, groupOf, groupsOf, inkOf, isFilled, kindOf, missing, orderOnPage, spotAt, summary, titleOf, type PageWord, type Spot, type Values } from "../../lib/papers/form.ts";
import { pageLang, type PageLang } from "../../lib/pictures/lang.ts";
import { moveToTrash } from "../../lib/library/documents.ts";
import { homePaper } from "../../native/country.ts";
import { draftFile, draftPicture, flushDrafts, putDraft, type PaperDraft } from "../../native/drafts.ts";
import { engine } from "../../native/engine/index.ts";
import { inkUri, useInk } from "../../native/ink-store.ts";
import { drawPaper, keepPaper, paperPdf, paperPhoto, paperWord, PRINT_DPI, type PaperPage } from "../../native/paper-out.ts";
import { printPdf } from "../../native/platform.ts";
import { MIME } from "../../native/deliver.ts";
import { useTile } from "../../native/tiles.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { ask } from "../ask.tsx";
import { useDelivery } from "../deliver.tsx";
import { SignaturePad, StampMaker } from "../editor/ink-panel.tsx";
import { toastError } from "../errors.ts";
import { Surface, View } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { IconButton } from "../kit.tsx";
import { AddPictures, type AddedPicture } from "../pictures/add-pictures.tsx";
import { CropModal, type CropInput } from "../pictures/crop-modal.tsx";
import { SheetPager, type SheetPicture } from "../pictures/sheet-pager.tsx";
import { AddTile, FieldTile, OptionRows, OptionStrip, OptionTile, StagePill, Studio, WordChoice, type StudioTab } from "../pictures/studio.tsx";
import { useJob, useRender } from "../pictures/use-render.ts";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { useBack } from "../use-back.ts";
import { PaperForm } from "./form.tsx";
import { OrderSheet } from "./order-sheet.tsx";
import { SignTab } from "./sign-tab.tsx";

type Tab = "content" | "design" | "color" | "photo" | "ink" | "format";
/** Colours that carry white type and look right on paper. */
const ACCENTS = ["#1F3A5F", "#1D4ED8", "#0F766E", "#15803D", "#7C2D12", "#9F1239", "#6D28D9", "#374151"] as const;
const VIEW_DPI = 150;

interface View_ {
  pages: SheetPicture[];
  words: PageWord[][];
  /** Drawn from the draft, not the example. */
  own: readonly PaperPage[] | null;
}

/** `fresh`: nobody has written anything yet, so the page shows its example. */
export function PaperEditor({ initial, fresh, onBack }: { initial: PaperDraft; fresh: boolean; onBack: () => void }) {
  const app = useApp();
  const { t, i18n, locale } = app;
  const { c } = useTheme();
  const ui = pageLang(locale);
  const [draft, setDraft] = useState(initial);
  const [started, setStarted] = useState(!fresh);
  const kind = kindOf(draft.template);
  const info = templateInfo(draft.template);
  const groups = groupsOf(draft.template);
  const [tab, setTab] = useState<Tab>("content");
  const [page, setPage] = useState(0);
  const [form, setForm] = useState<{ at: number; focus: Spot | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const [cropping, setCropping] = useState<CropInput | null>(null);
  const [making, setMaking] = useState<"sign" | "seal" | null>(null);
  const [sorting, setSorting] = useState(false);
  /** Where the row of fields stood before a form covered it. */
  const strip = useRef(0);
  const [tapped, setTapped] = usePref<boolean>("paper.tapped", false);
  const job = useJob();
  const delivery = useDelivery(null);
  const signs = useInk("signature");
  const seals = useInk("stamp");
  const paper = homePaper();
  const inkKind = inkOf(draft.template);
  const ink = {
    ...(inkKind === "sign" ? { sign: uriOf(signs.find((i) => i.id === draft.sign)) } : {}),
    ...(inkKind === "seal" ? { seal: uriOf(seals.find((i) => i.id === draft.seal)) } : {}),
  };
  const name = titleOf(draft.template, draft.values, draft.lang);
  const lacks = missing(draft.template, draft.values);
  /** A résumé without a name is no page yet; a letter may keep lines to be filled in by hand. */
  const ready = started && !(kind === "resume" && lacks.length > 0);

  const save = (next: PaperDraft) => {
    const d = { ...next, updatedAt: new Date().toISOString() };
    setDraft(d);
    putDraft(d);
  };
  /** Words, photo, signature: now it is somebody's page. */
  const fill = (patch: Partial<PaperDraft>) => {
    setStarted(true);
    save({ ...draft, ...patch });
  };
  /** Looks alone don't make a draft. */
  const style = (patch: Partial<PaperDraft>) => (started ? save({ ...draft, ...patch }) : setDraft({ ...draft, ...patch }));

  const view = useRender<View_>(
    form || making
      ? null
      : async (signal) => {
          if (!started) {
            const p = await engine.call("compose.sample", { id: draft.template, lang: draft.lang, width: 1240, ...(draft.accent ? { accent: draft.accent } : {}) }, { signal });
            return { pages: [p], words: [], own: null };
          }
          const pages = await drawPaper(draft, ink, { dpi: VIEW_DPI, quality: 0.88, paper, signal });
          return { pages, words: pages.map((p) => p.ocr.words), own: pages };
        },
    [draft.template, draft.lang, draft.accent, draft.paper, draft.era, draft.values, draft.photo?.used.file, ink.sign, ink.seal, started],
    60,
  );
  useEffect(() => {
    // Without any page yet, the stage says it.
    if (view.error && view.value) toastError(t, view.error);
  }, [view.error]);

  // The list of drafts shows the page as it was left.
  const last = useRef({ draft, own: view.value?.own ?? null, started });
  last.current = { draft, own: view.value?.own ?? null, started };
  useEffect(
    () => () => {
      const { draft: d, own, started: real } = last.current;
      const first = own?.[0];
      if (!real || !first) return flushDrafts();
      void draftPicture({ uri: first.thumbUri, width: 1, height: 1 })
        .then((p) => putDraft({ ...d, thumb: p.file }))
        .catch(() => undefined)
        .finally(flushDrafts);
    },
    [],
  );

  const write = (at: number, focus: Spot | null = null) => setForm({ at, focus });
  const back = making ? () => setMaking(null) : form ? () => setForm(null) : onBack;
  useBack(back);

  const tap = (i: number, x: number, y: number) => {
    if (!tapped) setTapped(true);
    const p = view.value?.pages[i];
    const words = view.value?.words[i];
    if (!p || !words) return write(0);
    const slots = groups.flatMap((g) => g.slots);
    const spot = spotAt(slots, draft.values, words, { x, y, aspect: p.width / p.height }, draft.lang);
    if (spot) write(groupOf(groups, spot.slot), spot);
    else if (kind === "document") write(0);
  };

  const takePhoto = async (p: AddedPicture) => {
    try {
      const whole = await draftPicture(p);
      fill({ photo: { whole, used: await paperPhoto(draftFile(whole.file)).catch(() => whole) } });
      // Head and shoulders are upright; a wide picture has to be cut first.
      if (p.width > p.height * 1.05) setTimeout(() => setCropping({ uri: draftFile(whole.file), width: whole.width, height: whole.height }), 360);
    } catch (e) {
      toastError(t, e);
    }
  };

  const run = (what: string, fn: (signal: AbortSignal) => Promise<unknown>) =>
    void job.run(what, async (signal) => {
      try {
        await fn(signal);
      } catch (e) {
        if (!signal.aborted) toastError(t, e, name);
      }
    });
  const print = (signal: AbortSignal) => drawPaper(draft, ink, { dpi: PRINT_DPI, quality: 0.9, paper, signal });
  const again = async (): Promise<"replace" | "both" | null> => {
    const old = draft.docId ? await app.library?.repo.getDocument(draft.docId) : null;
    if (!old || old.trashedAt) return "both";
    return new Promise((done) =>
      ask(t("aix.cv.replace"), t("aix.cv.replace.d"), [
        { text: t("common.cancel"), style: "cancel", onPress: () => done(null) },
        { text: t("aix.cv.replace.yes"), onPress: () => done("replace") },
        { text: t("aix.cv.replace.both"), onPress: () => done("both") },
      ]),
    );
  };
  const keep = async () => {
    const how = await again();
    if (!how) return;
    run("keep", async (signal) => {
      const pages = await print(signal);
      if (signal.aborted) return;
      const old = draft.docId;
      const { id, destination } = await keepPaper(app, draft, name, pages);
      if (how === "replace" && old && app.deps) {
        await moveToTrash(old, app.deps);
        app.refresh();
      }
      save({ ...draft, docId: id });
      toast(t("status.savedTo", { path: destination }), { tone: "success", action: { label: t("common.open"), onPress: () => router.push({ pathname: "/document/[id]", params: { id } }) } });
    });
  };
  const share = () => run("share", async (signal) => delivery.share([{ uri: await paperPdf(app, name, await print(signal), signal), name: `${name}.pdf`, mime: MIME.pdf }]));
  const word = () => run("word", async (signal) => delivery.save([await paperWord(draft, ink, name, paper, signal)]));
  const paperOut = () => run("print", async (signal) => printPdf(await paperPdf(app, name, await print(signal), signal)));

  // Sections with something in them, as they stand on the page, column by column.
  const own = view.value?.own ? view.value.words : null;
  const columns = useMemo(() => {
    if (kind !== "resume" || !own) return [];
    const slots = groups.flatMap((g) => g.slots);
    return byColumn(draft.template, orderOnPage(slots, draft.values, own, draft.lang)).map((ids) => ids.map((id) => ({ id, label: slots.find((s) => s.key === id)?.label[ui] ?? id })));
  }, [own, kind, ui]);

  if (form)
    return <PaperForm template={draft.template} values={draft.values} onChange={(values) => fill({ values })} lang={draft.lang} at={form.at} focus={form.focus} onAt={(at) => setForm({ at, focus: null })} onClose={() => setForm(null)} />;

  const pages = view.value?.pages ?? [];
  const at = Math.min(page, Math.max(0, pages.length - 1));
  const tabs: StudioTab<Tab>[] = [
    { id: "content", icon: "edit", label: t("aix.cv.t.content") },
    ...(kind === "resume"
      ? ([
          { id: "design", icon: "layout", label: t("aix.cv.t.design") },
          { id: "color", icon: "palette", label: t("aix.cv.t.color") },
          { id: "photo", icon: "photo", label: t("aix.cv.t.photo"), dot: draft.photo !== undefined },
        ] as const)
      : inkKind
        ? ([{ id: "ink", icon: inkKind === "sign" ? "sign" : "stamp", label: t(inkKind === "sign" ? "aix.cv.t.sign" : "aix.cv.t.seal"), dot: Boolean(ink.sign ?? ink.seal) }] as const)
        : []),
    { id: "format", icon: "language", label: t("aix.cv.t.format") },
  ];
  return (
    <>
      <Studio<Tab>
        title={kind === "resume" ? (isFilled(draft.values.name) ? String(draft.values.name).trim() : t("tool2.resume")) : info.name[ui]}
        subtitle={[kind === "resume" ? info.name[ui] : "", view.value?.own ? t("common.pages", { count: pages.length }) : ""].filter(Boolean).join(" · ") || undefined}
        busy={view.busy && view.value !== null}
        onBack={onBack}
        actions={<IconButton icon="print" size={44} label={t("tool2.print")} disabled={!ready || job.running !== null} onPress={paperOut} />}
        stage={(box) => <SheetPager pages={pages} at={at} onAt={setPage} width={box.width} height={box.height} onTapAt={tap} />}
        wait={view}
        float={
          pages.length === 0 ? null : !started ? (
            <StagePill icon="edit" text={t("aix.cv.sample")} onPress={() => write(0)} />
          ) : pages.length > 1 ? (
            <StagePill text={`${i18n.number(at + 1)} / ${i18n.number(pages.length)}`} label={t("aix.page", { page: i18n.number(at + 1) })} />
          ) : !tapped && view.value?.own ? (
            <StagePill icon="edit" text={t("aix.cv.hint")} />
          ) : null
        }
        tabs={tabs}
        tab={tab}
        onTab={setTab}
        options={
          tab === "content" ? (
            <OptionStrip place={strip}>
              {kind === "resume"
                ? groups.map((g, i) => (
                    <FieldTile key={g.id} label={g.id === "person" ? t("aix.cv.person") : (g.slots[0]?.label[ui] ?? "")} value={g.id === "person" ? personLine(draft.values) : said(g.slots[0], draft.values, ui, i18n.date)} empty={t("aix.cv.add")} onPress={() => write(i)} width={138} />
                  ))
                : (groups[0]?.slots ?? []).map((s) => <FieldTile key={s.key} label={s.label[ui]} value={started ? said(s, draft.values, ui, i18n.date) : ""} empty={t("pi.form.empty")} onPress={() => write(0, { slot: s.key, index: null, field: null })} width={s.kind === "lines" ? 186 : 132} />)}
              {columns.some((x) => x.length > 1) ? <AddTile icon="sort" label={t("aix.cv.order.short")} width={76} height={76} onPress={() => setSorting(true)} /> : null}
            </OptionStrip>
          ) : tab === "design" ? (
            <OptionStrip gap={10}>
              {templatesIn("resume").map((x) => (
                <DesignTile key={x.id} id={x.id} lang={draft.lang} label={x.name[ui]} on={x.id === draft.template} onPress={() => (setPage(0), style({ template: x.id }))} />
              ))}
            </OptionStrip>
          ) : tab === "color" ? (
            <OptionStrip gap={4}>
              <OptionTile label={t("aix.cv.color.own")} on={!draft.accent} onPress={() => style({ accent: undefined })} width={64} height={56}>
                <Icon name="palette" size={24} color={draft.accent ? c.textSecondary : c.primary} />
              </OptionTile>
              {ACCENTS.map((x, i) => (
                <Press key={x} accessibilityRole="radio" accessibilityLabel={`${t("aix.cv.t.color")} ${i + 1}`} accessibilityState={{ checked: draft.accent === x }} onPress={() => style({ accent: x })} ripple={false} scaleOnAndroid style={{ width: 52, height: 64, alignItems: "center", justifyContent: "center" }}>
                  <View style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 2.5, borderColor: draft.accent === x ? c.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
                    <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: x, borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong, alignItems: "center", justifyContent: "center" }}>{draft.accent === x ? <Icon name="check" size={18} color="#FFFFFF" /> : null}</View>
                  </View>
                </Press>
              ))}
            </OptionStrip>
          ) : tab === "photo" ? (
            <OptionStrip>
              {draft.photo ? (
                <>
                  <Image source={{ uri: draftFile(draft.photo.used.file) }} contentFit="cover" contentPosition="top" style={{ width: 66, height: 84, borderRadius: radius.md }} />
                  <AddTile icon="crop" label={t("pi.gr.photo.crop")} onPress={() => draft.photo && setCropping({ ...draft.photo.whole, uri: draftFile(draft.photo.whole.file) })} />
                  <AddTile icon="photos" label={t("pi.gr.photo.other")} onPress={() => setAdding(true)} />
                  <AddTile icon="close" label={t("aix.cv.photo.none")} onPress={() => fill({ photo: undefined })} />
                </>
              ) : (
                <AddTile icon="photos" label={t("aix.cv.photo.add")} width={156} onPress={() => setAdding(true)} />
              )}
            </OptionStrip>
          ) : tab === "ink" && inkKind ? (
            <SignTab kind={inkKind} value={inkKind === "sign" ? draft.sign : draft.seal} onChange={(id) => fill(inkKind === "sign" ? { sign: id } : { seal: id })} onNew={() => setMaking(inkKind)} />
          ) : (
            <OptionRows>
              <WordChoice<PageLang>
                label={t("aix.cv.lang")}
                value={draft.lang}
                onChange={(lang) => style({ lang, ...(lang === "zh-Hant" ? {} : { era: undefined }) })}
                options={[
                  { value: "zh-Hant", label: "繁體中文" },
                  { value: "zh-Hans", label: "简体中文" },
                  { value: "en", label: "English" },
                ]}
              />
              {kind === "document" && draft.lang === "zh-Hant" ? (
                <WordChoice<string>
                  label={t("aix.cv.era")}
                  value={draft.era ?? "ad"}
                  onChange={(v) => style({ era: v === "roc" ? "roc" : undefined })}
                  options={[
                    { value: "ad", label: t("aix.cv.era.ad") },
                    { value: "roc", label: t("aix.cv.era.roc") },
                  ]}
                />
              ) : (
                <WordChoice<"a4" | "letter">
                  label={t("aix.cv.paper")}
                  value={draft.paper ?? paper}
                  onChange={(v) => style({ paper: v })}
                  options={[
                    { value: "a4", label: "A4" },
                    { value: "letter", label: "Letter" },
                  ]}
                />
              )}
            </OptionRows>
          )
        }
        side={
          ready
            ? [
                { icon: "share", label: t("common.share"), onPress: share, busy: job.running === "share", disabled: job.running !== null },
                { icon: "word", label: "Word", onPress: word, busy: job.running === "word", disabled: job.running !== null },
              ]
            : []
        }
        main={ready ? { title: t("aix.be.keep"), icon: "folderAdd", onPress: () => void keep(), busy: job.running === "keep", disabled: job.running !== null || pages.length === 0 } : { title: t("aix.cv.fill"), icon: "edit", onPress: () => write(0) }}
      />
      {delivery.sheet}
      <OrderSheet visible={sorting} columns={columns} onClose={() => setSorting(false)} onDone={(order) => fill({ values: { ...draft.values, order } })} />
      <AddPictures single visible={adding} onClose={() => setAdding(false)} onAdd={([p]) => p && void takePhoto(p)} />
      <CropModal
        photo={cropping}
        hint={t("aix.cv.photo.hint")}
        onClose={() => setCropping(null)}
        onDone={(quad) => {
          const { photo } = draft;
          setCropping(null);
          if (!photo) return;
          void paperPhoto(draftFile(photo.whole.file), quad)
            .then((used) => fill({ photo: { whole: photo.whole, used } }))
            .catch((e: unknown) => toastError(t, e));
        }}
      />
      {making === "sign" ? (
        <SignaturePad
          onClose={() => setMaking(null)}
          onDone={(i) => {
            setMaking(null);
            fill({ sign: i.id });
          }}
        />
      ) : null}
      <StampMaker
        visible={making === "seal"}
        date={i18n.date(new Date(), "short")}
        onClose={() => setMaking(null)}
        onDone={(i) => {
          setMaking(null);
          fill({ seal: i.id });
        }}
      />
    </>
  );
}

const uriOf = (i: Parameters<typeof inkUri>[0] | undefined): string | undefined => (i ? inkUri(i) : undefined);
const personLine = (v: Values): string => [v.name, v.headline].filter((x): x is string => typeof x === "string" && x.trim() !== "").join(" · ");
const said = (slot: ReturnType<typeof groupsOf>[number]["slots"][number] | undefined, values: Values, lang: PageLang, date: (iso: string, style?: "medium") => string): string => (slot ? summary(slot, values[slot.key], lang, (iso) => date(iso, "medium")) : "");

/** A design as a small page. */
function DesignTile({ id, lang, label, on, onPress }: { id: string; lang: PageLang; label: string; on: boolean; onPress: () => void }) {
  const uri = useTile(`paper.${id}.${lang}`, () => engine.call("compose.sample", { id, lang, width: 540 }));
  return (
    <OptionTile label={label} on={on} onPress={onPress} width={60} height={70}>
      <Surface style={{ width: 43, height: 61, borderRadius: 3, overflow: "hidden", backgroundColor: "#FFFFFF" }}>{uri ? <Image source={{ uri }} contentFit="cover" transition={120} style={{ flex: 1 }} /> : null}</Surface>
    </OptionTile>
  );
}
