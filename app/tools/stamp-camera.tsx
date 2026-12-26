/**
 * The stamp camera (水印相機): time, place and whatever the job needs stand on the photo, and on the
 * preview exactly as they will be in it. Photos that are there already can be stamped too; when their
 * time was filled in by hand, the picture says so.
 */
import { Image } from "expo-image";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { localTime, readClock } from "../../src/lib/pictures/stamp.ts";
import type { EnginePicture } from "../../src/lib/library/doc-engine.ts";
import { engine } from "../../src/native/engine/index.ts";
import { keepAndOpen, keepAndStay, sharePictures, toAlbum } from "../../src/native/picture-out.ts";
import { pickImages, saveToPhotos } from "../../src/native/platform.ts";
import type { ScanPhoto } from "../../src/native/scan-camera.tsx";
import { useApp } from "../../src/state/app.tsx";
import { usePref } from "../../src/state/prefs.ts";
import { ask } from "../../src/ui/ask.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { DarkChip } from "../../src/ui/dark.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { TextField, ToggleRow, Txt } from "../../src/ui/kit.tsx";
import { goBack } from "../../src/ui/nav-bar.tsx";
import { takeIn, type AddedPicture } from "../../src/ui/pictures/add-pictures.tsx";
import { SheetPager } from "../../src/ui/pictures/sheet-pager.tsx";
import { SlotForm } from "../../src/ui/pictures/slot-form.tsx";
import { DesignStrip, DESIGN_STRIP_H, placeWord, StampSheet, useMinute, useStampKit } from "../../src/ui/pictures/stamp-kit.tsx";
import { StagePill, Studio } from "../../src/ui/pictures/studio.tsx";
import { ToolCamera } from "../../src/ui/pictures/tool-camera.tsx";
import { useJob, useRender } from "../../src/ui/pictures/use-render.ts";
import { Press } from "../../src/ui/press.tsx";
import { DARK_THEME, ThemeContext, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";
import { useBack } from "../../src/ui/use-back.ts";

interface Given extends AddedPicture {
  /** From the photo itself. */
  takenAt: string | null;
  coords: { lat: number; lon: number } | null;
  altitude: number | null;
  /** Filled in by hand. */
  own: string | null;
}
type Kept = EnginePicture & { id: number };

const CHIPS_H = 46;
/** Pixels of the layer over the preview; stamps grow with the photo, so its size doesn't matter. */
const LAYER = { width: 1080, height: 1440 };

export default function StampCamera() {
  const { photo } = useLocalSearchParams<{ photo?: string }>();
  const app = useApp();
  const { side } = useColumn();
  const { t } = app;
  const focused = useIsFocused();
  const [given, setGiven] = useState<Given[]>([]);
  const [looking, setLooking] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(Boolean(photo));
  const [taken, setTaken] = useState<Kept[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [album, setAlbum] = usePref<boolean>("stamp.album", true);
  /** Taken photos that are nowhere but here. */
  const [loose, setLoose] = useState(false);
  const live = focused && given.length === 0 && !looking;
  const kit = useStampKit(live);
  const now = useMinute(live);
  const options = kit.options(now, true);
  const layer = useRender(live ? (signal) => engine.call("compose.stampLayer", { ...LAYER, options }, { signal, lane: "ui" }) : null, [live, JSON.stringify(options)], 30);
  const line = useRef<Promise<void>>(Promise.resolve());
  const serial = useRef(0);
  const told = useRef(false);
  const latest = useRef({ album });
  latest.current = { album };

  const load = async (uris: readonly string[]) => {
    setBusy(true);
    try {
      const list: Given[] = [];
      for (const uri of uris) {
        const facts = await engine.call("photo.facts", { uri });
        const [p] = await takeIn([{ uri }]);
        if (p) list.push({ ...p, takenAt: facts.exif?.takenAt ?? null, coords: facts.exif?.coords ?? null, altitude: facts.exif?.altitude ?? null, own: null });
      }
      setGiven(list);
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (photo) void load([photo]);
  }, [photo]);
  const pick = async () => {
    try {
      const files = await pickImages(true);
      if (files.length > 0) await load(files.map((f) => f.uri));
    } catch (e) {
      toastError(t, e);
    }
  };

  // The camera stays ready: the stamp is burnt in and saved behind it, one photo after the other.
  const shot = (p: ScanPhoto) => {
    const o = kit.options(localTime(new Date()), true);
    setWaiting((n) => n + 1);
    line.current = line.current.then(async () => {
      try {
        const done = await engine.call("photo.stamp", { uri: p.uri, options: o });
        setTaken((l) => [...l, { ...done, id: ++serial.current }]);
        const kept = latest.current.album && (await saveToPhotos([done.uri], t("app.name"), t("pi.stamp.name")));
        if (!kept) setLoose(true);
        // Once is enough: from then on people know where the photos go.
        if (!told.current && latest.current.album) toast(kept ? t("pi.out.album.done", { count: 1 }) : t("pi.out.album.no"), { tone: kept ? "success" : "warning" });
        told.current = true;
      } catch (e) {
        toastError(t, e);
      } finally {
        setWaiting((n) => n - 1);
      }
    });
  };
  const leave = () => {
    if (!loose || taken.length === 0) return goBack();
    ask(t("pi.stamp.leave", { count: taken.length }), undefined, [
      { text: t("pi.stamp.drop"), style: "destructive", onPress: goBack },
      { text: t("pi.out.album.save"), onPress: () => void toAlbum(app, taken.map((p) => p.uri), t("pi.stamp.name")).then((ok) => ok && goBack()) },
    ]);
  };
  const back = looking ? () => setLooking(false) : given.length > 0 && !photo ? () => setGiven([]) : given.length === 0 && loose ? leave : null;
  useBack(back);

  if (given.length > 0) return <Existing photos={given} onPhotos={setGiven} kit={kit} onBack={back ?? goBack} />;
  if (looking)
    return (
      <Taken
        photos={taken}
        album={album}
        onAlbum={setAlbum}
        onBack={() => setLooking(false)}
        onDrop={(id) => {
          const rest = taken.filter((p) => p.id !== id);
          setTaken(rest);
          if (rest.length === 0) {
            setLoose(false);
            setLooking(false);
          }
        }}
        onKept={() => setLoose(false)}
      />
    );
  const last = taken[taken.length - 1];
  return (
    <>
      <ToolCamera
        title={t("tool2.stamp_camera")}
        name="stamp.cam"
        art="stamp_camera"
        overlay={(box) => {
          const l = layer.value;
          if (!l) return null;
          const k = box.width / LAYER.width;
          return (
            <Press accessibilityRole="button" accessibilityLabel={t("pi.stamp.edit")} onPress={() => setSheet(true)} ripple={false} style={{ position: "absolute", left: l.x * k, top: l.y * k, width: l.width * k, height: l.height * k }}>
              <Image source={{ uri: l.uri }} contentFit="fill" transition={0} style={{ width: "100%", height: "100%" }} />
            </Press>
          );
        }}
        stripHeight={CHIPS_H + DESIGN_STRIP_H}
        strip={
          <View>
            <View style={{ height: CHIPS_H, flexDirection: "row", gap: 8, paddingHorizontal: 16 + side, alignItems: "center" }}>
              <DarkChip icon="edit" label={t("pi.stamp.edit")} onPress={() => setSheet(true)} />
              {kit.placed ? <DarkChip icon="location" selected={kit.gps} label={t(placeWord(kit.gps, kit.position))} onPress={() => kit.setGps(!kit.gps)} /> : null}
            </View>
            <View style={{ height: DESIGN_STRIP_H }}>
              <DesignStrip value={kit.design} onChange={kit.setDesign} lang={kit.lang} dark />
            </View>
          </View>
        }
        left={{ icon: "photos", label: t("pi.stamp.existing"), onPress: () => void pick(), busy }}
        right={taken.length + waiting > 0 ? { icon: "photo", label: t("pi.stamp.taken"), count: taken.length + waiting, thumb: last?.thumbUri ?? last?.uri ?? null, busy: taken.length === 0, onPress: () => setLooking(true) } : undefined}
        onShot={shot}
        onBack={leave}
      />
      <ThemeContext.Provider value={DARK_THEME}>
        <StampSheet visible={sheet} kit={kit} live preview={layer.value?.uri ?? null} onClose={() => setSheet(false)} />
      </ThemeContext.Provider>
    </>
  );
}

/** What was taken just now. */
function Taken({ photos, album, onAlbum, onBack, onDrop, onKept }: { photos: readonly Kept[]; album: boolean; onAlbum: (v: boolean) => void; onBack: () => void; onDrop: (id: number) => void; onKept: () => void }) {
  const app = useApp();
  const { t } = app;
  const job = useJob();
  const [at, setAt] = useState(photos.length - 1);
  const now = Math.min(at, photos.length - 1);
  const title = t("pi.stamp.name");
  const act = (name: string, fn: (signal: AbortSignal) => Promise<unknown>) => () =>
    void job.run(name, async (signal) => {
      try {
        await fn(signal);
      } catch (e) {
        toastError(t, e, title);
      }
    });
  return (
    <Studio
      title={t("pi.stamp.taken")}
      subtitle={t("pi.stamp.count", { count: photos.length })}
      onBack={onBack}
      stage={(box) => <SheetPager pages={photos} at={now} onAt={setAt} width={box.width} height={box.height} />}
      float={photos.length > 1 ? <StagePill text={`${now + 1} / ${photos.length}`} /> : null}
      optionsHeight={64}
      options={
        <View style={{ paddingHorizontal: 4 }}>
          <ToggleRow title={t("pi.stamp.album")} value={album} onChange={onAlbum} />
        </View>
      }
      side={[
        { icon: "photos", label: t("pi.out.album"), busy: job.running === "album", disabled: job.running !== null, onPress: act("album", async () => (await toAlbum(app, photos.map((p) => p.uri), title)) && onKept()) },
        { icon: "share", label: t("common.share"), disabled: job.running !== null, onPress: act("share", () => sharePictures(app, title, photos)) },
        {
          icon: "trash",
          label: t("common.delete"),
          disabled: job.running !== null,
          onPress: () => {
            const p = photos[now];
            if (p) onDrop(p.id);
          },
        },
      ]}
      main={{
        title: t("pi.save.doc"),
        icon: "importFile",
        busy: job.running === "doc",
        disabled: job.running !== null,
        onPress: act("doc", async (signal) => {
          await keepAndOpen(app, { title, type: "other", pages: photos, source: "camera" }, signal);
          onKept();
        }),
      }}
    />
  );
}

/** Photos from the album: each keeps its own time. */
function Existing({ photos, onPhotos, kit, onBack }: { photos: Given[]; onPhotos: (p: Given[]) => void; kit: ReturnType<typeof useStampKit>; onBack: () => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const job = useJob();
  const [at, setAt] = useState(0);
  const [sheet, setSheet] = useState(false);
  const opened = useRef(localTime(new Date()));
  const now = photos[Math.min(at, photos.length - 1)] as Given;
  const call = (p: Given) => ({
    uri: p.uri,
    options: { ...kit.options(p.own ?? p.takenAt ?? opened.current, false), ...withPlace(kit, p) },
    ...(p.own ? { remark: t("pi.stamp.remark.own") } : p.takenAt ? {} : { remark: t("pi.stamp.remark.none") }),
  });
  const key = JSON.stringify(call(now));
  const shown = useRender((signal) => engine.call("photo.stamp", { ...call(now), maxSide: 1500, quality: 0.88 }, { signal }), [key], 80);
  useEffect(() => {
    if (shown.error) toastError(t, shown.error);
  }, [shown.error]);
  const [seen, setSeen] = useState<Record<number, EnginePicture>>({});
  useEffect(() => {
    if (shown.value && !shown.busy) setSeen((s) => ({ ...s, [at]: shown.value! }));
  }, [shown.value, shown.busy]);
  const title = t("pi.stamp.name");
  const all = async (signal: AbortSignal) => {
    const out: EnginePicture[] = [];
    for (const p of photos) out.push(await engine.call("photo.stamp", call(p), { signal }));
    return out;
  };
  const act = (name: string, fn: (pages: EnginePicture[], signal: AbortSignal) => Promise<unknown>) => () =>
    void job.run(name, async (signal) => {
      try {
        const pages = await all(signal);
        if (!signal.aborted) await fn(pages, signal);
      } catch (e) {
        if (!signal.aborted) toastError(t, e, title);
      }
    });
  const set = (own: string | null) => onPhotos(photos.map((p) => (p === now ? { ...p, own } : p)));
  const time = now.own ?? now.takenAt;
  const [day, clock] = [time?.slice(0, 10), time?.slice(11, 16)];
  return (
    <>
      <Studio
        title={t("tool2.stamp_camera")}
        subtitle={time ? i18n.date(time.slice(0, 10), "long") + ` ${clock}` : t("pi.stamp.noTime")}
        onBack={onBack}
        busy={shown.busy}
        stage={(box) => <SheetPager pages={photos.map((p, i) => seen[i] ?? p)} at={at} onAt={setAt} width={box.width} height={box.height} />}
        float={photos.length > 1 ? <StagePill text={`${at + 1} / ${photos.length}`} /> : null}
        optionsHeight={DESIGN_STRIP_H + 10}
        options={<DesignStrip value={kit.design} onChange={kit.setDesign} lang={kit.lang} />}
        side={[
          { icon: "edit", label: t("pi.stamp.content"), onPress: () => setSheet(true) },
          { icon: "share", label: t("common.share"), busy: job.running === "share", disabled: job.running !== null, onPress: act("share", (p) => sharePictures(app, title, p)) },
          { icon: "importFile", label: t("pi.out.doc"), busy: job.running === "doc", disabled: job.running !== null, onPress: act("doc", (p) => keepAndStay(app, { title, type: "other", pages: p, source: "photos" })) },
        ]}
        main={{ title: t("pi.out.album.save"), icon: "download", busy: job.running === "album", disabled: job.running !== null, onPress: act("album", (p) => toAlbum(app, p.map((x) => x.uri), title)) }}
      />
      <StampSheet
        visible={sheet}
        kit={kit}
        live={false}
        onClose={() => setSheet(false)}
        time={
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 3 }}>
                <SlotForm key={`${at}d`} slots={[{ key: "day", kind: "date", label: { en: t("pi.stamp.day"), "zh-Hant": t("pi.stamp.day"), "zh-Hans": t("pi.stamp.day") } }]} values={{ day }} lang={kit.lang} onChange={(v) => set(v.day ? `${String(v.day)}T${clock ?? "12:00"}:00` : null)} />
              </View>
              <View style={{ flex: 2 }}>
                <Clock key={`${at}c`} value={clock ?? ""} onChange={(v) => set(`${day ?? opened.current.slice(0, 10)}T${v}:00`)} />
              </View>
            </View>
            {now.own || !now.takenAt ? (
              <Txt v="footnote" color={c.textSecondary}>
                {t(now.own ? "pi.stamp.own.d" : "pi.stamp.noTime.d")}
              </Txt>
            ) : null}
          </View>
        }
      />
    </>
  );
}

/** Where the photo says it was taken, for designs that show it. */
function withPlace(kit: ReturnType<typeof useStampKit>, p: Given): { fields?: ReturnType<typeof kit.options>["fields"] } {
  if (!p.coords || (kit.design !== "stamp-coordinates" && kit.design !== "stamp-travel" && kit.design !== "stamp-frame")) return {};
  const o = kit.options(p.own ?? p.takenAt ?? "", false);
  return { fields: { ...o.fields, coords: p.coords, ...(p.altitude && kit.design !== "stamp-frame" ? { altitude: Math.round(p.altitude) } : {}) } };
}

function Clock({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useApp();
  const [text, setText] = useState(value);
  return (
    <TextField
      label={t("pi.stamp.time")}
      value={text}
      placeholder="09:30"
      keyboardType="numbers-and-punctuation"
      error={text === "" || readClock(text) ? null : "09:30"}
      onChangeText={(v) => {
        setText(v);
        const c = readClock(v);
        if (c && c !== value) onChange(c);
      }}
    />
  );
}
