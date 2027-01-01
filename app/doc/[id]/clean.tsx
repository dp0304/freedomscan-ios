/**
 * Handwriting off a saved document (去除手寫): pens, red marks, pencil and stamps one by one, the brush
 * for what is left, all pages with one choice. The pages with the writing stay as an older version.
 */
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { Image } from "expo-image";
import type { PageState } from "../../../src/lib/library/pages.ts";
import { paintOf } from "../../../src/lib/look-layers.ts";
import type { NormStroke } from "../../../src/lib/pipeline/plan.ts";
import { DEFAULT_CHOICE, INK_KINDS, type InkChoice, type InkKind } from "../../../src/lib/pictures/ink-kinds.ts";
import { cleanedPages, writtenPages, writtenPicture, type PageSource } from "../../../src/native/clean.ts";
import { docs } from "../../../src/native/docs.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { keepAndStay, printPictures } from "../../../src/native/picture-out.ts";
import { deviceName } from "../../../src/native/platform.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { useColumn } from "../../../src/ui/column.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Icon } from "../../../src/ui/icons.tsx";
import { EmptyState, Txt } from "../../../src/ui/kit.tsx";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { InkTile } from "../../../src/ui/pictures/ink-tile.tsx";
import { AddTile, OptionStrip, StagePill, stagePill, Studio } from "../../../src/ui/pictures/studio.tsx";
import { useJob, useRender } from "../../../src/ui/pictures/use-render.ts";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { BrushEditor } from "../../../src/ui/review/brush-editor.tsx";
import { onCamera, useTheme } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";
import { ToolScreen } from "../../../src/ui/tool.tsx";
import { ZoomPager, ZoomPaper } from "../../../src/ui/zoom.tsx";

/** Long side of what is looked at; saving takes the whole picture. */
const VIEW = 1600;

type Seen = { uri: string; before: string; width: number; height: number; found: Record<InkKind, boolean>; colorless: boolean; network: boolean };

const readChoice = (text: string): InkChoice => {
  try {
    const v = JSON.parse(text) as Partial<InkChoice>;
    return Object.fromEntries(INK_KINDS.map((k) => [k, typeof v[k] === "boolean" && k !== "black" ? v[k] : DEFAULT_CHOICE[k]])) as InkChoice;
  } catch {
    return DEFAULT_CHOICE;
  }
};

export default function Clean() {
  const { id, page: first } = useLocalSearchParams<{ id: string; page?: string }>();
  const { t } = useApp();
  const open = useDocument(id);
  const [start, setStart] = useState<{ pages: PageState[]; older: number | null } | null>(null);
  useEffect(() => {
    if (!open || start) return;
    let on = true;
    void writtenPages(id, open.state).then((s) => on && setStart(s));
    return () => {
      on = false;
    };
  }, [open, start]);
  if (open === null)
    return (
      <ToolScreen title={t("tool2.no_handwriting")}>
        <EmptyState icon="eraser" title={t("er.gone")} />
      </ToolScreen>
    );
  if (!open || !start)
    return (
      <ToolScreen title={t("tool2.no_handwriting")} busy>
        {null}
      </ToolScreen>
    );
  return <Cleaner docId={id} pages={start.pages} older={start.older} first={first} doc={open.doc} />;
}

