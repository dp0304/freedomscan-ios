/**
 * Counting in photos (拍照計數): tap one thing, the others are found. Dots with numbers to check, a
 * tap adds or removes one, several kinds with their own marks, an area to count in, and a running
 * list over many photos that goes out as a table, as text or as a document. `?photo=<file uri>`
 * opens with that picture.
 */
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { countText, countWorkbook } from "../../src/lib/pictures/count-table.ts";
import { fileName } from "../../src/lib/pictures/names.ts";
import { byName, countOf, entryTotal, listTotal, marksOf, MOST_KINDS, named, newTally, startedOver, tapped, totalOf, withCut, withFinds, withKind, withoutKind, type CountEntry, type Place, type Tally } from "../../src/lib/pictures/tally.ts";
import { isoDate, isoDateTimeLocal } from "../../src/lib/time.ts";
import { changeNote, clearCounts, countedUri, dropCount, noteCount, useCounts } from "../../src/native/count-list.ts";
import { engine } from "../../src/native/engine/index.ts";
import { writeCacheFile } from "../../src/native/files.ts";
import { keepAndOpen, sharePictures, toAlbum, type OutPicture } from "../../src/native/picture-out.ts";
import { pickImages } from "../../src/native/platform.ts";
import { shareFiles } from "../../src/native/share.ts";
import { useApp } from "../../src/state/app.tsx";
import { Panel, SectionTitle } from "../../src/ui/art.tsx";
import { ask } from "../../src/ui/ask.tsx";
import { TextSheet } from "../../src/ui/edit-sheets.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Icon } from "../../src/ui/icons.tsx";
import { Button, IconButton, MenuList, Sheet, TextField, Txt } from "../../src/ui/kit.tsx";
import { goBack } from "../../src/ui/nav-bar.tsx";
import { takeIn, type AddedPicture } from "../../src/ui/pictures/add-pictures.tsx";
import { CountMarks, KindMark } from "../../src/ui/pictures/count-marks.tsx";
import { ActionTile, AddTile, OptionRows, OptionStrip, StagePill, Studio, ValueSlider } from "../../src/ui/pictures/studio.tsx";
import { ToolCamera } from "../../src/ui/pictures/tool-camera.tsx";
import { ToolStart } from "../../src/ui/pictures/tool-start.tsx";
import { useLast } from "../../src/ui/pictures/use-last.ts";
import { useJob } from "../../src/ui/pictures/use-render.ts";
import { Press } from "../../src/ui/press.tsx";
import { BusyOverlay } from "../../src/ui/progress.tsx";
import { radius, useTheme } from "../../src/ui/theme.ts";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";
import { ZoomPaper } from "../../src/ui/zoom.tsx";

type View_ = "start" | "camera" | "list";

export default function Count() {
  const { photo: given } = useLocalSearchParams<{ photo?: string }>();
  const { t } = useApp();
  const list = useCounts();
  const [asked, setView] = useState<View_>("start");
  // The last count was deleted: there is no list any more.
  const view = asked === "list" && list.length === 0 ? "start" : asked;
  const [photo, setPhoto] = useState<AddedPicture | null>(null);
  const [busy, setBusy] = useState(Boolean(given));
  /** Another screen sent the photo: leaving it leads back there. */
  const sent = useRef(false);

  const bring = async (uri: string, from = false) => {
    setBusy(true);
    try {
      const [p] = await takeIn([{ uri }]);
      if (!p) return;
      sent.current = from;
      setPhoto(p);
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (given) void bring(given, true);
  }, [given]);
  const album = async () => {
    try {
      const [p] = await pickImages(false);
      if (p) await bring(p.uri);
    } catch (e) {
      toastError(t, e);
    }
  };
  useBack(photo ? null : view === "camera" ? () => setView(list.length > 0 ? "list" : "start") : view === "list" ? () => setView("start") : null);

  if (photo) return <Counter key={photo.uri} photo={photo} onBack={() => (sent.current ? goBack() : setPhoto(null))} onNoted={() => (setPhoto(null), setView("list"))} />;
  if (given && busy && view === "start")
    return (
      <ToolScreen title={t("tool2.count")} busy>
        {null}
      </ToolScreen>
    );
  if (view === "camera")
    return (
      <ToolCamera
        title={t("tool2.count")}
        name="count.cam"
        art="count"
        hint={t("pi.count.cam.hint")}
        left={{ icon: "photos", label: t("pi.out.album"), onPress: () => void album(), busy }}
        onShot={(p) => bring(p.uri)}
        onBack={() => setView(list.length > 0 ? "list" : "start")}
      />
    );
  if (view === "list") return <List list={list} onBack={() => setView("start")} onNext={() => setView("camera")} />;
  return (
    <ToolStart
      title={t("tool2.count")}
      scene="count"
      headline={t("pi.count.start")}
      line={t("pi.count.start.d")}
      main={{ icon: "camera", label: t("pi.idp.take"), onPress: () => setView("camera") }}
      ways={[{ icon: "photos", label: t("pi.add.photos"), onPress: () => void album(), busy }]}
    >
      {list.length > 0 ? (
        <View style={{ gap: 12 }}>
          <SectionTitle title={t("pi.count.list")} link={t("common.open")} onLink={() => setView("list")} />
          <Sum list={list} onPress={() => setView("list")} />
        </View>
      ) : null}
    </ToolStart>
  );
}

