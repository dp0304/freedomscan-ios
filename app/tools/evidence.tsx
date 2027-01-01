/**
 * Photo records (電子證據): photos with time, device and place on a sheet, the fingerprint of every
 * original file, and on request a time stamp of a public server. Later a file can be checked against
 * its record. The screens promise nothing about courts or offices.
 */
import * as DocumentPicker from "expo-document-picker";
import { Image } from "expo-image";
import { router, Stack, useIsFocused } from "expo-router";
import { useMemo, useRef, useState } from "react";

import type { AppI18n } from "../../src/lib/i18n/index.ts";
import { compareFile, groupedPrint, readFingerprint, shortPrint, type EvidenceItem, type EvidenceRecord } from "../../src/lib/pictures/evidence.ts";
import { pageLang } from "../../src/lib/pictures/lang.ts";
import { fileName } from "../../src/lib/pictures/names.ts";
import { localTime } from "../../src/lib/pictures/stamp.ts";
import { STAMP_SERVERS } from "../../src/lib/pictures/tsa.ts";
import { networkAllowed } from "../../src/lib/onboarding.ts";
import { isoDate, isoDateTimeLocal } from "../../src/lib/time.ts";
import { homePaper } from "../../src/native/country.ts";
import { engine } from "../../src/native/engine/index.ts";
import { loadEvidence, saveEvidence, type SavedEvidence } from "../../src/native/evidence.ts";
import { deviceName, pickImages } from "../../src/native/platform.ts";
import { sharePictures } from "../../src/native/picture-out.ts";
import { shareFiles } from "../../src/native/share.ts";
import { requestTimeStamp } from "../../src/native/tsa.ts";
import { useWhere } from "../../src/native/where.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { usePref } from "../../src/state/prefs.ts";
import { Panel, SectionTitle } from "../../src/ui/art.tsx";
import { ask } from "../../src/ui/ask.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { DarkChip } from "../../src/ui/dark.tsx";
import { TextSheet } from "../../src/ui/edit-sheets.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Icon } from "../../src/ui/icons.tsx";
import { Button, MenuList, Sheet, TextField, Txt } from "../../src/ui/kit.tsx";
import { takeIn } from "../../src/ui/pictures/add-pictures.tsx";
import { SheetPager } from "../../src/ui/pictures/sheet-pager.tsx";
import { placeWord } from "../../src/ui/pictures/stamp-kit.tsx";
import { AddTile, FieldTile, OptionStrip, StagePill, Studio } from "../../src/ui/pictures/studio.tsx";
import { ToolCamera } from "../../src/ui/pictures/tool-camera.tsx";
import { ToolStart } from "../../src/ui/pictures/tool-start.tsx";
import { useLast } from "../../src/ui/pictures/use-last.ts";
import { useJob, useRender } from "../../src/ui/pictures/use-render.ts";
import { Press } from "../../src/ui/press.tsx";
import { Surface, View } from "../../src/ui/ground.tsx";
import { radius, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";

interface Shot extends EvidenceItem {
  id: number;
  /** Upright copy for the sheet. */
  uri: string;
  /** The file itself: this is what the fingerprint belongs to. */
  original: string;
  token: Uint8Array | null;
}
type View_ = "start" | "camera" | "edit";
interface Words {
  title: string;
  subject: string;
  note: string;
  preparedBy: string;
  reference: string;
}

const ids = (text: string): string[] => {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export default function Evidence() {
  const app = useApp();
  const { t } = app;
  const focused = useIsFocused();
  const [view, setView] = useState<View_>("start");
  const [shots, setShots] = useState<Shot[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [open, setOpen] = useState<SavedEvidence | null>(null);
  const [saved, setSaved] = usePref<string>("evidence.docs", "[]");
  const [gps, setGps] = usePref<boolean>("evidence.gps", false);
  const position = useWhere(gps && view === "camera" && focused);
  const line = useRef<Promise<void>>(Promise.resolve());
  const serial = useRef(0);

  const add = (file: { uri: string; name: string }, live: { takenAt: string; place: string | null; coords: EvidenceItem["coords"] } | null) => {
    setWaiting((n) => n + 1);
    line.current = line.current.then(async () => {
      try {
        // First the file as it is, then a copy to print: the fingerprint must belong to the original.
        const facts = await engine.call("photo.facts", { uri: file.uri, hash: true });
        const [copy] = await takeIn([{ uri: file.uri }]);
        if (!copy || !facts.sha256) return;
        const x = facts.exif;
        const shot: Shot = {
          id: ++serial.current,
          uri: copy.uri,
          original: file.uri,
          token: null,
          name: file.name,
          sha256: facts.sha256,
          bytes: facts.bytes,
          width: copy.width,
          height: copy.height,
          takenAt: live?.takenAt ?? (x?.takenAt ? `${x.takenAt}${x.offset ?? ""}` : null),
          device: live ? deviceName : [x?.make, x?.model].filter((v, i, all) => v && !(i === 0 && all[1]?.toLowerCase().startsWith(v.toLowerCase()))).join(" ") || null,
          place: live?.place ?? null,
          coords: live?.coords ?? x?.coords ?? null,
          stamp: null,
        };
        setShots((s) => (s.some((o) => o.sha256 === shot.sha256) ? s : [...s, shot]));
      } catch (e) {
        toastError(t, e, file.name);
      } finally {
        setWaiting((n) => n - 1);
      }
    });
    return line.current;
  };
  const album = async () => {
    try {
      const files = await pickImages(true);
      if (files.length === 0) return;
      setView("edit");
      files.forEach((f, i) => void add({ uri: f.uri, name: f.fileName ?? `photo-${i + 1}.jpg` }, null));
    } catch (e) {
      toastError(t, e);
    }
  };
  const leave = () => {
    if (shots.length === 0) return setView("start");
    ask(t("pi.leave"), t("pi.ev.leave.d"), [
      { text: t("pi.leave.stay"), style: "cancel" },
      { text: t("pi.leave.go"), style: "destructive", onPress: () => (setShots([]), setView("start")) },
    ]);
  };
  const back = open ? () => setOpen(null) : view === "camera" ? () => (shots.length > 0 ? setView("edit") : setView("start")) : view === "edit" ? leave : null;
  useBack(back);

  if (open) return <Record saved={open} onBack={() => setOpen(null)} />;
  if (view === "camera") {
    const last = shots[shots.length - 1];
    return (
      <ToolCamera
        title={t("tool2.evidence")}
        name="evidence.cam"
        art="evidence"
        stripHeight={52}
        strip={
          <View style={{ flexDirection: "row", justifyContent: "center" }}>
            <DarkChip icon="location" selected={gps} label={t(placeWord(gps, position))} onPress={() => setGps(!gps)} />
          </View>
        }
        left={{ icon: "photos", label: t("pi.out.album"), onPress: () => void album() }}
        right={shots.length + waiting > 0 ? { icon: "check", label: t("common.done"), count: shots.length + waiting, thumb: last?.uri ?? null, onPress: () => setView("edit") } : undefined}
        onShot={(p) => {
          const now = new Date();
          const w = position.state === "found" ? position.where : null;
          const takenAt = isoDateTimeLocal(now);
          void add({ uri: p.uri, name: `IMG_${takenAt.slice(0, 19).replace(/[-:]/g, "").replace("T", "_")}.jpg` }, { takenAt, place: w?.place || null, coords: w ? { lat: w.lat, lon: w.lon, ...(w.accuracy ? { accuracyM: Math.round(w.accuracy) } : {}) } : null });
        }}
        onBack={() => (shots.length > 0 ? setView("edit") : setView("start"))}
      />
    );
  }
  if (view === "edit")
    return (
      <Editor
        shots={shots}
        waiting={waiting}
        onShots={setShots}
        onBack={leave}
        onCamera={() => setView("camera")}
        onAlbum={() => void album()}
        onSaved={async (id) => {
          setSaved(JSON.stringify([id, ...ids(saved)].slice(0, 200)));
          const now = await loadEvidence(app, id);
          setShots([]);
          setView("start");
          setOpen(now);
        }}
      />
    );
  return <Start list={saved} onCamera={() => setView("camera")} onAlbum={() => void album()} onOpen={setOpen} />;
}

// Start ------------------------------------------------------------------------------------------

function Start({ list, onCamera, onAlbum, onOpen }: { list: string; onCamera: () => void; onAlbum: () => void; onOpen: (s: SavedEvidence) => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const records = useLibraryQuery(
    async () => {
      const out: SavedEvidence[] = [];
      for (const id of ids(list).slice(0, 60)) {
        const r = await loadEvidence(app, id).catch(() => null);
        if (r) out.push(r);
      }
      return out;
    },
    [list],
    [] as SavedEvidence[],
  );
  const check = useCheck(records);
  return (
    <ToolStart
      title={t("tool2.evidence")}
      scene="evidence"
      headline={t("pi.ev.start")}
      line={t("pi.ev.start.d")}
      main={{ icon: "camera", label: t("pi.ev.take"), onPress: onCamera }}
      ways={[
        { icon: "photos", label: t("pi.add.photos"), onPress: onAlbum },
        { icon: "checkCircle", label: t("pi.ev.check"), onPress: () => void check.start(), busy: check.busy },
      ]}
    >
      {check.result}
      {records.length > 0 ? (
        <View style={{ gap: 12 }}>
          <SectionTitle title={t("pi.ev.saved")} />
          <Panel style={{ overflow: "hidden" }}>
            {records.map((r) => (
              <Press key={r.doc.id} accessibilityRole="button" accessibilityLabel={r.record.title} onPress={() => onOpen(r)} feedback="highlight" style={{ minHeight: 68, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8 }}>
                {r.originals[0] ? <Image source={{ uri: r.originals[0] }} contentFit="cover" style={{ width: 44, height: 44, borderRadius: 8 }} /> : <Icon name="photo" size={28} color={c.textTertiary} />}
                <View style={{ flex: 1 }}>
                  <Txt v="body" lines={1} weight="500">
                    {r.record.title}
                  </Txt>
                  <Txt v="footnote" lines={2} color={c.textSecondary}>
                    {aboutRecord(r.record, i18n)}
                  </Txt>
                </View>
                <Icon name="chevron" size={18} color={c.textTertiary} />
              </Press>
            ))}
          </Panel>
        </View>
      ) : null}
      {check.sheet}
    </ToolStart>
  );
}

// Checking a file ----------------------------------------------------------------------------------

type Outcome = { file: string; sha256: string } & ({ kind: "same"; record: EvidenceRecord | null; item: EvidenceItem | null } | { kind: "other"; named: string | null } | { kind: "unknown" });

/** Picks a file and says whether it is the original of one of the records, or of a fingerprint from paper. */
function useCheck(records: readonly SavedEvidence[], only = false) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Outcome | null>(null);
  const [typing, setTyping] = useState(false);
  const start = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["image/*", "application/octet-stream"], copyToCacheDirectory: true });
      const f = res.canceled ? undefined : res.assets[0];
      if (!f) return;
      setBusy(true);
      const { sha256 } = await engine.call("photo.facts", { uri: f.uri, hash: true });
      if (!sha256) return;
      let named: string | null = null;
      for (const r of records) {
        const v = compareFile(r.record, { sha256, name: f.name });
        if (v.same) return setOut({ kind: "same", record: r.record, item: v.item, file: f.name, sha256 });
        if (v.named !== null) named = r.record.items[v.named]?.name ?? null;
      }
      setOut(only || named ? { kind: "other", named, file: f.name, sha256 } : { kind: "unknown", file: f.name, sha256 });
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
    }
  };
  const tone = out?.kind === "same" ? { fg: c.success, bg: c.successBg, icon: "checkCircle" as const } : out?.kind === "other" ? { fg: c.danger, bg: c.dangerBg, icon: "error" as const } : { fg: c.textSecondary, bg: c.bgSecondary, icon: "info" as const };
  const stamp = out?.kind === "same" ? out.item?.stamp : null;
  const result = out ? (
    <Surface accessibilityLiveRegion="polite" style={{ borderRadius: radius.card, backgroundColor: tone.bg, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
        <Icon name={tone.icon} size={28} color={tone.fg} filled />
        <View style={{ flex: 1, gap: 4 }}>
          <Txt v="headline">{t(`pi.ev.r.${out.kind}`)}</Txt>
          <Txt v="callout" color={c.textSecondary}>
            {out.kind === "same" ? (out.record ? t("pi.ev.r.same.d", { file: out.file, title: out.record.title }) : t("pi.ev.r.same.paper", { file: out.file })) : out.kind === "other" ? (out.named ? t("pi.ev.r.other.named", { file: out.named }) : t("pi.ev.r.other.d")) : t("pi.ev.r.unknown.d", { file: out.file })}
          </Txt>
          {stamp ? (
            <Txt v="callout" color={c.textSecondary}>
              {t("pi.ev.r.stamp", { time: here(stamp.time, i18n), who: stamp.authority })}
            </Txt>
          ) : null}
          <Txt v="caption" color={c.textTertiary} tabular style={{ letterSpacing: 0 }}>
            {shortPrint(out.sha256)}
          </Txt>
        </View>
      </View>
      {out.kind === "unknown" ? <Button kind="secondary" title={t("pi.ev.paper")} onPress={() => setTyping(true)} /> : null}
    </Surface>
  ) : null;
  const sheet = (
    <TextSheet
      visible={typing}
      title={t("pi.ev.paper")}
      initial=""
      multiline
      placeholder="1f3a 9c02 …"
      saveLabel={t("pi.ev.compare")}
      onClose={() => setTyping(false)}
      onSave={(text) => {
        const print = readFingerprint(text);
        if (!print) return toast(t("pi.ev.paper.no"), { tone: "warning" });
        if (out) setOut(print === out.sha256 ? { kind: "same", record: null, item: null, file: out.file, sha256: out.sha256 } : { kind: "other", named: null, file: out.file, sha256: out.sha256 });
      }}
    />
  );
  return { start, busy, result, sheet };
}

const utc = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
/** The signed moment on this phone's clock. */
const here = (iso: string, i18n: { date: (v: string, style: "medium") => string }): string => {
  const local = localTime(new Date(iso));
  return `${i18n.date(local.slice(0, 10), "medium")} ${local.slice(11, 16)}`;
};

/** One line about a record. Without a name of its own it is called by its date: the line doesn't say it again. */
const aboutRecord = (r: EvidenceRecord, i18n: AppI18n): string => {
  const day = i18n.date(r.preparedAt.slice(0, 10), "medium");
  return [r.title.includes(day) ? null : day, i18n.t("pi.stamp.count", { count: r.items.length }), r.items.some((i) => i.stamp) ? i18n.t("pi.ev.stamped") : null].filter(Boolean).join(" · ");
};

// Record -------------------------------------------------------------------------------------------

function Record({ saved, onBack }: { saved: SavedEvidence; onBack: () => void }) {
  const { t, i18n } = useApp();
  const { c, shadow } = useTheme();
  const { record, originals, tokens, doc } = saved;
  const openDoc = () => router.push({ pathname: "/document/[id]", params: { id: doc.id } });
  const check = useCheck([saved], true);
  const [detail, setDetail] = useState<number | null>(null);
  const at = useLast(detail);
  const item = at === null ? null : (record.items[at] ?? null);
  const base = (i: number) => fileName((record.items[i]?.name ?? "photo").replace(/\.\w+$/, ""));
  const share = async (what: "original" | "token", i: number) => {
    const uri = what === "original" ? originals[i] : tokens[i];
    if (!uri) return;
    const ext = /\.(\w+)$/.exec(what === "original" ? (record.items[i]?.name ?? uri) : ".tsr")?.[1] ?? "jpg";
    await shareFiles([{ uri, name: `${base(i)}.${ext}`, mime: what === "original" ? "application/octet-stream" : "application/timestamp-reply" }]).catch((e: unknown) => toastError(t, e));
  };
  return (
    <ToolScreen
      title={record.title}
      subtitle={`${i18n.date(record.preparedAt.slice(0, 10), "long")} · ${t("pi.stamp.count", { count: record.items.length })}`}
      onBack={onBack}
      bar={<Button kind="hero" icon="checkCircle" title={t("pi.ev.checkOne")} loading={check.busy} onPress={() => void check.start()} />}
    >
      {check.result}
      {saved.sheet ? (
        <Press ground="surface" accessibilityRole="button" accessibilityLabel={t("pi.ev.open")} onPress={openDoc} style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, flexDirection: "row", alignItems: "center", gap: 16, padding: 14, overflow: "hidden" }}>
          <Image source={{ uri: saved.sheet }} contentFit="contain" style={{ width: 78, height: 110, borderRadius: 4, borderWidth: 1, borderColor: c.border }} />
          <View style={{ flex: 1, gap: 4 }}>
            <Txt v="headline">{t("pi.ev.sheet")}</Txt>
            <Txt v="footnote" color={c.textSecondary}>
              {[record.subject, record.reference, record.preparedBy].filter(Boolean).join(" · ") || t("pi.ev.sheet.d")}
            </Txt>
          </View>
          <Icon name="chevron" size={18} color={c.textTertiary} />
        </Press>
      ) : null}
      <Panel style={{ overflow: "hidden" }}>
        {record.items.map((x, i) => (
          <Press key={x.sha256} accessibilityRole="button" accessibilityLabel={`${x.name}, ${x.stamp ? t("pi.ev.stamped") : ""}`} onPress={() => setDetail(i)} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 14 }}>
            {originals[i] ? <Image source={{ uri: originals[i] as string }} contentFit="cover" style={{ width: 64, height: 64, borderRadius: 10 }} /> : <Icon name="photo" size={32} color={c.textTertiary} />}
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="body" lines={1} weight="600">
                {x.name}
              </Txt>
              <Txt v="footnote" lines={1} color={c.textSecondary} tabular>
                {t("pi.ev.print", { print: shortPrint(x.sha256) })}
              </Txt>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <Icon name="clock" size={14} color={x.stamp ? c.success : c.textTertiary} />
                <Txt v="footnote" lines={1} color={c.textSecondary} tabular style={{ flex: 1 }}>
                  {x.stamp ? t("pi.ev.stampedAt", { time: here(x.stamp.time, i18n) }) : t("pi.ev.noStamp")}
                </Txt>
              </View>
            </View>
            <Icon name="chevron" size={18} color={c.textTertiary} />
          </Press>
        ))}
      </Panel>
      <Txt v="footnote" color={c.textTertiary} center style={{ paddingHorizontal: 12 }}>
        {t("pi.ev.law")}
      </Txt>
      <Sheet visible={detail !== null} onClose={() => setDetail(null)} title={item?.name ?? ""} closeLabel={t("common.close")}>
        {item && at !== null ? (
          <>
            <View style={{ borderRadius: radius.md, backgroundColor: c.bgSecondary, padding: 14, gap: 6 }}>
              <Txt v="subhead" color={c.textSecondary}>
                SHA-256
              </Txt>
              <Txt v="callout" selectable tabular>
                {groupedPrint(item.sha256)}
              </Txt>
              {item.stamp ? (
                <>
                  <Txt v="subhead" color={c.textSecondary} style={{ marginTop: 8 }}>
                    {t("pi.ev.stamp")}
                  </Txt>
                  <Txt v="callout" selectable tabular>
                    {`${utc(item.stamp.time)}\n${item.stamp.authority} · ${item.stamp.serial}`}
                  </Txt>
                </>
              ) : null}
            </View>
            <MenuList
              items={[
                ...(originals[at] ? [{ icon: "share" as const, label: t("pi.ev.shareOriginal"), onPress: () => (setDetail(null), setTimeout(() => void share("original", at), 330)) }] : []),
                ...(tokens[at] ? [{ icon: "clock" as const, label: t("pi.ev.shareToken"), onPress: () => (setDetail(null), setTimeout(() => void share("token", at), 330)) }] : []),
              ]}
            />
          </>
        ) : null}
      </Sheet>
    </ToolScreen>
  );
}