function Cleaner({ docId, pages, older, first, doc }: { docId: string; pages: PageState[]; older: number | null; first?: string; doc: NonNullable<ReturnType<typeof useDocument>>["doc"] }) {
  const app = useApp();
  const { t } = app;
  const { c, scheme } = useTheme();
  const { side } = useColumn();
  const job = useJob();
  const [at, setAt] = useState(() => Math.max(0, pages.findIndex((p) => p.key === first)));
  const [saved, setSaved] = usePref<string>("clean.remove", "");
  /** Null: nobody has said; black pen then goes where the network tells it from print. */
  const [black, setBlack] = useState<boolean | null>(null);
  const choice = useMemo(() => ({ ...readChoice(saved), black }), [saved, black]);
  const [strokes, setStrokes] = useState<Record<string, NormStroke[]>>({});
  const [seen, setSeen] = useState<Record<string, Seen>>({});
  const [holding, setHolding] = useState(false);
  const [brush, setBrush] = useState(false);
  const [done, setDone] = useState(0);
  const sources = useRef(new Map<string, PageSource>());
  const page = pages[Math.min(at, pages.length - 1)] as PageState;
  const exam = doc.type === "exam_paper";
  useEffect(() => () => void engine.call("clean.forget", undefined).catch(() => undefined), []);

  const source = async (p: PageState, signal?: AbortSignal): Promise<PageSource> => {
    const have = sources.current.get(p.key);
    if (have) return have;
    const s = await writtenPicture(docId, p, older, signal);
    sources.current.set(p.key, s);
    return s;
  };
  const view = useRender(
    async (signal) => {
      const from = await source(page, signal);
      const r = await engine.call("clean.page", { uri: from.uri, remove: choice, strokes: strokes[page.key] ?? [], maxSide: VIEW }, { signal });
      // A signature or a black bar laid over the page stays, so it is seen here as well.
      const paint = paintOf(page, (file) => docs.uri(file));
      const dressed = async (uri: string) => (paint ? (await engine.call("layers.burn", { base: { uri, width: r.width, height: r.height }, paint }, { signal })).uri : uri);
      const shown = { ...r, uri: await dressed(r.uri), before: await dressed(r.before) };
      setSeen((s) => ({ ...s, [page.key]: shown }));
      return page.key;
    },
    [page.key, choice, strokes[page.key]],
    40,
  );
  useEffect(() => {
    if (view.error) toastError(t, view.error, doc.title);
  }, [view.error]);

  // What was found on any page so far: one choice for all of them.
  const here = seen[page.key];
  const network = Object.values(seen).some((s) => s.network);
  const found = INK_KINDS.filter((k) => (k === "black" && !network) || Object.values(seen).some((s) => s.found[k]));
  const goes = (k: InkKind): boolean => choice[k] ?? network;
  const none = here && !here.colorless && !(strokes[page.key]?.length ?? 0) && INK_KINDS.every((k) => (k === "black" && !here.network) || !here.found[k]);
  const nothing = pages.length === 1 && Boolean(none);
  const guess = black === true && !network;
  const note = !here ? null : guess ? t("pi.clean.blackNote") : here.colorless ? t("pi.clean.colorless") : none ? t("pi.clean.none") : null;
  const flip = (k: InkKind) => {
    if (k === "black") return setBlack(!goes(k));
    const { black: _b, ...rest } = choice;
    setSaved(JSON.stringify({ ...rest, [k]: !choice[k] }));
  };

  const all = (signal: AbortSignal) => {
    setDone(0);
    return cleanedPages(docId, pages, older, { remove: choice }, strokes, { signal, onPage: setDone, sources: sources.current });
  };
  const run = (name: string, fn: (signal: AbortSignal) => Promise<void>) =>
    void job.run(name, async (signal) => {
      try {
        await fn(signal);
      } catch (e) {
        if (!signal.aborted) toastError(t, e, doc.title);
      }
    });
  const save = () =>
    run("save", async (signal) => {
      const next = await all(signal);
      if (signal.aborted) return;
      await docs.replacePages(docId, next, { author: { kind: "device", device: deviceName }, label: "blank", reason: "handwriting removed" });
      app.refresh();
      toast(t("pi.clean.saved"), { tone: "success" });
      goBack();
    });
  const copy = () =>
    run("copy", async (signal) => {
      const next = await all(signal);
      if (signal.aborted) return;
      const folder = await app.library?.repo.getFolder(doc.folderId);
      await keepAndStay(app, { title: t(exam ? "pi.clean.titleBlank" : "pi.clean.titleClean", { title: doc.title }), type: doc.type, pages: next, source: "import", folder: folder ?? null, sensitive: doc.sensitivity === "sensitive" });
    });
  const print = () =>
    run("print", async (signal) => {
      const next = await all(signal);
      if (!signal.aborted) await printPictures(app, doc.title, next.map((p) => ({ ...p, thumbUri: undefined })), signal);
    });

  return (
    <>
      <Studio
        title={t("tool2.no_handwriting")}
        subtitle={doc.title}
        busy={view.busy}
        stage={(box) => (
          <ZoomPager
            items={pages}
            index={at}
            onIndex={setAt}
            width={box.width}
            height={box.height}
            render={(p, _i, more) => {
              const s = seen[p.key];
              return (
                <ZoomPaper
                  uri={s?.uri ?? (p.image ? docs.uri(p.image) : null)}
                  aspect={s ? s.width / s.height : p.width / Math.max(1, p.height)}
                  width={box.width}
                  height={box.height}
                  pad={{ top: 14, bottom: 56, left: 24, right: 24 }}
                  seed={p.key}
                  onZoomed={more.onZoomed}
                  resetKey={more.active}
                  // The page as it was lies on top the whole time: nothing has to load when it is held.
                  overlay={s ? (b) => <Image source={{ uri: s.before }} cachePolicy="memory" contentFit="fill" style={{ width: b.w, height: b.h, opacity: holding && p.key === page.key ? 1 : 0 }} /> : undefined}
                />
              );
            }}
          />
        )}
        float={
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center", maxWidth: "94%" }}>
            {pages.length > 1 ? <StagePill text={`${at + 1} / ${pages.length}`} /> : null}
            {note ? (
              <StagePill text={note} icon={guess ? "warning" : "info"} />
            ) : here ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("pi.compare.hold")}
                onPressIn={() => setHolding(true)}
                onPressOut={() => setHolding(false)}
                hitSlop={8}
                style={{ minHeight: 36, borderRadius: 18, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: holding ? c.accent : stagePill(scheme) }}
              >
                <Icon name="compare" size={17} color={holding ? c.onAccent : onCamera} />
                <Txt v="footnote" color={holding ? c.onAccent : onCamera} style={{ fontWeight: "600" }}>
                  {holding ? t("pi.compare.before") : t("pi.compare.hold")}
                </Txt>
              </Pressable>
            ) : null}
          </View>
        }
        options={
          <View style={{ gap: 4 }}>
            <Txt v="footnote" color={c.textSecondary} style={{ paddingHorizontal: 18 + side }}>
              {t("pi.clean.pick")}
            </Txt>
            <OptionStrip>
              {found.map((k) => (
                <InkTile key={k} kind={k} label={t(`pi.clean.${k}`)} goes={goes(k)} onPress={() => flip(k)} />
              ))}
              <View style={{ height: 78, justifyContent: "flex-start" }}>
                <AddTile icon="brush" label={t("pi.clean.brush")} width={92} height={74} disabled={!here} onPress={() => setBrush(true)} />
              </View>
            </OptionStrip>
          </View>
        }
        optionsHeight={124}
        side={[
          { icon: "print", label: t("common.print"), busy: job.running === "print", disabled: job.running !== null, onPress: print },
          { icon: "duplicate", label: t("pi.clean.copy"), busy: job.running === "copy", disabled: job.running !== null, onPress: copy },
        ]}
        main={{ title: t("pi.clean.save"), icon: "check", busy: job.running === "save", disabled: job.running !== null || nothing, onPress: save }}
      />
      <BrushEditor
        visible={brush}
        image={here ?? null}
        strokes={strokes[page.key] ?? []}
        rotation={0}
        hint={t("pi.clean.paint")}
        render={async (next) => engine.call("clean.page", { uri: (await source(page)).uri, remove: choice, strokes: next, maxSide: VIEW })}
        t={t}
        onClose={() => setBrush(false)}
        onDone={(next) => {
          setBrush(false);
          setStrokes((s) => ({ ...s, [page.key]: next }));
        }}
      />
      <BusyOverlay
        visible={job.running !== null}
        art="no_handwriting"
        title={t("pi.clean.busy")}
        detail={pages.length > 1 ? t("pi.pageOf", { n: Math.min(done + 1, pages.length), count: pages.length }) : undefined}
        value={pages.length > 1 ? done / pages.length : null}
        cancelLabel={t("common.cancel")}
        onCancel={job.stop}
      />
    </>
  );
}
