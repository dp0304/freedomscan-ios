/**
 * Bringing in photos and files: opens the picker at once, shows the pages as they are cleaned and
 * goes on to the review, to the tool that asked for them, or to the finished document.
 */
import type { CaptureMode } from "@freedomscan/schema";
import * as DocumentPicker from "expo-document-picker";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isCaptureMode } from "../src/lib/home.ts";
import { shortId } from "../src/lib/ids.ts";
import { deleteForever } from "../src/lib/library/documents.ts";
import { sessionStore, type AddTo } from "../src/lib/session.ts";
import { isoDate, isoDateTimeLocal } from "../src/lib/time.ts";
import { docRoute, tool, TOOL_IDS, type ToolId } from "../src/lib/tools.ts";
import { capturePhoto, forgetAllPages } from "../src/native/capture.ts";
import { DocsError, useDocs, type ImportFile } from "../src/native/docs.ts";
import { clearIncoming, incomingFiles, incomingLink } from "../src/native/incoming.ts";
import { organizer } from "../src/native/organize.ts";
import { pickImages } from "../src/native/platform.ts";
import { saveScan } from "../src/native/quick-save.ts";
import { useApp } from "../src/state/app.tsx";
import { ask as say } from "../src/ui/ask.tsx";
import { errorText, toastError } from "../src/ui/errors.ts";
import { Canvas } from "../src/ui/ground.tsx";
import { Button, IconButton, Sheet, TextField, Txt } from "../src/ui/kit.tsx";
import { goBack } from "../src/ui/nav-bar.tsx";
import { openToolOn } from "../src/ui/navigate.ts";
import { WorkStage } from "../src/ui/progress.tsx";
import { useTheme } from "../src/ui/theme.ts";
import { toast } from "../src/ui/toast.tsx";
import { useBack } from "../src/ui/use-back.ts";

const FILE_TYPES = ["application/pdf", "image/*", "text/plain", "text/markdown"];

/** The picker has closed, and the system is still fetching what was picked, a big file or one from a cloud: from then on somebody waits for us. */
async function whilePicking<T>(pick: Promise<T>, waiting: () => void): Promise<T> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const back = AppState.addEventListener("change", (s) => {
    if (s === "active") late ??= setTimeout(waiting, 250);
  });
  try {
    return await pick;
  } finally {
    back.remove();
    clearTimeout(late);
  }
}

interface Ask {
  file: ImportFile;
  retry: boolean;
  answer: (password: string | null) => void;
}

