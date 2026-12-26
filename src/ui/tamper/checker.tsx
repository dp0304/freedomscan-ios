/**
 * P 圖檢測: the page with numbered places, a verdict that promises nothing, a card for each place, and
 * what to do with it: have it explained, or pass the marked page on.
 */
import * as Haptics from "expo-haptics";
import { useCallback, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { notesOf, numbered, spotAt, strongest, type PageReport, type Spot } from "../../lib/tamper/report.ts";
import { docs, type PageState } from "../../native/docs.ts";
import { engine } from "../../native/engine/index.ts";
import { sharePictures, type OutPicture } from "../../native/picture-out.ts";
import { useApp } from "../../state/app.tsx";
import { usePageUri, type OpenDocument } from "../../state/docs.ts";
import { HueTile } from "../art.tsx";
import { useColumn } from "../column.tsx";
import { toastError } from "../errors.ts";
import { Button, Txt } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { openTool } from "../navigate.ts";
import { StagePill } from "../pictures/studio.tsx";
import { BusyOverlay, ProgressBar } from "../progress.tsx";
import { MAIN_WAY, WAY, Ways } from "../read/panel.tsx";
import { maySend } from "../sensitive.ts";
import { pageInset, radius, useTheme } from "../theme.ts";
import { ZoomPager, ZoomPaper } from "../zoom.tsx";
import { ExplainSheet, useExplanation } from "./explain.tsx";
import { FileSheet, Findings, reasonOf, SpotSheet, useNoteText, wordsOf, type Shown } from "./findings.tsx";
import { ScanLight, SpotOverlay } from "./spots.tsx";
import { useChecks } from "./use-checks.ts";

const PAD = { top: 14, bottom: 16, left: 16, right: 16 };

export function Checker({ open, first }: { open: OpenDocument; first?: string }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { side, width } = useColumn();
  const { doc, state } = open;
  const { pages } = state;
  const [at, setAt] = useState(() => Math.max(0, pages.findIndex((p) => p.key === first)));
  const index = Math.min(at, pages.length - 1);
  const page = pages[index]!;
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const checks = useChecks(open, index);
  const { reports, working } = checks;

  const spots = useMemo(() => numbered([...reports.values()], pages.map((p) => p.key)), [reports, pages]);
  const known = useMemo(() => pages.flatMap((p) => reports.get(p.key) ?? []), [reports, pages]);
  const notes = useMemo(() => notesOf(known), [known]);
  const level = spots.length > 0 ? strongest(known.map((r) => r.level)) : "none";
  const shown: Shown = { docId: doc.id, page: (key) => pages.find((p) => p.key === key), report: (key) => reports.get(key) };

  const [picked, setPicked] = useState<number | null>(null);
  const here = spots.filter((s) => s.key === page.key);
  // The first place is chosen by itself: its card is the one that shows.
  const chosen = spots.find((s) => s.n === picked)?.n ?? spots[0]?.n ?? null;
  const [detail, setDetail] = useState<number | null>(null);
  const [heat, setHeat] = useState(false);
  const [filing, setFiling] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const by = useExplanation(open, spots, notes, level, index, shown);
  const opened = spots.find((s) => s.n === detail) ?? null;

  const choose = (n: number) => {
    setPicked(n);
    const s = spots.find((x) => x.n === n);
    const to = s ? pages.findIndex((p) => p.key === s.key) : -1;
    if (to >= 0) setAt(to);
  };
  const turnTo = (i: number) => {
    setAt(i);
    const s = spots.find((x) => x.key === pages[i]?.key);
    if (s && spots.find((x) => x.n === chosen)?.key !== s.key) setPicked(s.n);
  };
  const tapped = useCallback(
    (key: string, x: number, y: number, aspect: number) => {
      const s = spotAt(spots.filter((q) => q.key === key), x, y, aspect);
      if (!s) return;
      void Haptics.selectionAsync().catch(() => undefined);
      setPicked(s.n);
    },
    [spots],
  );

  // To pass on --------------------------------------------------------------------------------------
  const note = useNoteText();
  const stopper = useRef<AbortController | null>(null);
  const [sharing, setSharing] = useState<number | null>(null);
  const headline = titleOf(spots, t);
  const share = async () => {
    if (!(await maySend(t, [doc]))) return;
    const stop = new AbortController();
    stopper.current = stop;
    const marked = pages.filter((p) => spots.some((s) => s.key === p.key));
    setSharing(0);
    try {
      const out: OutPicture[] = [];
      for (const p of marked) {
        const uri = reports.get(p.key)?.shown?.uri ?? (await docs.ensurePageImage(doc.id, p.key)).uri;
        const mine = spots.filter((s) => s.key === p.key);
        out.push(
          await engine.call(
            "tamper.picture",
            {
              uri,
              spots: mine.map((s) => ({ n: s.n, box: s.box, strong: s.strong, ...(s.twin ? { twin: s.twin } : {}) })),
              title: headline,
              rows: [
                ...mine.map((s) => ({ n: s.n, strong: s.strong, text: s.why.map((w) => t(`tm.r.${w}`)).join(t("fi.and")), ...(wordsOf(s) ? { more: wordsOf(s) } : {}) })),
                ...(out.length === 0 && notes.length > 0 ? [{ text: t("tm.file"), more: notes.map((n) => note(n).title).join(t("fi.and")) }] : []),
              ],
              foot: [t("tm.found.d"), t("tm.share.foot", { app: t("app.name"), date: i18n.date(new Date(), "medium") })],
            },
            { signal: stop.signal },
          ),
        );
        if (stop.signal.aborted) return;
        setSharing(out.length / marked.length);
      }
      await sharePictures(app, t("tm.share.name", { title: doc.title }), out);
    } catch (e) {
      if (!stop.signal.aborted) toastError(t, e);
    } finally {
      setSharing(null);
    }
  };

  const total = pages.length;
  const done = reports.size + checks.failed.size;
  const waiting = working !== null;
  const lost = notes.some((n) => n.code === "traces_lost");
  const strong = spots.filter((s) => s.strong).length;
  const more = strong > 0 ? spots.length - strong : 0;
  const under =
    spots.length > 0
      ? more > 0
        ? t("tm.more", { count: more })
        : t("tm.found.d")
      : t(lost ? "tm.lost.d" : "tm.none.d");
  const sub = [total > 1 ? t("common.pageOf", { page: index + 1, total }) : null, doc.title].filter(Boolean).join(" · ");
  const hot = reports.get(page.key)?.heat ?? null;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={t("tool2.tamper")} subtitle={sub} />
      <View style={{ flex: 1 }} onLayout={(e) => setRoom({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
        {room.w > 0 ? (
          <ZoomPager
            items={pages}
            index={index}
            onIndex={turnTo}
            width={room.w}
            height={room.h}
            render={(p, i, on) => (
              <CheckedPage
                docId={doc.id}
                page={p}
                report={reports.get(p.key)}
                working={working === p.key}
                spots={spots.filter((s) => s.key === p.key)}
                chosen={chosen}
                heat={heat}
                active={on.active}
                onZoomed={on.onZoomed}
                onTap={(x, y, aspect) => tapped(p.key, x, y, aspect)}
                width={room.w}
                height={room.h}
                label={[t("common.pageOf", { page: i + 1, total }), ...spots.filter((s) => s.key === p.key).map((s) => t("tm.spot", { n: s.n, why: reasonOf(s, t) }))].join(", ")}
              />
            )}
          />
        ) : null}
        {hot && here.length > 0 ? (
          <View pointerEvents="box-none" style={{ position: "absolute", left: 14, right: 14, bottom: 12, alignItems: "flex-end" }}>
            <StagePill icon={heat ? "eyeOff" : "eye"} text={t("tm.heat")} onPress={() => setHeat((h) => !h)} />
          </View>
        ) : null}
        {checks.failed.has(page.key) ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 12, alignItems: "center" }}>
            <StagePill icon="warning" text={t("tm.fail")} />
          </View>
        ) : null}
      </View>

      <View style={{ backgroundColor: c.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, boxShadow: scheme === "dark" ? "0 0 0 1px rgba(255,255,255,0.08)" : "0 -6px 22px -6px rgba(31,45,92,0.18)", paddingTop: 16, paddingBottom: Math.max(insets.bottom, 12) + 2, paddingHorizontal: side, gap: 14 }}>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: pageInset, minHeight: 44 }}>
          {waiting && spots.length === 0 ? <HueTile icon="search" hue="cobalt" size={44} /> : spots.length === 0 ? <HueTile icon="check" hue="emerald" size={44} /> : <HueTile icon={strong > 0 ? "warning" : "search"} hue={strong > 0 ? "coral" : "amber"} size={44} />}
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="headline">{waiting && spots.length === 0 ? (total > 1 ? t("tm.busy.of", { page: pages.findIndex((p) => p.key === working) + 1, total }) : t("tm.busy")) : headline}</Txt>
            {waiting ? (
              <View style={{ paddingVertical: 6 }}>
                <ProgressBar value={total > 1 ? done / total : null} width={Math.max(80, width - pageInset * 2 - 58 - (total > 1 ? 64 : 0))} height={5} />
              </View>
            ) : (
              <Txt v="footnote" color={c.textSecondary}>
                {checks.stopped && done < total ? `${t("tm.stopped", { done: i18n.number(done), total: i18n.number(total) })} · ${under}` : under}
              </Txt>
            )}
          </View>
          {waiting && total > 1 ? <Button kind="text" size="sm" title={t("aix.stop")} onPress={checks.stop} /> : null}
        </View>

        <Findings spots={spots} notes={waiting && spots.length === 0 ? [] : notes} shown={shown} chosen={chosen} onChoose={choose} onOpen={(n) => (choose(n), setDetail(n))} onFile={() => setFiling(true)} />

        {waiting && spots.length === 0 ? null : (
          <View style={{ paddingHorizontal: pageInset }}>
            <Ways>
              <Button
                kind="secondary"
                icon="sparkle"
                title={t(spots.length > 0 ? "tm.ai" : "tm.ai.look")}
                onPress={() => {
                  setExplaining(true);
                  if (by.connected && !by.answer && !by.busy) void by.ask();
                }}
                style={WAY}
              />
              {spots.length > 0 ? (
                <Button kind="hero" icon="share" title={t("tm.share")} loading={sharing !== null && pages.length === 1} onPress={() => void share()} style={MAIN_WAY} />
              ) : checks.failed.size > 0 || (checks.stopped && done < total) ? (
                <Button kind="hero" icon="search" title={t(checks.failed.size > 0 ? "common.retry" : "tm.go")} onPress={checks.go} style={MAIN_WAY} />
              ) : (
                <Button kind="hero" icon="search" title={t("tm.another")} onPress={() => openTool("tamper")} style={MAIN_WAY} />
              )}
            </Ways>
          </View>
        )}
      </View>

      <SpotSheet spot={opened} shown={shown} said={opened ? by.about(opened) : undefined} onClose={() => setDetail(null)} />
      <FileSheet visible={filing} notes={notes} source={known[0]?.source ?? "photo"} onClose={() => setFiling(false)} />
      <ExplainSheet
        visible={explaining}
        by={by}
        spots={spots}
        onSpot={(n) => {
          setExplaining(false);
          choose(n);
        }}
        onClose={() => setExplaining(false)}
      />
      <BusyOverlay visible={sharing !== null && pages.length > 1} art="tamper" title={t("m.common.working")} value={sharing} cancelLabel={t("common.cancel")} onCancel={() => stopper.current?.abort()} />
    </View>
  );
}

