/**
 * 識別公式: tap the formulas of a page or draw around them, and take them along as LaTeX, for Word or
 * as a picture. The user's AI account reads them, or a model on the phone that is downloaded when it is
 * first wanted; an AI app can do it too, and they can be typed.
 */
import type { Box } from "@freedomscan/schema";
import * as Clipboard from "expo-clipboard";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { findFormulas, snapTo } from "../../lib/formula/find.ts";
import { fileName } from "../../lib/pictures/names.ts";
import { useAi } from "../../native/ai.ts";
import { homePaper } from "../../native/country.ts";
import { MIME, type OutFile } from "../../native/deliver.ts";
import { isCancelled } from "../../native/engine/index.ts";
import { FORMULA_PACK } from "../../native/formula-model.ts";
import { formulaPictures, formulasDocx, mathMl, pageInk, type Formula } from "../../native/formulas.ts";
import { offlineModels } from "../../native/models.ts";
import { useApp } from "../../state/app.tsx";
import { useDocText } from "../../state/doc-text.ts";
import { usePageUri, type OpenDocument } from "../../state/docs.ts";
import { AiNote, AiProblemCard, AiWorking } from "../ai.tsx";
import { useColumn } from "../column.tsx";
import { copyWords, systemShowsCopies } from "../copy.ts";
import { useDelivery } from "../deliver.tsx";
import { toastError } from "../errors.ts";
import { FramePicker, type PickFrame } from "../frame-picker.tsx";
import { BottomBar, Button, MenuList, Sheet, TextLink, Txt } from "../kit.tsx";
import { goBack, NavBar } from "../nav-bar.tsx";
import { OfferSheet, percent, useOffer } from "../pictures/model-offer.tsx";
import { BusyOverlay } from "../progress.tsx";
import { Bar, ReadBar } from "../read/bars.tsx";
import { PageStepper } from "../read/page-stepper.tsx";
import { MAIN_WAY, Panel, WAY, Ways } from "../read/panel.tsx";
import { ShareSheet, type ShareFormat } from "../read/share-sheet.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { useBack } from "../use-back.ts";
import { FormulaCard } from "./card.tsx";
import { FormulaEditor } from "./editor.tsx";
import { useFormulas, type Job } from "./use-formulas.ts";

/** So many are all wanted, most likely; from a page full of them people pick. */
const FEW = 6;

const FORMATS: readonly ShareFormat<"docx" | "png" | "tex">[] = [
  { id: "docx", label: "fm.out.word", icon: "word", hue: "cobalt" },
  { id: "png", label: "fm.out.picture", icon: "photo", hue: "emerald" },
  { id: "tex", label: "fm.out.tex", icon: "send", hue: "sky", message: true },
];

interface PageFrames {
  photo: { uri: string; width: number; height: number };
  marks: readonly Box[];
  frames: PickFrame[];
  /** The words of the page have been looked at. */
  looked: boolean;
}
const isOwn = (f: PickFrame): boolean => f.id.includes("/own");
const newId = (): string => Date.now().toString(36);

