/** Every day the app watches: coming up, later, passed. */
import type { ReminderSpec } from "@freedomscan/schema";
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { splitName } from "../src/lib/doc-line.ts";
import type { DocumentRecord, ReminderRecord } from "../src/lib/library/types.ts";
import { isSpecOf } from "../src/lib/reminders.ts";
import { addDays, isoDate } from "../src/lib/time.ts";
import { allowReminders, changeReminders } from "../src/native/reminders.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { Panel, SectionTitle } from "../src/ui/art.tsx";
import { toastError } from "../src/ui/errors.ts";
import { Banner, Button, EmptyState, IconButton } from "../src/ui/kit.tsx";
import { BarScreen } from "../src/ui/nav-bar.tsx";
import { ReminderRow, ReminderSheet } from "../src/ui/reminders.tsx";
import { useTheme } from "../src/ui/theme.ts";

interface Item {
  key: string;
  day: string;
  title: string;
  sub: string;
  /** Reviews of the mistakes book are one line a day, however many questions there are. */
  row: ReminderRecord | null;
}

export default function Reminders() {
  const app = useApp();
  const { t, library, settings } = app;
  const { c } = useTheme();
  const [open, setOpen] = useState<{ doc: DocumentRecord; at: number } | null>(null);
  const [shown, setShown] = useState(false);
  const items = useLibraryQuery(
    async (): Promise<Item[] | null> => {
      if (!library) return null;
      const out: Item[] = [];
      const reviews = new Map<string, number>();
      for (const r of await library.repo.listReminders()) {
        if (r.kind === "mistake_review") reviews.set(r.dueDate, (reviews.get(r.dueDate) ?? 0) + 1);
        else if (r.kind !== "custom") out.push({ key: r.id, day: r.dueDate, title: t(`reminder.${r.kind}`), sub: splitName(r.title).name, row: r });
        else {
          const doc = r.documentId ? await library.repo.getDocument(r.documentId) : null;
          out.push({ key: r.id, day: r.dueDate, title: splitName(r.title).name, sub: doc && doc.title !== r.title ? splitName(doc.title).name : "", row: r });
        }
      }
      for (const [day, count] of reviews) out.push({ key: `review.${day}`, day, title: t("reminder.mistake_review"), sub: t("rm.reviews", { count }), row: null });
      return out.sort((a, b) => a.day.localeCompare(b.day));
    },
    [library, t],
    null,
  );
  const today = isoDate(new Date());
  const month = isoDate(addDays(new Date(), 30));
  const groups: { key: string; list: Item[] }[] = [
    { key: "rm.soon", list: (items ?? []).filter((x) => x.day >= today && x.day <= month) },
    { key: "rm.later", list: (items ?? []).filter((x) => x.day > month) },
    // A review that was missed is still due: the book counts it.
    { key: "rm.past", list: (items ?? []).filter((x) => x.day < today && x.row).reverse() },
  ];
  const add = () => router.push({ pathname: "/pick", params: { tool: "remind" } } as never);
  const press = async (x: Item) => {
    if (!x.row) return router.push("/tools/mistakes" as never);
    const row = x.row;
    const doc = row.documentId ? await library?.repo.getDocument(row.documentId) : null;
    if (!doc) return;
    const at = doc.meta.reminders.findIndex((s, i) => isSpecOf(row, s, i));
    if (at < 0 || (x.day < today && row.kind !== "custom")) return router.push({ pathname: "/document/[id]", params: { id: doc.id } });
    setOpen({ doc, at });
    setShown(true);
  };
  const toggle = (row: ReminderRecord, enabled: boolean) => {
    if (!row.documentId) return;
    void changeReminders(app, row.documentId, (now) => now.map((s: ReminderSpec, i) => (isSpecOf(row, s, i) ? { ...s, enabled } : s))).catch((e: unknown) => toastError(t, e));
  };
  return (
    <>
      <BarScreen bar={{ title: t("rm.title"), actions: <IconButton icon="plus" label={t("rm.add")} onPress={add} size={44} /> }}>
        {items && items.length > 0 && !settings.notifications.granted ? <Banner kind="warning" text={t("rm.off")} action={{ label: t("rm.on"), onPress: () => void allowReminders(app, true) }} /> : null}
        {items?.length === 0 ? (
          <EmptyState icon="alarm" title={t("rm.empty")} body={t("rm.empty.body")}>
            <Button icon="plus" title={t("rm.add")} onPress={add} />
          </EmptyState>
        ) : null}
        {groups
          .filter((g) => g.list.length > 0)
          .map((g) => (
            <View key={g.key}>
              <SectionTitle title={t(g.key)} />
              <Panel style={{ overflow: "hidden", paddingVertical: 2 }}>
                {g.list.map((x, i) => (
                  <View key={x.key}>
                    {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 76 }} /> : null}
                    <ReminderRow day={x.day} title={x.title} sub={x.sub} on={x.row?.enabled !== false} onPress={() => void press(x)} onToggle={x.row ? (v) => toggle(x.row as ReminderRecord, v) : null} />
                  </View>
                ))}
              </Panel>
            </View>
          ))}
      </BarScreen>
      {open ? <ReminderSheet key={`${open.doc.id}.${open.at}`} doc={open.doc} at={shown ? open.at : null} about onClose={() => setShown(false)} /> : null}
    </>
  );
}
