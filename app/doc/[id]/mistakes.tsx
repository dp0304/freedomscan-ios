/** Wrong questions of an exam paper into the mistake notebook. */
import type { Box } from "@freedomscan/schema";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { marksOf, settle } from "../../../src/lib/study/marks.ts";
import { useDocs } from "../../../src/native/docs.ts";
import { gradeNotes } from "../../../src/native/grade-notes.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocText } from "../../../src/state/doc-text.ts";
import { useDocument } from "../../../src/state/docs.ts";
import { goBack, NavBar } from "../../../src/ui/nav-bar.tsx";
import { PageStrip } from "../../../src/ui/page-strip.tsx";
import { Collect, type CollectPage } from "../../../src/ui/study/collect.tsx";
import { useTheme } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";

export default function DocumentMistakes() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useApp();
  const { c } = useTheme();
  const docs = useDocs();
  const open = useDocument(id);
  const text = useDocText(id, open?.state);
  const [key, setKey] = useState("");
  const [wrong, setWrong] = useState<ReadonlyMap<string, Box[]> | null>(null);
  useEffect(() => {
    if (open === null) goBack();
  }, [open === null]);
  // A question of the notebook has nothing to be collected from: it opens in the notebook.
  const kept = open?.doc.type === "mistake";
  useEffect(() => {
    if (kept) router.replace({ pathname: "/tools/mistakes", params: { open: id } });
  }, [kept]);
  // Questions marked wrong before (by hand or by an AI) are chosen already.
  useEffect(() => {
    let alive = true;
    void gradeNotes(id).then((n) => {
      if (!alive) return;
      const by = new Map<string, Box[]>();
      const said = settle([...n.ai].flatMap(([k, items]) => marksOf(items, k, 1, "ai")), n.hand);
      for (const m of said) if (m.verdict === "wrong" && m.box && !n.added.has(m.id)) by.set(m.key, [...(by.get(m.key) ?? []), m.box]);
      setWrong(by);
    });
    return () => {
      alive = false;
    };
  }, [id]);
  const pages = open?.state.pages ?? [];
  const list = useMemo<CollectPage[]>(
    () =>
      pages.map((p) => {
        const read = text.pages.find((x) => x.key === p.key);
        return { key: p.key, load: async () => (await docs.ensurePageImage(id, p.key)).uri, ...(read ? { lines: read.core.lines } : {}), wrong: wrong?.get(p.key) ?? [] };
      }),
    [pages, text.pages, wrong],
  );
  const now = pages.some((p) => p.key === key) ? key : (pages[0]?.key ?? "");
  const at = pages.findIndex((p) => p.key === now);
  if (!open || !wrong || pages.length === 0 || kept)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Stack.Screen options={{ headerShown: false }} />
        <NavBar title={t("aix.mis.pick")} />
      </View>
    );
  const subject = open.doc.meta.fields.find((f) => f.key === "subject")?.value;
  const where = (k: string) => (pages.length > 1 ? `${open.doc.title} · ${t("aix.page", { page: pages.findIndex((p) => p.key === k) + 1 })}` : open.doc.title);
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <Collect
        title={t("aix.mis.pick")}
        subtitle={pages.length > 1 ? `${open.doc.title} · ${t("common.pageOf", { page: at + 1, total: pages.length })}` : open.doc.title}
        pages={list}
        current={now}
        strip={pages.length > 1 ? <PageStrip docId={id} pages={pages} mode="one" value={[now]} onChange={(k) => setKey(k[0] ?? now)} /> : undefined}
        subject={typeof subject === "string" ? subject : ""}
        source={where}
        onDone={(count) => toast(t("aix.grade.added", { count }), { tone: "success", action: { label: t("common.open"), onPress: () => router.push("/tools/mistakes" as never) } })}
      />
    </>
  );
}
