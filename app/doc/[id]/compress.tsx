/** A smaller PDF for a size limit. The finest print is shown before and after, so people see what they give up. */
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { firstGoal, GOALS, sizeName, sizeParts, typedSize } from "../../../src/lib/file-size.ts";
import { fileName } from "../../../src/lib/pictures/names.ts";
import { MIME, type OutFile } from "../../../src/native/deliver.ts";
import { docs, type DocFile } from "../../../src/native/docs.ts";
import { engine, isCancelled } from "../../../src/native/engine/index.ts";
import { canShrink, shrinkDocument } from "../../../src/native/shrink.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { Compare } from "../../../src/ui/compare.tsx";
import { useDelivery } from "../../../src/ui/deliver.tsx";
import { ChoiceSheet } from "../../../src/ui/edit-sheets.tsx";
import { errorText, toastError } from "../../../src/ui/errors.ts";
import { Canvas, Surface } from "../../../src/ui/ground.tsx";
import { Icon } from "../../../src/ui/icons.tsx";
import { Button, EmptyState, IconButton, Segmented, Sheet, TextField, Txt } from "../../../src/ui/kit.tsx";
import { goBack, NavBar } from "../../../src/ui/nav-bar.tsx";
import { OptionStrip, OptionTile, Studio } from "../../../src/ui/pictures/studio.tsx";
import { useJob, useRender } from "../../../src/ui/pictures/use-render.ts";
import { BusyOverlay, ProgressBar } from "../../../src/ui/progress.tsx";
import { pageInset, useTheme } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";

type Small = Awaited<ReturnType<typeof engine.call<"pdf.compress">>> & { goal: number };
const NAMES = ["cv.small.10", "cv.small.5", "cv.small.2", "cv.small.1", "cv.small.500"] as const;
const isGoal = (v: unknown): v is number | null => v === null || (typeof v === "number" && v > 0);
const NUMBERS_H = 88;

