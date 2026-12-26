/** What an AI asks for that is connected to the user's own server (§8.18): every change is seen here before it happens. */
import { router, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, Modal, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { atStart } from "../../lib/i18n/index.ts";
import type { AiRequest } from "../../lib/server/client.ts";
import { requestLocked } from "../../lib/server/news.ts";
import { pdfPictures } from "../../native/html-pdf.ts";
import { news, useNews } from "../../native/news.ts";
import { requests, type RequestPages } from "../../native/requests.ts";
import { syncController } from "../../native/sync.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile, Panel } from "../art.tsx";
import { serverErrorText } from "../errors.ts";
import { Button, TextLink, Txt } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { PaperThumb } from "../paper.tsx";
import { SheetPager, type SheetPicture } from "../pictures/sheet-pager.tsx";
import { Press } from "../press.tsx";
import { isCjkText, textStyle, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";

export const openDocument = (id: string) => router.push({ pathname: "/document/[id]", params: { id } });

/** The document of this phone behind an id of the server, if it can be opened; and whether a request is about something that is locked. */
export function useRequestPapers(): { paperOf: (serverId: string | null) => string | null; locked: (r: AiRequest) => boolean } {
  const known = useNews();
  return {
    paperOf: (id) => {
      const paper = id === null ? undefined : known.papers[id];
      return paper && !paper.trashedAt ? paper.id : null;
    },
    locked: (r) => requestLocked(r, known),
  };
}

/** Two of them fit side by side. */
const short = (r: AiRequest["rows"][number]) => r.label.length <= 12 && `${r.before ?? ""}${r.after ?? ""}`.length <= 9 && !r.after?.includes("\n");

/** `opened`: what lies behind the lock of the ID wallet may be shown; `onUnlock` asks for that. */
export function RequestCard({ request: r, opened, onUnlock }: { request: AiRequest; opened: boolean; onUnlock: () => void }) {
  const { t, i18n, library } = useApp();
  const { c } = useTheme();
  const { paperOf, locked } = useRequestPapers();
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const closed = locked(r) && !opened;
  const paper = paperOf(r.documentId);
  // Both answers have to be readable in full: on a narrow screen or in large type they stand one above the other.
  const { width, fontScale } = useWindowDimensions();
  const beside = width / fontScale >= (isCjkText() ? 320 : 400);
  // It stands here now: that the server has told about it is no news any more, in the browser either.
  const front = useIsFocused();
  const { lines } = useNews();
  useEffect(() => {
    if (front && !closed) news.sawRequests();
  }, [front, closed, lines]);
  const answered = async (done: AiRequest) => {
    if (done.status !== "approved") return toast(t("rq.denied"));
    const id = done.resultId ?? done.documentId;
    toast(t(id ? "rq.done.coming" : "rq.done"), { tone: "success" });
    if (!id) return;
    // The server has done it: the phone fetches what became of the document.
    await syncController.syncNow();
    const here = (await syncController.localIds([id])).get(id);
    const doc = here ? await library?.repo.getDocument(here) : null;
    if (doc && !doc.trashedAt) toast(t("rq.done"), { tone: "success", action: { label: t("common.open"), onPress: () => openDocument(doc.id) } });
  };
  const answer = async (yes: boolean) => {
    setBusy(yes ? "yes" : "no");
    try {
      await answered(await requests.answer(r.id, yes));
    } catch (e) {
      toast(serverErrorText(t, e), { tone: "error" });
      setBusy(null);
      // Answered in the browser meanwhile, or the document has changed: the list tells.
      void requests.look();
    }
  };
  return (
    <Panel style={{ padding: 16, gap: 16 }}>
      <View style={{ flexDirection: "row", gap: 13 }}>
        <HueTile icon="sparkle" hue="violet" size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="headline" header>
            {closed ? t("rq.locked") : r.summary}
          </Txt>
          <Txt v="footnote" color={c.textTertiary}>
            {atStart(i18n.moment(r.at))}
          </Txt>
        </View>
      </View>
      {closed ? (
        <Button kind="secondary" icon="lock" title={t("rq.locked.show")} onPress={onUnlock} />
      ) : (
        <>
          {r.rows.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 11 }}>
              {r.rows.map((row, i) => (
                <View key={i} style={{ gap: 1, width: short(row) ? "50%" : "100%", paddingRight: 10 }} accessible accessibilityLabel={`${row.label}: ${row.before !== null ? `${t("rq.before")} ${row.before}, ${t("rq.after")} ` : ""}${row.after ?? "—"}`}>
                  <Txt v="label" color={c.textTertiary}>
                    {row.label}
                  </Txt>
                  <Text style={[textStyle("callout"), { color: c.text }]}>
                    {row.before !== null ? <Text style={{ color: c.textSecondary }}>{row.before}</Text> : null}
                    {row.before !== null ? "  →  " : ""}
                    {row.before !== null ? <Text style={{ fontWeight: "600" }}>{row.after ?? "—"}</Text> : (row.after ?? "—")}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {r.onPages ? <Pages id={r.id} /> : null}
          <View style={{ flexDirection: beside ? "row" : "column", gap: 10 }}>
            {/* Equal in weight: neither answer is the one the app would like. */}
            <Button kind="secondary" icon="check" title={t("rq.allow")} loading={busy === "yes"} disabled={busy !== null} onPress={() => void answer(true)} style={beside ? { flex: 1 } : null} />
            <Button kind="secondary" icon="close" title={t("rq.deny")} loading={busy === "no"} disabled={busy !== null} onPress={() => void answer(false)} style={beside ? { flex: 1 } : null} />
          </View>
          {paper ? (
            <View style={{ alignItems: "center", marginTop: -4 }}>
              <TextLink label={t("rq.openDocument")} onPress={() => openDocument(paper)} />
            </View>
          ) : null}
        </>
      )}
    </Panel>
  );
}

const THUMB = 104;

/** The document as it would be after a yes, made by the server from the request itself. */
function Pages({ id }: { id: string }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [made, setMade] = useState<RequestPages | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    let gone = false;
    requests.pages(id).then(
      (m) => gone || setMade(m),
      (e: unknown) => gone || setFailed(e),
    );
    return () => void (gone = true);
  }, [id]);
  if (failed)
    return (
      <Txt v="footnote" color={c.textTertiary}>
        {t("rq.pages.failed")}
      </Txt>
    );
  return (
    <View style={{ gap: 9 }}>
      <Txt v="label" color={c.textTertiary}>
        {t("rq.pages")}
      </Txt>
      <FlatList
        keyboardShouldPersistTaps="handled"
        horizontal
        data={made?.pages ?? [{ width: 595, height: 842 }]}
        keyExtractor={(_, i) => String(i)}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={3}
        windowSize={3}
        style={{ marginHorizontal: -16 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 3, gap: 12, alignItems: "flex-end" }}
        renderItem={({ item, index }) => <PageOf made={made} page={index} aspect={item.width / item.height} onPress={() => setOpen(index)} />}
      />
      {made && open !== null ? <Viewer made={made} at={open} onAt={setOpen} onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

function usePagePicture(made: RequestPages | null, page: number, maxSide: number): string | null {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    if (!made) return;
    const stop = new AbortController();
    pdfPictures(made.uri, [page], { maxSide, signal: stop.signal }).then(([p]) => setUri(p?.uri ?? null), () => undefined);
    return () => stop.abort();
  }, [made, page]);
  return uri;
}

function PageOf({ made, page, aspect, onPress }: { made: RequestPages | null; page: number; aspect: number; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const uri = usePagePicture(made, page, 420);
  return (
    <Press accessibilityRole="imagebutton" accessibilityLabel={t("rq.page", { page: page + 1 })} disabled={!uri} onPress={onPress} ripple={false} style={{ gap: 6, alignItems: "center" }}>
      <PaperThumb uri={uri} width={THUMB} aspect={aspect} seed={`rq${page}`} />
      <Txt v="caption" color={c.textTertiary} tabular>
        {page + 1}
      </Txt>
    </Press>
  );
}

function Viewer({ made, at, onAt, onClose }: { made: RequestPages; at: number; onAt: (i: number) => void; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [height, setHeight] = useState(0);
  const [large, setLarge] = useState<Record<number, string>>({});
  const asked = useRef(new Set<number>());
  // The page in view first, then its neighbours.
  useEffect(() => {
    for (const page of [at, at + 1, at - 1]) {
      if (page < 0 || page >= made.pages.length || asked.current.has(page)) continue;
      asked.current.add(page);
      pdfPictures(made.uri, [page], { maxSide: 1800 }).then(([p]) => p && setLarge((all) => ({ ...all, [page]: p.uri })), () => asked.current.delete(page));
    }
  }, [at]);
  const pages: SheetPicture[] = made.pages.map((p, i) => ({ uri: large[i] ?? null, width: p.width, height: p.height }));
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar icon="close" title={t("rq.pages")} subtitle={`${at + 1} / ${made.pages.length}`} onBack={onClose} />
        <View style={{ flex: 1, marginBottom: insets.bottom }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
          {height > 0 ? <SheetPager pages={pages} at={at} onAt={onAt} width={width} height={height} pad={10} /> : null}
        </View>
      </View>
    </Modal>
  );
}
