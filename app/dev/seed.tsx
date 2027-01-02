/**
 * Sample library for the development app: `freedomscan://dev/seed`. Skips the introduction and, when
 * the library is empty (or with `?more=1`), scans synthetic photos into documents the way a user
 * would. The photos are pushed to the device by hand:
 *
 *   adb push <scene>.jpg /data/local/tmp/fsbench/seed/
 *
 * `?scan=<mode>&photos=a,b[&to=/crop]` starts a scan with these photos and opens the review (or
 * another screen of it), as if they had been taken with the camera. `?files=a.pdf,b.png[&then=<tool>]`
 * brings files in as they are and opens the tool on them. `?notify=<seconds>&doc=<id>` sends a reminder.
 *
 * The list of documents is written to `dev-docs.tsv` (id, type, pages, title) for scripts. Not part
 * of the shipped app.
 */
import type { CaptureMode, DocumentType } from "@freedomscan/schema";
import { File, Paths } from "expo-file-system";
import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { shortId } from "../../src/lib/ids.ts";
import { docRoute, type ToolId } from "../../src/lib/tools.ts";
import { updateDocumentMeta, type MetaPatch } from "../../src/lib/library/documents.ts";
import { sessionStore } from "../../src/lib/session.ts";
import { addDays, isoDate, isoDateTimeLocal } from "../../src/lib/time.ts";
import { capturePhoto } from "../../src/native/capture.ts";
import { docs as documents } from "../../src/native/docs.ts";
import { planNotifications, requestNotifications } from "../../src/native/notifications.ts";
import { changeReminders } from "../../src/native/reminders.ts";
import { saveScan } from "../../src/native/quick-save.ts";
import { useApp } from "../../src/state/app.tsx";
import { Button, Txt } from "../../src/ui/kit.tsx";
import { pageInset, useTheme } from "../../src/ui/theme.ts";

const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";
const DIR = "file:///data/local/tmp/fsbench/seed/";

interface Sample {
  mode: CaptureMode;
  photos: string[];
  /** Traditional, simplified. */
  title: [string, string];
  type?: DocumentType;
  tags?: string[];
  fields?: MetaPatch["fields"];
  daysAgo?: number;
  /** A reminder in so many days. */
  due?: number;
}
const field = (key: string, value: string) => ({ key, value, confidence: 0.96 }) as NonNullable<MetaPatch["fields"]>[number];

const SAMPLES: Sample[] = [
  { mode: "book", photos: ["book-easy"], title: ["共同體的邊界 第 3 章", "共同体的边界 第 3 章"], daysAgo: 20 },
  { mode: "whiteboard", photos: ["whiteboard-medium"], title: ["週會白板", "周会白板"], tags: ["會議"], daysAgo: 12 },
  { mode: "customs", photos: ["customs-easy"], title: ["入境申報單", "入境申报单"], daysAgo: 9 },
  { mode: "passport", photos: ["passport-easy"], title: ["護照", "护照"], fields: [field("expiryDate", "2027-08-14")], daysAgo: 8 },
  { mode: "id_card", photos: ["idcard-front-easy", "idcard-back-easy"], title: ["身分證", "身份证"], daysAgo: 8 },
  { mode: "invoice", photos: ["invoice-easy"], title: ["十二月發票", "十二月发票"], type: "invoice", tags: ["報帳"], daysAgo: 7 },
  { mode: "document", photos: ["contract-easy", "contract-medium", "showthrough-easy"], title: ["租賃契約書", "租房合同"], type: "lease", tags: ["重要"], daysAgo: 5, due: 13 },
  { mode: "handwritten_notes", photos: ["notes-easy"], title: ["物理筆記", "物理笔记"], type: "notes", daysAgo: 2 },
  { mode: "receipt", photos: ["receipt-full-easy"], title: ["超市收據", "超市小票"], tags: ["報帳"], fields: [field("total", "428")], daysAgo: 1 },
  { mode: "exam_paper", photos: ["exam-easy", "exam-medium"], title: ["數學期中考", "数学期中试卷"], tags: ["複習"], daysAgo: 0 },
];

export default function Seed() {
  if (!DEV_TOOLS) return <Redirect href="/" />;
  return <SeedScreen />;
}