export default function Compress() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const open = useDocument(id);
  const delivery = useDelivery(open?.doc);
  const job = useJob();
  const [file, setFile] = useState<DocFile | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [last, setLast] = usePref<number | null>("compress.goal", null, isGoal);
  const [goal, setGoal] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [typing, setTyping] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const title = open?.doc.title ?? "";
  const rev = open?.state.rev;

  useEffect(() => {
    if (rev === undefined) return;
    let alive = true;
    docs.ensurePdf(id).then(
      (f) => {
        if (!alive) return;
        setFile(f);
        setGoal((g) => (g !== null && g < f.bytes ? g : firstGoal(f.bytes, last)));
      },
      (e: unknown) => alive && setProblem(e),
    );
    return () => {
      alive = false;
    };
  }, [id, rev]);

  const small = useSmaller(file, goal);
  const fresh = small.value !== null && small.value.goal === goal;
  const out = fresh ? small.value : null;
  const choose = (g: number) => {
    setGoal(g);
    setLast(g);
  };

  /** The file as it is now: the smaller one once it is made, the original when there is nothing to do. */
  const result = async (): Promise<OutFile & { small: Small | null }> => {
    if (!file) throw new Error("no file");
    const s = goal === null ? null : await small.get(goal);
    return { uri: s?.uri ?? file.uri, name: `${fileName(title)}.pdf`, mime: MIME.pdf, small: s };
  };
  const run = (what: string, fn: (f: Awaited<ReturnType<typeof result>>, signal: AbortSignal) => Promise<unknown>) =>
    job
      .run(what, async (signal) => {
        const f = await result();
        if (!signal.aborted) await fn(f, signal);
      })
      .catch((e: unknown) => toastError(t, e, title))
      .finally(() => setProgress(null));
  const copy = () =>
    run("copy", async (f) => {
      const folder = open ? await app.library?.repo.getFolder(open.doc.folderId) : null;
      const [doc] = await docs.importFiles([{ uri: f.uri, name: `${fileName(title)} ${sizeName(goal ?? f.small?.bytes ?? 0, i18n)}.pdf`, mime: MIME.pdf }], folder ? { folder } : {});
      if (!doc) return;
      app.refresh();
      toast(t("cv.small.copied", { name: doc.title }), { tone: "success", action: { label: t("common.open"), onPress: () => router.push({ pathname: "/document/[id]", params: { id: doc.id } }) } });
    });
  const replace = () =>
    run("replace", async ({ small: s }, signal) => {
      if (!s?.dpi || !s.quality) return;
      await shrinkDocument(id, { uri: s.uri, dpi: s.dpi, quality: s.quality }, { label: t("cv.small.version", { size: sizeName(s.goal, i18n) }), signal, onProgress: (n, all) => setProgress(n / all) });
      toast(t("cv.small.replaced"), { tone: "success" });
      goBack();
    });
  const replaceable = Boolean(open && canShrink(open.state) && out?.dpi && out.quality && file && out.bytes < file.bytes);

  if (open === null || problem)
    return (
      <Canvas>
        <NavBar title={t("tool2.compress")} subtitle={title} />
        <EmptyState icon="doc" title={open === null ? t("er.gone") : (errorText(t, problem, title) ?? "")} />
      </Canvas>
    );
  const pages = open?.state.pages.length ?? 0;
  const own = goal !== null && !GOALS.includes(goal as (typeof GOALS)[number]);
  const waiting = job.running !== null && (!fresh || job.running === "replace") && goal !== null;
  return (
    <>
      <Studio
        title={t("tool2.compress")}
        subtitle={title}
        stage={(box) => (
          <View style={{ flex: 1, alignItems: "center" }}>
            <View style={{ height: NUMBERS_H, alignItems: "center", justifyContent: "center", gap: 4 }} accessibilityLiveRegion="polite">
              {file ? (
                <>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Txt v="title" tabular color={goal === null ? c.text : c.textTertiary} style={{ fontSize: goal === null ? 30 : 22, lineHeight: 38, fontWeight: goal === null ? "700" : "500" }}>
                      {i18n.bytes(file.bytes)}
                    </Txt>
                    {goal === null ? null : (
                      <>
                        <Icon name="right" size={22} color={c.textTertiary} />
                        <Txt v="title" tabular color={out ? c.text : c.textTertiary} style={{ fontSize: 32, lineHeight: 40, fontWeight: "300" }}>
                          {out ? i18n.bytes(out.bytes) : `≤ ${sizeName(goal, i18n)}`}
                        </Txt>
                      </>
                    )}
                  </View>
                  <Verdict file={file} goal={goal} out={out} failed={small.error ? (errorText(t, small.error, title) ?? "") : null} progress={small.progress} />
                </>
              ) : (
                <ProgressBar value={null} width={140} />
              )}
            </View>
            {file && open ? (
              <CloseUps
                before={file.uri}
                after={goal === null || small.error ? null : (small.value?.uri ?? null)}
                busy={goal !== null && !fresh && !small.error}
                page={Math.min(page, pages - 1)}
                width={box.width - pageInset * 2}
                height={box.height - NUMBERS_H - (pages > 1 ? 58 : 18)}
              />
            ) : null}
          </View>
        )}
        float={pages > 1 ? <PageSwitch at={Math.min(page, pages - 1)} total={pages} onAt={setPage} /> : null}
        options={
          <OptionStrip>
            {GOALS.map((g, i) =>
              // Only goals that make it smaller.
              !file || g < file.bytes ? (
                <OptionTile key={g} label={t(NAMES[i]!)} width={76} on={goal === g} onPress={() => choose(g)}>
                  <SizeText bytes={g} on={goal === g} />
                </OptionTile>
              ) : null,
            )}
            <OptionTile label={t("cv.small.own")} width={76} on={own} onPress={() => setTyping(true)}>
              {own && goal !== null ? <SizeText bytes={goal} on /> : <Icon name="edit" size={22} color={c.textSecondary} />}
            </OptionTile>
          </OptionStrip>
        }
        side={[
          { icon: "folder", label: t("cv.folder"), disabled: !file, busy: job.running === "folder", onPress: () => void run("folder", (f) => delivery.save([f])) },
          { icon: "folderAdd", label: t("cv.keep"), disabled: !file || goal === null, busy: job.running === "copy" || job.running === "replace", onPress: () => (replaceable ? setKeeping(true) : void copy()) },
        ]}
        main={{ title: t("common.share"), icon: "share", disabled: !file, onPress: () => void run("share", (f) => delivery.share([f])) }}
      />
      <ChoiceSheet
        visible={keeping}
        title={t("cv.small.keep")}
        options={[
          { value: "replace", label: t("cv.small.replace"), desc: t("cv.small.replace.d") },
          { value: "copy", label: t("cv.small.copy"), desc: t("cv.small.copy.d") },
        ]}
        onPick={(v) => void (v === "replace" ? replace() : copy())}
        onClose={() => setKeeping(false)}
      />
      <SizeSheet visible={typing} onClose={() => setTyping(false)} onDone={choose} />
      <BusyOverlay visible={waiting} art="compress" title={t("cv.small.making")} value={job.running === "replace" ? progress : small.progress} cancelLabel={t("common.cancel")} onCancel={job.stop} />
      {delivery.sheet}
    </>
  );
}