export default function Import() {
  const params = useLocalSearchParams<{ from?: string; then?: string; many?: string; doc?: string; at?: string; folder?: string; mode?: string }>();
  const app = useApp();
  const { t, library, deps, refresh } = app;
  const { c } = useTheme();
  const docs = useDocs();
  const insets = useSafeAreaInsets();
  const then = (TOOL_IDS as string[]).includes(params.then ?? "") ? (params.then as ToolId) : null;
  const from = params.from === "files" ? "files" : params.from === "share" ? "share" : "photos";
  const many = params.many === "1" || !then;
  const addTo: AddTo | null = params.doc ? { docId: params.doc, at: Number(params.at ?? 0) || 0 } : null;

  const [papers, setPapers] = useState<(string | null)[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number; name?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [password, setPassword] = useState("");
  const abort = useRef(new AbortController());
  /** The session these pictures go into. */
  const mine = useRef<string | null>(null);
  const stopped = () => abort.current.signal.aborted;

  const leave = () => {
    abort.current.abort();
    if (from === "share") clearIncoming();
    if (mine.current && sessionStore.get()?.id === mine.current) {
      sessionStore.clear();
      forgetAllPages();
    }
    if (router.canGoBack()) goBack();
    else router.replace("/(tabs)");
  };

  useBack(leave);

  /** To the tool that wanted the page, or to the document itself. */
  const open = (id: string) => {
    if (from === "share") clearIncoming();
    if (then === "compare") return openToolOn(then, id, "replace");
    router.replace(((then && docRoute(then, id)) ?? `/document/${id}`) as never);
  };

  const importFolder = async () => (params.folder && library ? ((await library.repo.findFolderByPath(params.folder)) ?? undefined) : undefined);

  const bringIn = async (files: ImportFile[], asOne: boolean, title?: string) => {
    const failed: string[] = [];
    setProgress({ done: 0, total: files.length, name: files[0]?.name });
    const folder = await importFolder();
    const records = await docs.importFiles(files, {
      asOne,
      ...(title ? { title } : {}),
      ...(folder ? { folder } : {}),
      signal: abort.current.signal,
      password: (file, retry) =>
        new Promise((answer) => {
          setPassword("");
          setAsk({ file, retry, answer });
        }),
      onProgress: (p) => setProgress({ done: p.file, total: p.files, name: p.name }),
      onError: (file, e) => {
        const text = errorText(t, e, file.name);
        if (text) failed.push(files.length > 1 && !text.includes(file.name) ? `${file.name}: ${text}` : text);
      },
    });
    if (stopped()) return;
    // Of several files a message that stays, with all of them: "7 files imported" would take the place of a toast at once.
    if (files.length > 1 && failed.length > 0) say(t("im.notAll"), failed.slice(0, 8).join("\n") + (failed.length > 8 ? "\n…" : ""));
    else if (failed.length > 0) toast(failed[0] as string, { tone: "error" });
    const [first] = records;
    if (!first) {
      if (failed.length === 0) toast(t("im.none"));
      return leave();
    }
    if (addTo && deps) {
      // The pages move into the open document; the file they came in does not stay behind.
      let at = addTo.at;
      let added = 0;
      for (const r of records) {
        const keys = (await docs.state(r.id)).pages.map((p) => p.key);
        await docs.copyPages(r.id, keys, { docId: addTo.docId, at });
        await deleteForever(r.id, deps);
        at += keys.length;
        added += keys.length;
      }
      refresh();
      toast(t("dp.added", { count: added }), { tone: "success" });
      return goBack();
    }
    for (const r of records) await organizer.add(r.id, { mode: "document", title: !asOne || Boolean(files.length === 1 && from !== "photos"), folder: Boolean(folder), type: false });
    refresh();
    if (then || records.length === 1) return open(first.id);
    toast(t("im.done", { count: records.length }), { tone: "success" });
    if (from === "share") clearIncoming();
    router.replace("/(tabs)/documents");
  };

  const fromPhotos = async () => {
    const photos = await whilePicking(pickImages(many), () => setFetching(true));
    if (photos.length === 0) return leave();
    const target = then ? tool(then).open : null;
    // Some tools want the pictures as they are: no cropping, no cleaning.
    if (target?.kind === "source" && target.raw) {
      const day = isoDate(new Date());
      return bringIn(
        photos.map((p, i) => ({ uri: p.uri, name: p.fileName ?? `${i + 1}.jpg`, mime: p.mimeType ?? null })),
        true,
        `${day} ${t("im.name")}`,
      );
    }
    const mode: CaptureMode = isCaptureMode(params.mode) ? params.mode : ((target?.kind === "source" ? target.mode : undefined) ?? "document");
    forgetAllPages();
    const session = sessionStore.start({ id: (mine.current = shortId()), mode, purpose: "library", source: "photos", startedAt: isoDateTimeLocal(new Date()), then, folder: params.folder ?? null, addTo });
    setProgress({ done: 0, total: photos.length });
    for (const [i, photo] of photos.entries()) {
      const pages = await capturePhoto(photo, mode, session.options);
      if (stopped()) return;
      for (const p of pages) sessionStore.addPage(p);
      setPapers((x) => [...x, ...pages.map((p) => p.blankThumbUri ?? p.thumbUri)]);
      setProgress({ done: i + 1, total: photos.length });
    }
    if (!then && !addTo) return router.replace("/review");
    setSaving(true);
    const saved = await saveScan(app);
    if (addTo) {
      toast(t("dp.added", { count: saved.added }), { tone: "success" });
      return goBack();
    }
    open(saved.docId);
  };

  const fromFiles = async () => {
    const res = await whilePicking(DocumentPicker.getDocumentAsync({ type: FILE_TYPES, multiple: many, copyToCacheDirectory: true }), () => setFetching(true));
    if (res.canceled || res.assets.length === 0) return leave();
    await bringIn(
      res.assets.map((a) => ({ uri: a.uri, name: a.name, mime: a.mimeType ?? null })),
      Boolean(then),
    );
  };

  const fromShare = async () => {
    // Of an address alone, a page would be of no use to anyone; a code is.
    const link = incomingLink();
    if (!link) return bringIn(await incomingFiles(t("im.text")), false);
    clearIncoming();
    router.replace(`/tools/qr-make?text=${encodeURIComponent(link)}` as never);
  };

  const started = useRef(false);
  useEffect(() => {
    if (!library || started.current) return;
    started.current = true;
    const run = from === "files" ? fromFiles : from === "share" ? fromShare : fromPhotos;
    void run().catch((e: unknown) => {
      if (stopped() || (e instanceof DocsError && e.code === "cancelled")) return;
      toastError(t, e);
      leave();
    });
  }, [library !== null]);

  const reply = (value: string | null) => {
    ask?.answer(value);
    setAsk(null);
  };

  const working = fetching || progress !== null || saving;
  return (
    <Canvas style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ height: 56, paddingHorizontal: 8, flexDirection: "row", alignItems: "center" }}>
        <IconButton icon="close" label={t("common.cancel")} onPress={leave} />
      </View>
      {working ? (
        <WorkStage
          art={then ?? (from === "photos" ? "import_images" : "import_files")}
          papers={papers}
          title={saving ? t("im.saving") : t(from === "photos" ? "im.photos" : from === "share" ? "im.shared" : "im.files")}
          detail={
            saving || !progress
              ? undefined
              : progress.total > 1
                ? t("im.count", { done: Math.min(progress.done + 1, progress.total), total: progress.total })
                : from === "photos"
                  ? t("im.page")
                  : progress.name
          }
          value={saving || !progress || progress.total <= 1 ? null : progress.done / progress.total}
        />
      ) : (
        <View style={{ flex: 1 }} />
      )}
      <Sheet
        // (It would open above the lock, with the name of the file.)
        visible={ask !== null && !app.locked}
        onClose={() => reply(null)}
        title={t("im.password")}
        closeLabel={t("im.skip")}
        footer={
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="secondary" style={{ flex: 1 }} title={t("im.skip")} onPress={() => reply(null)} />
            <Button style={{ flex: 1 }} title={t("im.password.open")} disabled={!password} onPress={() => reply(password)} />
          </View>
        }
      >
        <Txt v="secondary" color={c.textSecondary}>
          {t("im.password.body", { name: ask?.file.name ?? "" })}
        </Txt>
        <TextField value={password} onChangeText={setPassword} secure revealLabel={t("m.sync.reveal")} autoFocus autoCapitalize="none" autoCorrect={false} error={ask?.retry ? t("im.password.wrong") : null} accessibilityLabel={t("im.password")} onSubmitEditing={() => password && reply(password)} />
      </Sheet>
    </Canvas>
  );
}
