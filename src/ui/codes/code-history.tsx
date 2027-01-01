/** Codes read before, newest first, by day. Only on this phone; as a table or text when somebody needs them. */
import { useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { CodeKind } from "../../lib/codes/content.ts";
import type { CodeRecord } from "../../lib/codes/history.ts";
import { lineOf } from "../../lib/codes/content.ts";
import { codeText, codeWorkbook, readEntry, type CodeEntry } from "../../lib/codes/table.ts";
import { XLSX_MIME } from "../../lib/office/table-book.ts";
import { hasWords } from "../../lib/search.ts";
import { isoDate } from "../../lib/time.ts";
import { forgetCodes, useCodeHistory } from "../../native/codes.ts";
import { writeCacheFile } from "../../native/files.ts";
import { shareFiles } from "../../native/share.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile } from "../art.tsx";
import { ask } from "../ask.tsx";
import { useColumn } from "../column.tsx";
import { toastError } from "../errors.ts";
import { Canvas } from "../ground.tsx";
import { Chip, ChipRow, EmptyState, IconButton, MenuList, SearchField, Sheet, Txt } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { Press } from "../press.tsx";
import { pageInset, useTheme } from "../theme.ts";
import { kindName, KINDS } from "./kinds.ts";

type Row = { day: string } | { entry: CodeEntry };
/** From here on a search field helps more than it takes. */
const MANY = 12;

export function CodeHistory({ onBack, onOpen }: { onBack: () => void; onOpen: (record: CodeRecord, entry: CodeEntry) => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const records = useCodeHistory();
  const [kind, setKind] = useState<CodeKind | "all">("all");
  const [query, setQuery] = useState("");
  const [out, setOut] = useState(false);
  const all = useMemo(() => records.map(readEntry), [records]);
  const kinds = useMemo(() => (Object.keys(KINDS) as CodeKind[]).filter((k) => all.some((e) => e.content.kind === k)), [all]);
  const now = kind !== "all" && kinds.includes(kind) ? kind : "all";
  const words = query.trim();
  const shown = useMemo(() => all.filter((e) => (now === "all" || e.content.kind === now) && hasWords(`${lineOf(e.content)} ${e.record.text}`, words)), [all, now, words]);
  const rows = useMemo(() => {
    const list: Row[] = [];
    let day = "";
    for (const entry of shown) {
      const d = entry.record.at.slice(0, 10);
      if (d !== day) list.push({ day: (day = d) });
      list.push({ entry });
    }
    return list;
  }, [shown]);
  const today = isoDate();
  const yesterday = isoDate(new Date(Date.now() - 86_400_000));
  const dayName = (d: string) => (d === today ? t("cd.today") : d === yesterday ? t("cd.yesterday") : i18n.date(d, "medium"));

  /** The sheet has to be gone before the system's window opens. */
  const send = (ending: "xlsx" | "txt") => {
    setOut(false);
    setTimeout(() => {
      void (async () => {
        const name = `${t("cd.file")} ${today}.${ending}`;
        const book = () =>
          codeWorkbook(shown, {
            sheet: t("cd.file"),
            time: t("cd.col.time"),
            kind: t("cd.col.kind"),
            content: t("cd.col.content"),
            code: now === "invoice" ? t("cd.inv.code") : t("cd.col.code"),
            number: t("cd.inv.number"),
            date: t("cd.inv.date"),
            seller: t("cd.inv.seller"),
            buyer: t("cd.inv.buyer"),
            amount: t("cd.pay.amount"),
            total: t("cd.col.sum"),
            kindName: (k) => kindName(t, k),
          });
        const uri = await writeCacheFile(ending === "xlsx" ? book() : codeText(shown), "codes", name);
        await shareFiles([{ uri, name, mime: ending === "xlsx" ? XLSX_MIME : "text/plain" }]);
      })().catch((e: unknown) => toastError(t, e));
    }, 330);
  };
  const clear = () => {
    setOut(false);
    setTimeout(
      () =>
        ask(t("cd.clear"), t("cd.clear.d", { count: records.length }), [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("common.delete"),
            style: "destructive",
            onPress: () => {
              forgetCodes();
              onBack();
            },
          },
        ]),
      330,
    );
  };

  return (
    <Canvas>
      <NavBar title={t("cd.history")} subtitle={shown.length > 0 ? t("cd.count", { count: shown.length }) : undefined} onBack={onBack} actions={<IconButton icon="share" size={44} label={t("cd.out")} disabled={shown.length === 0} onPress={() => setOut(true)} />} />
      <FlatList
        data={rows}
        keyExtractor={(r) => ("day" in r ? r.day : r.entry.record.id)}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingBottom: insets.bottom + 24 }}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingTop: 4, paddingBottom: 4 }}>
            {records.length > MANY ? <SearchField label={t("cd.search")} value={query} onChangeText={setQuery} placeholder={t("cd.search")} /> : null}
            {kinds.length > 1 ? (
              <ChipRow scroll>
                <Chip label={t("cd.all")} selected={now === "all"} onPress={() => setKind("all")} />
                {kinds.map((k) => (
                  <Chip key={k} label={kindName(t, k)} selected={now === k} onPress={() => setKind(k)} />
                ))}
              </ChipRow>
            ) : null}
          </View>
        }
        ListEmptyComponent={<EmptyState compact icon={words ? "search" : "qrCode"} title={t(words ? "cd.search.none" : "cd.history.none")} />}
        renderItem={({ item }) =>
          "day" in item ? (
            <Txt v="footnote" color={c.textSecondary} weight="600" header style={{ paddingTop: 16, paddingBottom: 6 }}>
              {dayName(item.day)}
            </Txt>
          ) : (
            <Entry entry={item.entry} onPress={() => onOpen(item.entry.record, item.entry)} />
          )
        }
      />
      <Sheet visible={out} onClose={() => setOut(false)} title={t("cd.out")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "table", label: t("cd.out.table"), onPress: () => send("xlsx") },
            { icon: "text", label: t("cd.out.text"), onPress: () => send("txt") },
            { icon: "trash", label: t("cd.clear"), danger: true, onPress: clear },
          ]}
        />
      </Sheet>
    </Canvas>
  );
}