/** One line under the numbers: how much smaller, or why not. */
function Verdict({ file, goal, out, failed, progress }: { file: DocFile; goal: number | null; out: Small | null; failed: string | null; progress: number | null }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  if (failed !== null) return <Note icon="warning" color={c.warning} text={failed} />;
  if (goal === null) return <Note icon="check" color={c.success} text={t("cv.small.already")} />;
  if (!out) return <ProgressBar value={progress} width={140} height={4} />;
  if (!out.achieved) return <Note icon="warning" color={c.warning} text={t("cv.small.least", { size: i18n.bytes(out.bytes) })} />;
  const less = Math.round((1 - out.bytes / file.bytes) * 100);
  if (less < 1) return <Note icon="check" color={c.success} text={t("cv.small.fits", { size: sizeName(goal, i18n) })} />;
  return <Note icon="check" color={c.success} text={out.reasonCode === "pages_rasterized" ? t("cv.small.flat", { percent: less }) : t("cv.small.less", { percent: less })} />;
}
function Note({ icon, color, text }: { icon: "warning" | "check"; color: string; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 320 }}>
      <Icon name={icon} size={16} color={color} />
      <Txt v="footnote" color={color} lines={2} tabular style={{ fontWeight: "600", flexShrink: 1 }}>
        {text}
      </Txt>
    </View>
  );
}

function SizeText({ bytes, on }: { bytes: number; on: boolean }) {
  const { i18n } = useApp();
  const { c } = useTheme();
  const { n, unit } = sizeParts(bytes, i18n);
  const color = on ? c.primaryText : c.text;
  return (
    <View style={{ alignItems: "center" }}>
      <Txt v="headline" tabular lines={1} color={color} style={{ fontSize: 20, lineHeight: 24, fontWeight: "500" }}>
        {n}
      </Txt>
      <Txt v="caption" color={color} style={{ fontSize: 11, lineHeight: 14, letterSpacing: 0 }}>
        {unit}
      </Txt>
    </View>
  );
}

/** The part of the page with the finest print, from both files. */
function CloseUps({ before, after, busy, page, width, height }: { before: string; after: string | null; busy: boolean; page: number; width: number; height: number }) {
  const { t } = useApp();
  const h = Math.max(120, Math.min(height, width * 1.15));
  const shape = Math.round((h / width) * 50) / 50;
  const was = useRender(async (signal) => ({ page, ...(await engine.call("pdf.closeUp", { uri: before, page, width: 1080, shape }, { signal })) }), [before, page, shape]);
  const ready = was.value?.page === page ? was.value : null;
  const now = useRender(
    after && ready ? async (signal) => ({ page, ...(await engine.call("pdf.closeUp", { uri: after, page, box: ready.box, width: 1080 }, { signal })) }) : null,
    [after, ready?.uri],
  );
  const then = after && now.value?.page === page ? now.value.uri : null;
  return <Compare before={was.value?.uri ?? null} after={ready ? then : null} width={width} height={h} labels={[t("cv.small.before"), t("cv.small.after")]} busy={busy || (after !== null && (now.busy || was.busy))} />;
}