function titleOf(spots: readonly Spot[], t: ReturnType<typeof useApp>["t"]): string {
  const strong = spots.filter((s) => s.strong).length;
  return spots.length === 0 ? t("tm.none") : strong > 0 ? t("tm.likely", { count: strong }) : t("tm.look", { count: spots.length });
}

function CheckedPage({ docId, page, report, working, spots, chosen, heat, active, onZoomed, onTap, width, height, label }: { docId: string; page: PageState; report: PageReport | undefined; working: boolean; spots: readonly Spot[]; chosen: number | null; heat: boolean; active: boolean; onZoomed: (z: boolean) => void; onTap: (x: number, y: number, aspect: number) => void; width: number; height: number; label: string }) {
  const { c } = useTheme();
  // What is looked at is what is shown: the photo as it came, uncropped, while the page itself is still on its way.
  const photo = report?.shown ?? (page.pdfPage === undefined && page.photo ? { uri: docs.uri(page.photo.file), width: page.photo.width, height: page.photo.height } : null);
  const own = usePageUri(docId, photo ? undefined : page, "image");
  const thumb = usePageUri(docId, photo ? undefined : page, "thumb");
  const size = photo ?? page;
  const aspect = size.width / Math.max(1, size.height);
  return (
    <ZoomPaper
      uri={photo ? photo.uri : own}
      placeholder={photo ? null : thumb}
      aspect={aspect}
      width={width}
      height={height}
      pad={PAD}
      onTapAt={(x, y) => onTap(x, y, aspect)}
      onZoomed={active ? onZoomed : undefined}
      resetKey={active}
      seed={page.key}
      sharp={active}
      accessibilityLabel={label}
      overlay={({ w, h }, view) => (
        <>
          {working ? <ScanLight w={w} h={h} color={c.primary} /> : null}
          <SpotOverlay spots={spots} chosen={chosen} heat={heat ? (report?.heat ?? null) : null} w={w} h={h} view={view} />
        </>
      )}
    />
  );
}