function SeedScreen() {
  const app = useApp();
  const { settings, update, library, deps } = app;
  const { c } = useTheme();
  const { more, scan, photos, files, to, then, notify, doc } = useLocalSearchParams<{ more?: string; scan?: string; photos?: string; files?: string; to?: string; then?: string; notify?: string; doc?: string }>();
  const [lines, setLines] = useState<string[]>([]);
  const started = useRef(false);
  const say = (s: string) => {
    console.log(`FSSEED ${s}`);
    setLines((l) => [...l, s]);
  };

  // The introduction asks for things a script cannot answer.
  useEffect(() => {
    if (settings.onboarding.step === "done") return;
    update((s) => ({ ...s, onboarding: { ...s.onboarding, step: "done", history: [], consent: s.onboarding.consent ?? "agreed", uses: ["study", "work"] as never, usesSkipped: false, storage: "device", camera: "granted", firstDocumentSaved: true } }));
  }, []);

  useEffect(() => {
    if (!library || !deps || started.current || settings.onboarding.step !== "done") return;
    started.current = true;
    if (scan && photos) {
      void (async () => {
        const mode = scan as CaptureMode;
        sessionStore.start({ id: shortId(), mode, purpose: "library", source: "photos", startedAt: isoDateTimeLocal(new Date()), then: then ?? null });
        for (const name of photos.split(",")) for (const p of await capturePhoto({ uri: `${DIR}${name}.jpg` }, mode, sessionStore.get()!.options)) sessionStore.addPage(p);
        const first = sessionStore.get()!.pages[0]!;
        router.replace((to ? `${to}?page=${first.id}` : "/review") as never);
      })();
      return;
    }
    if (notify) {
      void requestNotifications()
        .then((granted) => (granted ? planNotifications([{ at: new Date(Date.now() + Number(notify) * 1000), title: "租賃契約書", body: "還有 30 天到期", late: "快到期了", url: `/document/${doc}` }]) : null))
        .then((id) => say(`reminder: ${id}`));
      return;
    }
    if (files) {
      void (async () => {
        const [first] = await documents.importFiles(files.split(",").map((name) => ({ uri: `${DIR}${name}`, name: name.split("/").pop()!, mime: null })), { asOne: true, onError: (f, e) => say(`${f.name}: ${e instanceof Error ? e.message : String(e)}`) });
        if (first) router.replace(((then && docRoute(then as ToolId, first.id)) || `/document/${first.id}`) as never);
      })();
      return;
    }
    void (async () => {
      const have = await library.repo.listDocuments({});
      if (have.length === 0 || more === "1") {
        for (const s of SAMPLES) {
          const t0 = Date.now();
          const title = s.title[app.locale === "zh-Hans" ? 1 : 0];
          const day = new Date(t0 - (s.daysAgo ?? 0) * 86_400_000);
          try {
            sessionStore.start({ id: shortId(), mode: s.mode, purpose: "library", source: "camera", startedAt: isoDateTimeLocal(day), title });
            for (const name of s.photos) {
              const session = sessionStore.get()!;
              for (const p of await capturePhoto({ uri: `${DIR}${name}.jpg` }, s.mode, session.options)) sessionStore.addPage({ ...p, cornersUncertain: false });
            }
            const { docId } = await saveScan(app);
            await updateDocumentMeta(docId, { ...(s.type ? { type: s.type } : {}), ...(s.fields ? { fields: s.fields } : {}), ...(s.tags ? { tags: s.tags } : {}), documentDate: isoDateTimeLocal(day).slice(0, 10), needsReview: false }, deps);
            if (s.due !== undefined) await changeReminders(app, docId, (now) => [...now, { kind: "custom", dueDate: isoDate(addDays(new Date(), s.due!)), leadTimes: [{ days: 7 }], enabled: true }]);
            say(`${title}: ${Date.now() - t0} ms`);
          } catch (e) {
            say(`${title}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        app.refresh();
      }
      const docs = await library.repo.listDocuments({});
      const file = new File(Paths.document, "dev-docs.tsv");
      if (file.exists) file.delete();
      file.create();
      file.write(docs.map((d) => [d.id, d.meta.type, d.meta.pages, d.title].join("\t")).join("\n") + "\n");
      say(`done: ${docs.length} documents`);
    })();
  }, [library, deps, settings.onboarding.step]);

  return (
    <ScrollView contentContainerStyle={{ padding: pageInset, gap: 8 }} style={{ backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: "Seed", headerShown: true }} />
      {lines.map((l, i) => (
        <Txt key={i} v="footnote" selectable>
          {l}
        </Txt>
      ))}
      <Button title="Home" onPress={() => router.replace("/")} />
    </ScrollView>
  );
}