// One photo ---------------------------------------------------------------------------------------

type Tab = "fit" | "kinds" | "area";
const HEAD = 66;

function Counter({ photo, onBack, onNoted }: { photo: AddedPicture; onBack: () => void; onNoted: () => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c, shadow } = useTheme();
  const job = useJob();
  const [tally, setTally] = useState<Tally>(newTally);
  const latest = useRef(tally);
  latest.current = tally;
  const [past, setPast] = useState<Tally[]>([]);
  const [tab, setTab] = useState<Tab>("fit");
  const [pending, setPending] = useState<Place | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [kindSheet, setKindSheet] = useState(false);
  const [naming, setNaming] = useState(false);
  /** Size each kind had when it was first tapped: the slider goes around it. */
  const sizes = useRef(new Map<number, number>());
  const before = useRef<Tally | null>(null);
  const looking = useRef<AbortController | null>(null);
  const made = useRef<{ of: Tally; picture: OutPicture } | null>(null);
  useEffect(
    () => () => {
      looking.current?.abort();
      void engine.call("count.forget", undefined).catch(() => undefined);
    },
    [],
  );

  const act = (next: Tally, from: Tally = tally) => {
    if (next === from) return;
    setPast((p) => [...p.slice(-60), from]);
    setTally(next);
  };
  const kind = tally.kinds.find((k) => k.id === tally.active) as Tally["kinds"][number];
  const n = countOf(tally, kind.id);
  const total = totalOf(tally);
  const nameOf = (k: { id: number; name: string }) => k.name || t("pi.count.kind", { n: tally.kinds.findIndex((o) => o.id === k.id) + 1 });
  /** What goes out: a kind nobody named needs no name when it is the only one. */
  const counted = () => {
    const kinds = tally.kinds.map((k) => ({ name: nameOf(k), given: k.name, look: k.look, marks: marksOf(tally, k.id) })).filter((k) => k.marks.length > 0);
    return kinds.map(({ given, ...k }) => ({ ...k, name: kinds.length > 1 ? k.name : given }));
  };
  const byHand = past.some((p) => p.kinds.some((k) => k.added.length + k.removed.length > 0) || p.area !== null);

  const look = async (at: Place, r?: number) => {
    looking.current?.abort();
    const stop = new AbortController();
    looking.current = stop;
    setPending(at);
    const id = kind.id;
    try {
      const f = await engine.call("count.find", { uri: photo.uri, example: { x: at.x, y: at.y, ...(r ? { r } : {}) } }, { signal: stop.signal });
      if (stop.signal.aborted) return;
      if (!r) sizes.current.set(id, f.example.r);
      act(withFinds(latest.current, id, f.example, f.found, f.cut), latest.current);
    } catch (e) {
      if (!stop.signal.aborted) toastError(t, e);
    } finally {
      if (looking.current === stop) {
        looking.current = null;
        setPending(null);
      }
    }
  };
  const tap = (x: number, y: number, reach: number) => {
    const at = { x, y: (y * photo.height) / photo.width };
    // Tapped again while it still looks: that one is meant instead.
    if (!kind.example) return void look(at);
    if (!pending) act(tapped(tally, at, reach));
  };

  const title = t("pi.count.file", { date: isoDate(new Date()) });
  /** The photo with its dots and the numbers below, made once for each state. */
  const picture = async (signal: AbortSignal): Promise<OutPicture> => {
    if (made.current?.of === tally) return made.current.picture;
    const now = new Date();
    const r = await engine.call("count.picture", { uri: photo.uri, kinds: counted(), area: tally.area, total: t("pi.count.total", { count: total }), lines: [`${i18n.date(isoDate(now), "medium")} ${isoDateTimeLocal(now).slice(11, 16)}`] }, { signal });
    made.current = { of: tally, picture: r };
    return r;
  };
  const run = (name: string, fn: (p: OutPicture, signal: AbortSignal) => Promise<unknown>) =>
    void job.run(name, async (signal) => {
      try {
        const p = await picture(signal);
        if (!signal.aborted) await fn(p, signal);
      } catch (e) {
        if (!signal.aborted) toastError(t, e);
      }
    });
  const note = () =>
    run("note", async (p) => {
      const kinds = counted().map(({ name, look: mark, marks }) => ({ name, look: mark, count: marks.length }));
      await noteCount({ id: `c${Date.now().toString(36)}`, at: isoDateTimeLocal(new Date()), note: "", kinds, width: p.width, height: p.height }, p.uri);
      onNoted();
    });
  const back = () => {
    if (!byHand) return onBack();
    ask(t("pi.leave"), t("pi.count.leave.d"), [
      { text: t("pi.leave.stay"), style: "cancel" },
      { text: t("pi.leave.go"), style: "destructive", onPress: onBack },
    ]);
  };
  useBack(drawing ? () => setDrawing(false) : back);

  const size0 = sizes.current.get(kind.id) ?? kind.example?.r ?? 0.02;
  const hint = drawing ? t("pi.count.draw") : pending ? t("pi.count.finding") : kind.example && n <= 1 && kind.added.length === 0 ? t("pi.count.only") : kind.example && kind.added.length + kind.removed.length === 0 ? t("pi.count.edit") : null;
  const undo = () => {
    const last = past.at(-1);
    if (!last) return;
    looking.current?.abort();
    setPending(null);
    setPast(past.slice(0, -1));
    setTally(last);
  };

  return (
    <>
      <Studio<Tab>
        title={t("tool2.count")}
        busy={pending !== null}
        onBack={back}
        actions={<IconButton icon="undo" label={t("common.undo")} disabled={past.length === 0} onPress={undo} />}
        stage={(b) => (
          <>
            <ZoomPaper
              uri={photo.uri}
              aspect={photo.width / photo.height}
              width={b.width}
              height={b.height}
              pad={{ top: HEAD, bottom: 14, left: 12, right: 12 }}
              accessibilityLabel={kind.example ? t("pi.count.total", { count: total }) : t("pi.count.tap")}
              onZoomed={setZoomed}
              onTapAt={drawing ? undefined : (x, y) => tap(x, y, 14 / Math.max(1, b.width - 24))}
              overlay={(box, at) => (
                <CountMarks
                  tally={tally}
                  pending={pending}
                  box={box}
                  view={at}
                  drawing={drawing}
                  onArea={(area) => {
                    setDrawing(false);
                    act({ ...tally, area });
                  }}
                />
              )}
            />
            {/* Zoomed, the photo goes behind it: then the number stands on paper. */}
            <View pointerEvents="none" accessibilityLiveRegion="polite" style={{ position: "absolute", left: zoomed ? 8 : 20, maxWidth: b.width - 16, top: 2, height: HEAD - 8, flexDirection: "row", alignItems: "center", gap: 12, ...(zoomed ? { paddingHorizontal: 12, borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.md } : {}) }}>
              {kind.example ? (
                <>
                  <Txt v="display" tabular style={{ fontSize: 44, lineHeight: 52 }}>
                    {n}
                  </Txt>
                  {tally.kinds.length > 1 || kind.name ? (
                    <View style={{ flexShrink: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <KindMark look={kind.look} />
                        <Txt v="headline" lines={1} style={{ flexShrink: 1 }}>
                          {nameOf(kind)}
                        </Txt>
                      </View>
                      {tally.kinds.length > 1 ? (
                        <Txt v="footnote" color={c.textSecondary} tabular>
                          {t("pi.count.total", { count: total })}
                        </Txt>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : (
                <>
                  <KindMark look={kind.look} size={22} />
                  <Txt v="title" lines={2} style={{ flexShrink: 1 }}>
                    {t("pi.count.tap")}
                  </Txt>
                </>
              )}
            </View>
          </>
        )}
        float={hint ? <StagePill text={hint} /> : null}
        tabs={[
          { id: "fit", icon: "filter", label: t("pi.count.tab.fit") },
          { id: "kinds", icon: "layers", label: t("pi.count.tab.kinds"), dot: tally.kinds.length > 1 },
          { id: "area", icon: "boxSelect", label: t("pi.count.tab.area"), dot: tally.area !== null },
        ]}
        tab={tab}
        onTab={(x) => {
          setTab(x);
          if (x !== "area") setDrawing(false);
        }}
        options={
          tab === "fit" ? (
            <View pointerEvents={kind.example ? "auto" : "none"} style={{ flex: 1, opacity: kind.example ? 1 : 0.35 }}>
              <OptionRows>
                <ValueSlider
                  key={`size${kind.id}`}
                  label={t("pi.count.size")}
                  value={kind.example ? Math.log2(kind.example.r / size0) : 0}
                  min={-1.2}
                  max={1.2}
                  step={0.05}
                  onChange={() => undefined}
                  onDone={(v) => kind.example && void look(kind.example, size0 * 2 ** v)}
                />
                <ValueSlider
                  key={`cut${kind.id}`}
                  label={t("pi.count.match")}
                  value={kind.cut}
                  min={0.04}
                  max={0.96}
                  step={0.02}
                  marks={[t("pi.count.match.loose"), t("pi.count.match.strict")]}
                  onChange={(v) => {
                    before.current ??= tally;
                    setTally((now) => withCut(now, kind.id, v));
                  }}
                  onDone={(v) => {
                    const from = before.current ?? tally;
                    before.current = null;
                    act(withCut(tally, kind.id, v), from);
                  }}
                />
              </OptionRows>
            </View>
          ) : tab === "kinds" ? (
            <OptionStrip>
              {tally.kinds.map((k) => {
                const on = k.id === kind.id;
                return (
                  <Press ground={on ? "surface" : undefined}
                    key={k.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${nameOf(k)}, ${countOf(tally, k.id)}`}
                    accessibilityState={{ selected: on }}
                    onPress={() => (on ? setKindSheet(true) : setTally({ ...tally, active: k.id }))}
                    style={{ width: 112, height: 78, borderRadius: radius.md, borderWidth: 2, borderColor: on ? c.primary : "transparent", backgroundColor: on ? c.primarySubtle : c.bgSecondary, paddingHorizontal: 10, paddingVertical: 8, justifyContent: "space-between", overflow: "hidden" }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <Txt v="title" tabular lines={1}>
                        {countOf(tally, k.id)}
                      </Txt>
                      {on ? <Icon name="edit" size={16} color={c.primary} /> : null}
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                      <KindMark look={k.look} size={14} />
                      <Txt v="caption" lines={1} color={c.textSecondary} style={{ letterSpacing: 0, flex: 1 }}>
                        {nameOf(k)}
                      </Txt>
                    </View>
                  </Press>
                );
              })}
              {tally.kinds.length < MOST_KINDS ? <AddTile icon="plus" label={t("pi.count.kind.add")} width={88} height={78} disabled={!kind.example || pending !== null} onPress={() => act(withKind(tally))} /> : null}
            </OptionStrip>
          ) : (
            <OptionStrip>
              <ActionTile icon="boxSelect" label={t("pi.count.area.draw")} width={100} on={drawing || tally.area !== null} onPress={() => setDrawing(!drawing)} />
              <ActionTile icon="fullFrame" label={t("pi.count.area.all")} width={100} on={!drawing && tally.area === null} onPress={() => (setDrawing(false), tally.area && act({ ...tally, area: null }))} />
            </OptionStrip>
          )
        }
        side={[
          { icon: "download", label: t("pi.out.album"), busy: job.running === "album", disabled: job.running !== null || total === 0, onPress: () => run("album", (p) => toAlbum(app, [p.uri], title)) },
          { icon: "share", label: t("common.share"), busy: job.running === "share", disabled: job.running !== null || total === 0, onPress: () => run("share", (p, signal) => sharePictures(app, title, [p], "jpg", signal)) },
        ]}
        main={{ title: t("pi.count.keep", { count: total }), icon: "list", busy: job.running === "note", disabled: job.running !== null || total === 0 || pending !== null, onPress: note }}
      />
      <Sheet visible={kindSheet} onClose={() => setKindSheet(false)} title={nameOf(kind)} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "edit", label: t("pi.count.kind.name"), value: kind.name || undefined, onPress: () => (setKindSheet(false), setTimeout(() => setNaming(true), 330)) },
            { icon: "refresh", label: t("pi.count.kind.over"), onPress: () => (setKindSheet(false), sizes.current.delete(kind.id), act(startedOver(tally, kind.id))) },
            ...(tally.kinds.length > 1 ? [{ icon: "trash" as const, label: t("pi.count.kind.remove"), danger: true, onPress: () => (setKindSheet(false), act(withoutKind(tally, kind.id))) }] : []),
          ]}
        />
      </Sheet>
      <TextSheet visible={naming} title={t("pi.count.kind.name")} initial={kind.name} placeholder={nameOf(kind)} allowEmpty onSave={(v) => (setNaming(false), act(named(tally, kind.id, v)))} onClose={() => setNaming(false)} />
    </>
  );
}

// The list ----------------------------------------------------------------------------------------

/** All counts together, and by name when there are several. */
function Sum({ list, onPress }: { list: readonly CountEntry[]; onPress?: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const names = byName(list);
  return (
    <Panel style={{ overflow: "hidden" }}>
      <Press accessibilityRole={onPress ? "button" : "text"} disabled={!onPress} onPress={onPress} feedback="highlight" style={{ paddingHorizontal: 18, paddingVertical: 14, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
          <Txt v="display" tabular style={{ fontSize: 40, lineHeight: 48 }}>
            {listTotal(list)}
          </Txt>
          <Txt v="subhead" color={c.textSecondary}>
            {t("pi.count.photos", { count: list.length })}
          </Txt>
        </View>
        {names.length > 0 ? (
          <Txt v="footnote" color={c.textSecondary} tabular>
            {names.map((x) => `${x.name || t("pi.count.other")} ${x.count}`).join(" · ")}
          </Txt>
        ) : null}
      </Press>
    </Panel>
  );
}

function List({ list, onBack, onNext }: { list: readonly CountEntry[]; onBack: () => void; onNext: () => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const job = useJob();
  const [out, setOut] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const entry = list.find((e) => e.id === open) ?? null;
  const shown = useLast(entry);
  const title = t("pi.count.file", { date: isoDate(new Date()) });
  const text = () => countText([...list].reverse(), (count) => t("pi.count.total", { count }));
  const run = (name: string, fn: (signal: AbortSignal) => Promise<unknown>) => {
    setOut(false);
    // The sheet has to be gone before another window opens.
    setTimeout(
      () =>
        void job.run(name, async (signal) => {
          try {
            await fn(signal);
          } catch (e) {
            toastError(t, e);
          }
        }),
      330,
    );
  };
  const send = async (ending: string, mime: string, data: Uint8Array | string) => {
    const name = `${fileName(title)}.${ending}`;
    await shareFiles([{ uri: await writeCacheFile(data, "export", name), name, mime }]);
  };
  const closeEntry = () => {
    if (entry && note.trim() !== entry.note) changeNote(entry.id, note);
    setOpen(null);
  };
  const when = (e: CountEntry) => `${i18n.date(e.at.slice(0, 10), "medium")} ${e.at.slice(11, 16)}`;
  const label = (e: CountEntry) => e.note || e.kinds.map((k) => k.name).filter(Boolean).join(" · ");
  return (
    <ToolScreen
      title={t("pi.count.list")}
      busy={job.running !== null}
      onBack={onBack}
      actions={<IconButton icon="share" label={t("pi.count.out")} disabled={job.running !== null} onPress={() => setOut(true)} />}
      bar={<Button kind="hero" icon="camera" title={t("pi.count.next")} onPress={onNext} />}
    >
      <Sum list={list} />
      <Panel style={{ overflow: "hidden" }}>
        {list.map((e) => (
          <Press key={e.id} accessibilityRole="button" accessibilityLabel={`${entryTotal(e)}, ${label(e) || when(e)}`} onPress={() => (setNote(e.note), setOpen(e.id))} feedback="highlight" style={{ minHeight: 76, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 14 }}>
            <View style={{ width: 52, height: 52, borderRadius: 8, overflow: "hidden", backgroundColor: c.bgSecondary }}>
              {/* Higher than its frame: the lines below the photo stay out of it. */}
              <Image source={{ uri: countedUri(e) }} contentFit="cover" contentPosition="top" recyclingKey={e.id} style={{ width: 52, height: 68 }} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="body" lines={1} weight="500">
                {label(e) || when(e)}
              </Txt>
              {label(e) ? (
                <Txt v="footnote" lines={1} color={c.textSecondary} tabular>
                  {e.kinds.length > 1 ? e.kinds.map((k) => `${k.name} ${k.count}`).join(" · ") : when(e)}
                </Txt>
              ) : null}
            </View>
            <Txt v="title" tabular>
              {entryTotal(e)}
            </Txt>
          </Press>
        ))}
      </Panel>
      <Sheet visible={out} onClose={() => setOut(false)} title={t("pi.count.out")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "table", label: t("pi.count.table"), onPress: () => run("table", () => send("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", countWorkbook([...list].reverse(), { time: t("pi.count.col.time"), name: t("pi.count.col.name"), count: t("pi.count.col.count"), note: t("pi.count.note"), total: t("pi.count.col.sum"), sheet: t("tool2.count") }))) },
            { icon: "text", label: t("pi.count.text"), onPress: () => run("text", () => send("txt", "text/plain", text())) },
            { icon: "importFile", label: t("pi.count.doc"), onPress: () => run("doc", (signal) => keepAndOpen(app, { title, type: "other", source: "photos", pages: [...list].reverse().map((e) => ({ uri: countedUri(e), width: e.width, height: e.height })), text: text() }, signal)) },
            {
              icon: "trash",
              label: t("pi.count.clear"),
              danger: true,
              onPress: () => {
                setOut(false);
                setTimeout(
                  () =>
                    ask(t("pi.count.clear"), t("pi.count.clear.d"), [
                      { text: t("common.cancel"), style: "cancel" },
                      { text: t("common.delete"), style: "destructive", onPress: () => (clearCounts(), onBack()) },
                    ]),
                  330,
                );
              },
            },
          ]}
        />
      </Sheet>
      <Sheet visible={entry !== null} onClose={closeEntry} title={shown ? t("pi.count.total", { count: entryTotal(shown) }) : ""} closeLabel={t("common.close")}>
        {shown ? (
          <View style={{ gap: 16 }}>
            <Image source={{ uri: countedUri(shown) }} contentFit="contain" style={{ width: "100%", height: 280, borderRadius: 8, backgroundColor: c.bgSecondary }} />
            <TextField label={t("pi.count.note")} value={note} onChangeText={setNote} placeholder={t("pi.count.note.hint")} />
            <MenuList
              items={[
                { icon: "share", label: t("common.share"), onPress: () => (closeEntry(), run("one", () => sharePictures(app, title, [{ uri: countedUri(shown), width: shown.width, height: shown.height }]))) },
                { icon: "download", label: t("pi.out.album.save"), onPress: () => (closeEntry(), run("album", () => toAlbum(app, [countedUri(shown)], title))) },
                { icon: "trash", label: t("pi.count.drop"), danger: true, onPress: () => (setOpen(null), dropCount(shown.id)) },
              ]}
            />
          </View>
        ) : null}
      </Sheet>
      <BusyOverlay visible={job.running === "doc"} art="count" title={t("pi.making")} />
    </ToolScreen>
  );
}