function Entry({ entry: { record, content }, onPress }: { entry: CodeEntry; onPress: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const { icon, hue } = KINDS[content.kind];
  const title = lineOf(content) || kindName(t, content.kind);
  const amount = content.kind === "invoice" && content.invoice.amount !== undefined ? i18n.money(content.invoice.amount, content.invoice.format === "tw_einvoice" ? "TWD" : "CNY") : null;
  const time = record.at.slice(11, 16);
  return (
    <Press accessibilityRole="button" accessibilityLabel={[title, kindName(t, content.kind), amount, time].filter(Boolean).join(", ")} onPress={onPress} feedback="highlight" style={{ minHeight: 64, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 14, flexDirection: "row", alignItems: "center", gap: 14, overflow: "hidden" }}>
      <HueTile icon={icon} hue={hue} size={40} />
      <View style={{ flex: 1, gap: 1 }}>
        <Txt v="body" lines={1} weight="500" tabular={content.kind === "product" || content.kind === "book" || content.kind === "invoice"}>
          {title}
        </Txt>
        <Txt v="footnote" lines={1} color={c.textSecondary}>
          {content.kind === "invoice" && content.half ? t("cd.inv.half") : kindName(t, content.kind)}
        </Txt>
      </View>
      <View style={{ alignItems: "flex-end", gap: 1 }}>
        {amount ? (
          <Txt v="subhead" weight="600" tabular>
            {amount}
          </Txt>
        ) : null}
        <Txt v="footnote" color={c.textTertiary} tabular>
          {time}
        </Txt>
      </View>
    </Press>
  );
}