// Making one -----------------------------------------------------------------------------------------

type Tab = "photos" | "words" | "stamp";
const EMPTY: Words = { title: "", subject: "", note: "", preparedBy: "", reference: "" };

function Editor({ shots, waiting, onShots, onBack, onCamera, onAlbum, onSaved }: { shots: Shot[]; waiting: number; onShots: (s: Shot[]) => void; onBack: () => void; onCamera: () => void; onAlbum: () => void; onSaved: (id: string) => Promise<void> }) {
  const app = useApp();
  const { t, locale, i18n, settings } = app;
  const { c } = useTheme();
  const { side } = useColumn();
  const job = useJob();
  const [tab, setTab] = useState<Tab>("photos");
  const [at, setAt] = useState(0);
  const [by, setBy] = usePref<string>("evidence.by", "");
  const [words, setWords] = useState<Words>({ ...EMPTY, preparedBy: by });
  const [sheet, setSheet] = useState<null | "words" | "server" | "own">(null);
  const [server, setServer] = usePref<string>("evidence.server", STAMP_SERVERS[0].url);
  const [picked, setPicked] = useState<number | null>(null);
  const pickedName = useLast(picked === null ? null : (shots[picked]?.name ?? null));
  const started = useRef(isoDateTimeLocal(new Date()));
  const online = networkAllowed(settings.onboarding);
  const host = STAMP_SERVERS.find((s) => s.url === server)?.name ?? server.replace(/^https:\/\//, "").split("/")[0] ?? server;
  const title = words.title.trim() || (words.subject.trim() ? words.subject.trim() : t("pi.ev.name", { date: i18n.date(isoDate(new Date()), "medium") }));
  const input = useMemo(
    () => ({
      preparedAt: started.current,
      ...(words.title.trim() ? { title: words.title.trim() } : {}),
      ...(words.subject.trim() ? { subject: words.subject.trim() } : {}),
      ...(words.note.trim() ? { note: words.note.trim() } : {}),
      ...(words.preparedBy.trim() ? { preparedBy: words.preparedBy.trim() } : {}),
      ...(words.reference.trim() ? { reference: words.reference.trim() } : {}),
      photos: shots.map((s) => ({
        uri: s.uri,
        width: s.width,
        height: s.height,
        sha256: s.sha256,
        bytes: s.bytes,
        fileName: s.name,
        ...(s.takenAt ? { capturedAt: s.takenAt } : {}),
        ...(s.device ? { device: s.device } : {}),
        ...(s.place ? { place: s.place } : {}),
        ...(s.coords ? { coords: s.coords } : {}),
        ...(s.stamp ? { timestamp: { authority: s.stamp.authority, time: s.stamp.time, serial: s.stamp.serial, policy: s.stamp.policy } } : {}),
      })),
    }),
    [shots, words],
  );
  const options = { lang: pageLang(locale), paper: homePaper() };
  const pages = useRender(shots.length > 0 ? (signal) => engine.call("compose.evidence", { input, options: { ...options, dpi: 120 }, quality: 0.85 }, { signal }) : null, [input], 120);
  const stamped = shots.filter((s) => s.stamp).length;

  const stampAll = () =>
    ask(t("pi.ev.ask", { who: host }), t("pi.ev.ask.d"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("pi.ev.send"),
        onPress: () =>
          void job.run("stamp", async (signal) => {
            let next = shots;
            try {
              for (const s of shots) {
                if (s.stamp || signal.aborted) continue;
                const r = await requestTimeStamp(server, s.sha256, signal);
                next = next.map((x) => (x.id === s.id ? { ...x, token: r.token, stamp: { authority: r.stamp.signer && !STAMP_SERVERS.some((k) => k.url === server) ? r.stamp.signer : host, server, time: r.stamp.time, serial: r.stamp.serial, policy: r.stamp.policy } } : x));
                onShots(next);
                // Sectigo asks for a pause between questions.
                if (/sectigo/i.test(server) && next.some((x) => !x.stamp)) await new Promise((done) => setTimeout(done, 15_000));
              }
            } catch {
              if (!signal.aborted) toast(t("pi.ev.stamp.no", { who: host }), { tone: "warning" });
            }
          }),
      },
    ]);
  const share = () =>
    void job.run("share", async (signal) => {
      try {
        await sharePictures(app, title, await engine.call("compose.evidence", { input, options }, { signal }), "pdf", signal);
      } catch (e) {
        if (!signal.aborted) toastError(t, e, title);
      }
    });
  const save = () =>
    void job.run("save", async (signal) => {
      try {
        const sheets = await engine.call("compose.evidence", { input, options }, { signal });
        const record: EvidenceRecord = { v: 1, title, subject: words.subject.trim(), note: words.note.trim(), preparedBy: words.preparedBy.trim(), reference: words.reference.trim(), preparedAt: started.current, items: shots.map(({ id: _id, uri: _uri, original: _o, token: _t, ...item }) => item) };
        const { id, destination } = await saveEvidence(app, record, sheets, shots.map((s) => ({ original: s.original, token: s.token })));
        toast(t("status.savedTo", { path: destination }), { tone: "success" });
        await onSaved(id);
      } catch (e) {
        if (!signal.aborted) toastError(t, e, title);
      }
    });

  return (
    <>
      <Studio<Tab>
        title={t("tool2.evidence")}
        subtitle={title}
        onTitle={() => setSheet("words")}
        titleHint={t("pi.ev.words")}
        busy={pages.busy || waiting > 0}
        onBack={onBack}
        stage={(box) => <SheetPager pages={pages.value ?? []} at={Math.min(at, Math.max(0, (pages.value?.length ?? 1) - 1))} onAt={setAt} width={box.width} height={box.height} />}
        wait={shots.length > 0 && pages}
        float={(pages.value?.length ?? 0) > 1 ? <StagePill text={`${at + 1} / ${pages.value?.length}`} /> : null}
        tabs={[
          { id: "photos", icon: "photos", label: t("pi.ev.photos") },
          { id: "words", icon: "edit", label: t("pi.ev.words"), dot: Object.values(words).some((w) => w.trim() !== "") },
          ...(online ? [{ id: "stamp" as const, icon: "clock" as const, label: t("pi.ev.stamp"), dot: stamped > 0 }] : []),
        ]}
        tab={tab}
        onTab={setTab}
        options={
          tab === "photos" ? (
            <OptionStrip>
              {shots.map((s, i) => (
                <Press key={s.id} accessibilityRole="button" accessibilityLabel={t("pi.collage.picture", { n: i + 1 })} onPress={() => setPicked(i)} ripple={false} scaleOnAndroid style={{ width: 76, height: 84, borderRadius: radius.md, overflow: "hidden", backgroundColor: c.bgSecondary }}>
                  <Image source={{ uri: s.uri }} cachePolicy="memory" contentFit="cover" style={{ width: 76, height: 84 }} />
                  {s.stamp ? (
                    <View style={{ position: "absolute", right: 5, bottom: 5, width: 22, height: 22, borderRadius: 11, backgroundColor: c.success, alignItems: "center", justifyContent: "center" }}>
                      <Icon name="clock" size={14} color="#FFFFFF" />
                    </View>
                  ) : null}
                </Press>
              ))}
              <AddTile icon="camera" label={t("pi.add.camera")} onPress={onCamera} />
              <AddTile icon="photos" label={t("pi.add.photos")} onPress={onAlbum} />
            </OptionStrip>
          ) : tab === "words" ? (
            <OptionStrip>
              {(["subject", "preparedBy", "reference", "note"] as const).map((k) => (
                <FieldTile key={k} label={t(`pi.ev.f.${k}`)} value={words[k]} empty={t("pi.form.empty")} onPress={() => setSheet("words")} />
              ))}
            </OptionStrip>
          ) : (
            <View style={{ paddingHorizontal: 16 + side, gap: 10 }}>
              <Txt v="footnote" color={c.textSecondary} lines={2}>
                {stamped === shots.length && stamped > 0 ? t("pi.ev.stamp.done", { count: stamped, who: host }) : t("pi.ev.stamp.d")}
              </Txt>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                {stamped < shots.length || shots.length === 0 ? <Button kind="tonal" size="md" icon="clock" title={t("pi.ev.stamp.get")} loading={job.running === "stamp"} disabled={shots.length === 0 || job.running !== null || waiting > 0} onPress={stampAll} style={{ flex: 1 }} /> : <View style={{ flex: 1 }} />}
                <Press accessibilityRole="button" accessibilityLabel={`${t("pi.ev.server")}, ${host}`} onPress={() => setSheet("server")} style={{ minHeight: 48, maxWidth: 170, borderRadius: radius.md, backgroundColor: c.bgSecondary, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, overflow: "hidden" }}>
                  <Txt v="subhead" lines={1} style={{ flexShrink: 1 }}>
                    {host}
                  </Txt>
                  <Icon name="chevronDown" size={16} color={c.textSecondary} />
                </Press>
              </View>
            </View>
          )
        }
        side={[{ icon: "share", label: t("common.share"), busy: job.running === "share", disabled: job.running !== null || shots.length === 0, onPress: share }]}
        main={{ title: t("pi.ev.save"), icon: "importFile", busy: job.running === "save", disabled: shots.length === 0 || waiting > 0 || job.running !== null, onPress: save }}
      />
      <Stack.Screen options={{ headerShown: false }} />
      <Sheet visible={sheet === "words"} onClose={() => setSheet(null)} title={t("pi.ev.words")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={() => (setSheet(null), setBy(words.preparedBy.trim()))} />}>
        <TextField label={t("pi.ev.f.subject")} value={words.subject} onChangeText={(v) => setWords({ ...words, subject: v })} placeholder={t("pi.form.eg", { value: t("pi.ev.f.subject.eg") })} />
        <TextField label={t("pi.ev.f.preparedBy")} value={words.preparedBy} onChangeText={(v) => setWords({ ...words, preparedBy: v })} />
        <TextField label={t("pi.ev.f.reference")} value={words.reference} onChangeText={(v) => setWords({ ...words, reference: v })} placeholder={t("pi.form.eg", { value: t("pi.ev.f.reference.eg") })} />
        <TextField label={t("pi.ev.f.note")} value={words.note} onChangeText={(v) => setWords({ ...words, note: v })} multiline />
        <TextField label={t("pi.ev.f.title")} value={words.title} onChangeText={(v) => setWords({ ...words, title: v })} placeholder={t("tool2.evidence")} />
      </Sheet>
      <Sheet visible={sheet === "server"} onClose={() => setSheet(null)} title={t("pi.ev.server")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            ...STAMP_SERVERS.map((s) => ({ icon: (s.url === server ? "check" : "cloud") as "check" | "cloud", label: s.name, value: s.url.replace(/^https:\/\//, ""), onPress: () => (setServer(s.url), setSheet(null)) })),
            { icon: "edit" as const, label: t("pi.ev.server.own"), onPress: () => (setSheet(null), setTimeout(() => setSheet("own"), 330)) },
          ]}
        />
      </Sheet>
      <TextSheet
        visible={sheet === "own"}
        title={t("pi.ev.server.own")}
        initial={STAMP_SERVERS.some((s) => s.url === server) ? "https://" : server}
        keyboardType="url"
        helper={t("pi.ev.server.d")}
        onClose={() => setSheet(null)}
        onSave={(v) => (/^https:\/\/[^\s/]+\.[^\s]+$/i.test(v.trim()) ? setServer(v.trim()) : toast(t("pi.ev.server.no"), { tone: "warning" }))}
      />
      <Sheet visible={picked !== null} onClose={() => setPicked(null)} title={pickedName ?? ""} closeLabel={t("common.close")}>
        <MenuList
          items={[
            ...(picked ? [{ icon: "left" as const, label: t("pi.earlier"), onPress: () => (onShots(swap(shots, picked, picked - 1)), setPicked(null)) }] : []),
            { icon: "trash" as const, label: t("common.delete"), danger: true, onPress: () => (onShots(shots.filter((_, i) => i !== picked)), setPicked(null)) },
          ]}
        />
      </Sheet>
    </>
  );
}

function swap<T>(list: readonly T[], a: number, b: number): T[] {
  const out = [...list];
  [out[a], out[b]] = [out[b] as T, out[a] as T];
  return out;
}