export function FormulaView({ open: { doc, state }, first }: { open: OpenDocument; first?: string }) {
  const { t } = useApp();
  const { c, scheme } = useTheme();
  const { width, side } = useColumn();
  const insets = useSafeAreaInsets();
  const ai = useAi();
  const delivery = useDelivery(doc);
  const pages = state.pages;
  const [at, setAt] = useState(() => Math.max(0, pages.findIndex((p) => p.key === first)));
  const page = pages[Math.min(at, pages.length - 1)]!;
  useEffect(() => {
    if (at >= pages.length) setAt(pages.length - 1);
  }, [pages.length]);
  const all = useDocText(doc.id, state, at);
  const words = all.pages.find((p) => p.key === page.key);
  const fm = useFormulas({ doc, state, ai, turnOf: (key) => all.pages.find((p) => p.key === key)?.ocr?.layout?.rotation ?? 0 });
  const list = fm.list ?? [];

  /** Null until it is known whether there is something from last time. */
  const [mode, setMode] = useState<"page" | "list" | null>(null);
  useEffect(() => {
    if (mode === null && fm.list) setMode(fm.list.length > 0 && !first ? "list" : "page");
  }, [fm.list]);

  // The page and its frames ---------------------------------------------------------------------------
  const [sheets, setSheets] = useState<ReadonlyMap<string, PageFrames>>(new Map());
  const [active, setActive] = useState<string | null>(null);
  const sheet = sheets.get(page.key);
  const change = (key: string, fn: (s: PageFrames) => PageFrames) => setSheets((m) => (m.has(key) ? new Map(m).set(key, fn(m.get(key)!)) : m));
  const isRead = (key: string, box: Box) => list.some((f) => f.page === key && f.box?.every((v, i) => Math.abs(v - box[i]!) < 0.008));
  /** Zoomed in: one finger draws, so the page needs two. */
  const [close, setClose] = useState(false);
  useEffect(() => (setActive(null), setClose(false)), [page.key]);
  useEffect(() => {
    if (sheet?.looked) return;
    const stop = new AbortController();
    void (async () => {
      const { photo, marks } = await pageInk(doc.id, page.key, stop.signal);
      if (stop.signal.aborted) return;
      const found = words ? findFormulas(words.ocr?.layout, marks) : [];
      setSheets((m) => {
        const own = m.get(page.key)?.frames.filter(isOwn) ?? [];
        const on = found.length <= FEW && own.length === 0;
        const frames = found.map((box, i): PickFrame => ({ id: `${page.key}/${i}`, box, label: String(i + 1), on: on && !isRead(page.key, box) }));
        return new Map(m).set(page.key, { photo, marks, frames: [...frames, ...own], looked: words !== undefined });
      });
    })().catch((e: unknown) => {
      if (!isCancelled(e) && !stop.signal.aborted) toastError(t, e, doc.title);
    });
    return () => stop.abort();
  }, [page.key, page.image, words !== undefined]);

  const pick = (id: string) => {
    const f = sheet?.frames.find((x) => x.id === id);
    if (!f) return;
    // A frame drawn by hand is gone when it isn't wanted.
    change(page.key, (s) => ({ ...s, frames: f.on && isOwn(f) ? s.frames.filter((x) => x.id !== id) : s.frames.map((x) => (x.id === id ? { ...x, on: !f.on } : x)) }));
    setActive(f.on ? null : id);
  };
  const draw = (box: Box) => {
    if (!sheet) return;
    const id = `${page.key}/own${newId()}`;
    const at = snapTo(box, sheet.marks, page.height / Math.max(1, page.width));
    // A stroke over empty paper.
    if (at[3] - at[1] < 0.006) return;
    change(page.key, (s) => ({ ...s, frames: [...s.frames, { id, box: at, on: true }] }));
    setActive(id);
  };
  const allOn = sheet !== undefined && sheet.frames.length > 0 && sheet.frames.every((f) => f.on);
  const chosen = useMemo(() => pages.flatMap((p) => (sheets.get(p.key)?.frames ?? []).filter((f) => f.on).map((f): Job => ({ id: `${f.id}~${newId()}`, page: p.key, box: f.box }))), [sheets, pages]);

  // Reading them --------------------------------------------------------------------------------------
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const [waiting, setWaiting] = useState(false);
  const wanted = (): readonly Job[] => (chosen.length > 0 ? chosen : [{ id: `${page.key}~${newId()}`, page: page.key, box: null }]);
  const unpick = (done: readonly Job[]) => {
    setActive(null);
    setSheets((m) => new Map([...m].map(([k, s]) => [k, { ...s, frames: s.frames.map((f) => (f.on && done.some((j) => j.page === k && j.box === f.box) ? { ...f, on: false } : f)) }])));
  };
  const read = async (next: readonly Job[]) => {
    setJobs(next);
    setMode("list");
    const r = await fm.read(next);
    if (r.end === "failed") return;
    // Nothing came of it: back to the page, where another frame can be drawn.
    if (r.got === 0) setMode("page");
    if (r.end === "stopped") return;
    const single = fm.reader?.single === true;
    // Frames that could not be read stay: they can be drawn closer.
    unpick(single ? next.filter((j) => !r.missed.includes(j)) : next);
    if (r.missed.length === 0) return;
    if (single && r.got > 0) return; // Their cards say so.
    for (const j of r.missed) fm.forget(j.id);
    toast(t(single ? "fm.unread.n" : next[0]?.box === null ? "fm.none" : "fm.missed", { count: r.missed.length }), { tone: "warning" });
  };
  const stop = () => {
    fm.stop();
    if (list.length === 0) setMode("page");
  };
  const hand = async () => {
    const next = jobs.length > 0 && fm.problem ? jobs : wanted();
    try {
      fm.dismiss();
      if (await fm.handOff(next)) {
        setJobs(next);
        setMode("page");
        setWaiting(true);
      }
    } catch (e) {
      if (!isCancelled(e)) toastError(t, e, doc.title);
    }
  };
  const paste = async () => {
    if (!(await fm.paste())) return toast(t("aix.back.none"), { tone: "warning" });
    setWaiting(false);
    unpick(jobs);
    setMode("list");
  };

  // Without an account the phone reads: with a model that is offered when it is wanted ------------------
  const offer = useOffer(FORMULA_PACK);
  const [offering, setOffering] = useState(false);
  const canRead = fm.reader !== null || offer !== null;
  /** Reads what is framed, one formula after the other, and never a whole page. */
  const framesOnly = fm.reader ? fm.reader.single === true : true;
  const loading = !fm.reader && offer?.state.kind === "loading";
  const go = () => (fm.reader ? void read(wanted()) : setOffering(true));
  const offered = () => {
    setOffering(false);
    // It has just arrived, and the formulas are still waiting.
    if (offlineModels.state(FORMULA_PACK).kind === "ready" && fm.reader && chosen.length > 0) void read(wanted());
  };

  // One formula ---------------------------------------------------------------------------------------
  const [editing, setEditing] = useState<Formula | null>(null);
  const [menu, setMenu] = useState<Formula | null>(null);
  const [sharing, setSharing] = useState(false);
  /** What is shared: all of them or one. */
  const [parcel, setParcel] = useState<readonly Formula[]>([]);
  const share = (what: readonly Formula[]) => (setParcel(what), setSharing(true));
  const [making, setMaking] = useState<AbortController | null>(null);
  const copy = (text: string) => copyWords(text, t("aix.hand.copied"));
  const copyMl = async (f: Formula) => {
    try {
      const [ml] = await mathMl([f.tex]);
      if (ml) await copy(ml);
      else toast(t("fm.open"), { tone: "warning", action: { label: t("fm.edit"), onPress: () => setEditing(f) } });
    } catch (e) {
      toastError(t, e);
    }
  };
  const copyPicture = async (f: Formula) => {
    const stopper = new AbortController();
    setMaking(stopper);
    try {
      const [p] = await formulaPictures([f.tex], stopper.signal);
      if (!p || stopper.signal.aborted) return;
      await Clipboard.setImageAsync(await new File(p.uri).base64());
      if (!systemShowsCopies) toast(t("aix.hand.copied"), { tone: "success" });
    } catch (e) {
      if (!stopper.signal.aborted) toastError(t, e);
    } finally {
      setMaking(null);
    }
  };
  const remove = (f: Formula) => {
    fm.remove(f.id);
    if (list.length + fm.unread.length === 1) setMode("page");
    toast(t("fm.removed"), { action: { label: t("common.undo"), onPress: () => (fm.put(f), setMode("list")) } });
  };
  const type = () => {
    const [place] = chosen;
    setEditing({ id: `${place?.id ?? page.key}~hand${newId()}`, page: place?.page ?? page.key, box: place?.box ?? null, tex: "" });
  };
  const make = async (format: (typeof FORMATS)[number]["id"], _scope: "page" | "all", signal: AbortSignal, onProgress: (v: number | null) => void): Promise<readonly OutFile[] | string | null> => {
    const tex = parcel.map((f) => f.tex);
    const base = fileName(t("fm.title", { title: doc.title }));
    if (format === "tex") return tex.join("\n\n");
    if (format === "docx") return [{ uri: await formulasDocx(tex, base, homePaper()), name: `${base}.docx`, mime: MIME.docx }];
    const pictures = await formulaPictures(tex, signal, onProgress);
    return pictures.map((p, i) => ({ uri: p.uri, name: `${base}${pictures.length > 1 ? ` ${i + 1}` : ""}.png`, mime: "image/png" }));
  };

  const back = fm.running ? stop : waiting ? () => setWaiting(false) : fm.problem ? () => (fm.dismiss(), setMode("page")) : mode === "page" && list.length > 0 ? () => setMode("list") : null;
  useBack(editing ? null : back);

  // What is still being read stands where it will be.
  const rows = useMemo(() => {
    const open = fm.running ?? (fm.problem ? jobs.filter((j) => !list.some((f) => f.page === j.page && f.box === j.box)) : []);
    return [
      ...list.map((f) => ({ key: f.id, place: f as Pick<Formula, "page" | "box">, formula: f as Formula | undefined, unread: undefined as Job | undefined })),
      ...open.map((j) => ({ key: j.id, place: j, formula: undefined, unread: undefined })),
      ...fm.unread.map((j) => ({ key: j.id, place: j, formula: undefined, unread: j })),
    ];
  }, [fm.list, fm.running, fm.problem, fm.unread, jobs]);
  const card = width - 2 * pageInset;
  const goText = loading ? t("pi.model.loading", { n: percent(offer!.state) }) : chosen.length > 0 ? t("fm.go", { count: chosen.length }) : t(framesOnly ? "fm.read" : "fm.whole");
  const frames = sheet?.frames.length ?? 0;

  return (
    <View style={{ flex: 1 }}>
      <NavBar
        title={t("tool2.formula")}
        subtitle={mode === "list" && !fm.running && list.length > 0 ? `${doc.title} · ${t("fm.count", { count: list.length })}` : doc.title}
        onBack={back ?? goBack}
        actions={mode === "page" && list.length > 0 && !waiting ? <Button kind="text" size="sm" title={t("fm.count", { count: list.length })} onPress={() => setMode("list")} style={{ marginRight: 6 }} /> : undefined}
      />

      {mode === "page" ? (
        <>
          <View style={{ flex: 1 }}>
            {sheet ? (
              <FramePicker
                key={page.key}
                photo={sheet.photo}
                frames={sheet.frames}
                active={active}
                onPick={pick}
                onFrame={(id, box) => change(page.key, (s) => ({ ...s, frames: s.frames.map((f) => (f.id === id ? { ...f, box, on: true } : f)) }))}
                onDraw={draw}
                label={t("common.pageOf", { page: at + 1, total: pages.length })}
                name={(n) => (n ? t("fm.frame", { n }) : t("fm.frame.one"))}
                fine
                onZoom={(z) => setClose(z > 1.05)}
              />
            ) : (
              <Waiting docId={doc.id} page={page} />
            )}
          </View>
          {waiting ? (
            <Panel title={t("aix.back.title")} text={t("aix.back.text")} onClose={() => setWaiting(false)}>
              <Button kind="secondary" title={t("aix.back.again")} onPress={() => void hand()} style={WAY} />
              <Button icon="paste" title={t("aix.back.paste")} onPress={() => void paste()} style={MAIN_WAY} />
            </Panel>
          ) : (
            <View style={{ backgroundColor: c.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.08)" : "0 -6px 22px -6px rgba(31,45,92,0.18)", paddingTop: 8, paddingBottom: Math.max(insets.bottom, 12) + 4, paddingHorizontal: side, gap: 8 }}>
              <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", paddingLeft: pages.length > 1 ? 4 : pageInset, paddingRight: pageInset, gap: 10 }}>
                {pages.length > 1 ? <PageStepper docId={doc.id} pages={pages} at={at} onPage={(i) => setAt(Math.min(pages.length - 1, Math.max(0, i)))} /> : null}
                <Txt v="subhead" color={c.textSecondary} style={{ flex: 1, fontWeight: "400" }}>
                  {t(!sheet || (!sheet.looked && frames === 0) ? "fm.looking" : close ? "fm.hint.close" : frames === 0 ? "fm.hint.none" : "fm.hint")}
                </Txt>
                {frames > 1 ? <TextLink label={t(allOn ? "aix.mis.pick.none" : "common.selectAll")} onPress={() => (setActive(null), change(page.key, (s) => ({ ...s, frames: s.frames.map((f) => ({ ...f, on: !allOn })) })))} /> : null}
              </View>
              {canRead ? (
                <View style={{ paddingHorizontal: pageInset, gap: 2 }}>
                  <Button kind="hero" icon={loading ? "clock" : "formula"} title={goText} disabled={!sheet || (framesOnly && !loading && chosen.length === 0)} onPress={go} />
                  {fm.reader?.id !== "account" ? (
                    <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
                      <TextLink label={t("fm.way.type")} onPress={type} />
                      <TextLink label={t("tl.way.ai")} onPress={() => void hand()} />
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={{ paddingHorizontal: pageInset, gap: 12 }}>
                  <Txt v="footnote" color={c.textTertiary}>
                    {t("fm.way.d")}
                  </Txt>
                  <Ways>
                    <Button kind="secondary" icon="edit" title={t("fm.way.type")} disabled={!sheet} onPress={type} style={WAY} />
                    <Button icon="sparkle" title={t("tl.way.ai")} disabled={!sheet} onPress={() => void hand()} style={MAIN_WAY} />
                  </Ways>
                  <View style={{ alignItems: "center" }}>
                    <TextLink label={t("fm.way.account")} onPress={() => router.push("/me/ai" as never)} />
                  </View>
                </View>
              )}
            </View>
          )}
        </>
      ) : null}

      {mode === "list" ? (
        <>
          <FlatList
            keyboardShouldPersistTaps="handled"
            data={rows}
            keyExtractor={(r) => r.key}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: 24, gap: 14 }}
            // Every set formula is a small page of its own.
            initialNumToRender={4}
            maxToRenderPerBatch={2}
            windowSize={5}
            renderItem={({ item, index }) => (
              <FormulaCard
                docId={doc.id}
                page={pages.find((p) => p.key === item.place.page)}
                place={item.place}
                formula={item.formula}
                waits={!fm.running}
                unread={item.unread !== undefined}
                n={index + 1}
                width={card}
                onCopy={(tex) => void copy(tex)}
                onEdit={() => (item.formula ? setEditing(item.formula) : item.unread && setEditing({ id: `${item.unread.id}.0`, page: item.unread.page, box: item.unread.box, tex: "" }))}
                onMore={() => item.formula && setMenu(item.formula)}
                onChecked={() => item.formula && fm.put({ ...item.formula, check: undefined })}
                onForget={() => {
                  if (item.unread) fm.forget(item.unread.id);
                  if (rows.length === 1) setMode("page");
                }}
              />
            )}
            ListFooterComponent={list.length > 0 && !fm.running ? <AiNote /> : undefined}
          />
          {fm.running ? (
            <Bar>
              <View style={{ flex: 1 }}>
                <AiWorking flat text={[t("fm.working"), jobs.length > 1 ? `${jobs.length - fm.running.length} / ${jobs.length}` : ""].filter(Boolean).join(" · ")} onStop={stop} />
              </View>
            </Bar>
          ) : fm.problem ? (
            <BottomBar>
              <AiProblemCard problem={fm.problem} onRetry={() => void read(jobs)} />
              {fm.problem.kind !== "offline" ? <Button kind="ghost" size="sm" title={t("tl.way.ai")} onPress={() => void hand()} /> : null}
            </BottomBar>
          ) : (
            <ReadBar
              actions={[
                { icon: "plus", label: t("fm.add"), onPress: () => setMode("page") },
                { icon: "copy", label: t(list.length > 1 ? "fm.copy.all" : "common.copy"), onPress: () => void copy(list.map((f) => f.tex).join("\n\n")), disabled: list.length === 0 },
              ]}
              main={{ icon: "share", label: t("common.share"), onPress: () => share(list), disabled: list.length === 0 }}
            />
          )}
        </>
      ) : null}

      <Sheet visible={menu !== null} onClose={() => setMenu(null)} title={t("fm.frame.one")} closeLabel={t("common.close")}>
        {menu ? (
          <MenuList
            items={[
              { icon: "share", label: t("fm.share.one"), onPress: () => (setMenu(null), setTimeout(() => share([menu]), 260)) },
              { icon: "photo", label: t("fm.copy.picture"), onPress: () => (setMenu(null), void copyPicture(menu)) },
              { icon: "code", label: t("fm.copy.ml"), onPress: () => (setMenu(null), void copyMl(menu)) },
              { icon: "trash", label: t("fm.remove"), danger: true, onPress: () => (setMenu(null), remove(menu)) },
            ]}
          />
        ) : null}
      </Sheet>
      <ShareSheet visible={sharing} onClose={() => setSharing(false)} title={t("fm.out")} formats={FORMATS} doc={doc} count={1} delivery={delivery} art="formula" make={make} />
      {delivery.sheet}
      <OfferSheet offer={offer} icon="formula" hue="violet" why="fm.model.why" visible={offering} onClose={offered} />
      <BusyOverlay visible={making !== null} art="formula" title={t("rd.out.working")} cancelLabel={t("common.cancel")} onCancel={() => making?.abort()} />
      {editing ? (
        <FormulaEditor
          key={editing.id}
          docId={doc.id}
          page={pages.find((p) => p.key === editing.page)}
          formula={editing}
          onClose={() => setEditing(null)}
          onDone={(tex) => {
            fm.put({ ...editing, tex, check: undefined });
            setEditing(null);
            setMode("list");
          }}
        />
      ) : null}
    </View>
  );
}

/** The page itself, until its frames are there. */
function Waiting({ docId, page }: { docId: string; page: OpenDocument["state"]["pages"][number] }) {
  const uri = usePageUri(docId, page, "image");
  return uri ? <Image source={{ uri }} style={[StyleSheet.absoluteFill, { margin: 14 }]} contentFit="contain" /> : null;
}