function PageSwitch({ at, total, onAt }: { at: number; total: number; onAt: (i: number) => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  return (
    <Surface style={{ flexDirection: "row", alignItems: "center", borderRadius: 20, backgroundColor: c.surface, boxShadow: shadow.sm }}>
      <IconButton icon="left" size={40} label={t("cv.page.before")} disabled={at === 0} onPress={() => onAt(at - 1)} />
      <Txt v="footnote" tabular color={c.textSecondary} style={{ minWidth: 62, textAlign: "center" }}>
        {t("cv.page", { page: at + 1 })}
      </Txt>
      <IconButton icon="right" size={40} label={t("cv.page.after")} disabled={at >= total - 1} onPress={() => onAt(at + 1)} />
    </Surface>
  );
}

/** "Not more than ___ MB", for upload forms with their own limit. */
function SizeSheet({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone: (bytes: number) => void }) {
  const { t } = useApp();
  const [text, setText] = useState("");
  const [unit, setUnit] = usePref<"KB" | "MB">("compress.unit", "MB", (v): v is "KB" | "MB" => v === "KB" || v === "MB");
  useEffect(() => {
    if (visible) setText("");
  }, [visible]);
  const bytes = typedSize(text, unit);
  const done = () => {
    if (bytes === null) return;
    onClose();
    onDone(bytes);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("cv.small.own.title")} closeLabel={t("common.close")} footer={<Button title={t("common.ok")} disabled={bytes === null} onPress={done} />}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}>
          <TextField value={text} onChangeText={setText} autoFocus keyboardType="decimal-pad" placeholder={unit === "MB" ? "3" : "800"} accessibilityLabel={t("cv.small.own.title")} returnKeyType="done" onSubmitEditing={done} />
        </View>
        <Segmented
          style={{ width: 132, minHeight: 50 }}
          value={unit}
          onChange={setUnit}
          options={[
            { value: "KB", label: "KB" },
            { value: "MB", label: "MB" },
          ]}
        />
      </View>
    </Sheet>
  );
}

/** Smaller files by goal: each is made once, a goal that is left before it is ready is stopped. */
function useSmaller(file: DocFile | null, goal: number | null) {
  const runs = useRef(new Map<string, { made: Promise<Small>; stop: AbortController; done: boolean }>());
  const [value, setValue] = useState<Small | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const markOf = (g: number) => `${file?.uri}|${file?.bytes}|${g}`;
  const get = (g: number): Promise<Small> => {
    if (!file) return Promise.reject(new Error("no file"));
    const mark = markOf(g);
    const known = runs.current.get(mark);
    if (known) return known.made;
    const stop = new AbortController();
    const made = engine.call("pdf.compress", { uri: file.uri, target: { maxBytes: g } }, { lane: "bg", signal: stop.signal, onProgress: (f) => !stop.signal.aborted && setProgress(f) }).then((r) => ({ ...r, goal: g }));
    const run = { made, stop, done: false };
    runs.current.set(mark, run);
    made.then(
      () => (run.done = true),
      () => runs.current.delete(mark),
    );
    return made;
  };
  useEffect(() => {
    setError(null);
    setProgress(null);
    if (!file || goal === null) return setValue(null);
    for (const [mark, r] of runs.current)
      if (!r.done && mark !== markOf(goal)) {
        r.stop.abort();
        runs.current.delete(mark);
      }
    let alive = true;
    get(goal).then(
      (v) => alive && setValue(v),
      (e: unknown) => alive && !isCancelled(e) && setError(e),
    );
    return () => {
      alive = false;
    };
  }, [file?.uri, file?.bytes, goal]);
  useEffect(() => () => runs.current.forEach((r) => r.stop.abort()), []);
  return { value, error, progress, get };
}
