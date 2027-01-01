/** A bank statement as numbers (銀行流水): in and out, the balance over time, and every booking to search and check. */
import { typedNumber } from "@freedomscan/core";
import type { BankStatement, StatementRow } from "@freedomscan/ocr";
import { curveOf, editStatement, rowKey, rowsOf, signed, type RowEdit, type RowFilter, type StatementEdit } from "@freedomscan/ocr/finance";
import { useMemo, useState, type ReactElement } from "react";
import { FlatList, View } from "react-native";
import { noteRow, useFinanceNotes } from "../../native/finance-notes.ts";
import type { FinanceRead, PageRef } from "../../state/finance.ts";
import { useApp } from "../../state/app.tsx";
import { Panel } from "../art.tsx";
import { useColumn } from "../column.tsx";
import { Icon } from "../icons.tsx";
import { Button, Chip, ChipRow, SearchField, Segmented, Sheet, TextField, Txt, useKeyboardHeight } from "../kit.tsx";
import { DateField } from "../pictures/slot-form.tsx";
import { Press } from "../press.tsx";
import { pageInset, radius, SEAM, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { BalanceCurve } from "./balance-curve.tsx";
import { DoubtCard, type DoubtAction } from "./doubt-card.tsx";
import { PageCrop } from "./page-crop.tsx";

const NOTHING: StatementEdit = {};
export interface CheckedStatement {
  /** The document its corrections are kept with. */
  docId: string;
  statement: BankStatement;
  pages: PageRef[];
}
export function useCheckedStatement(read: FinanceRead | null): CheckedStatement | null {
  const notes = useFinanceNotes();
  const docId = read?.pages[0]?.docId ?? "";
  const edit = notes.rows[docId] ?? NOTHING;
  return useMemo(() => (read?.statement ? { docId, statement: editStatement(read.statement, edit), pages: read.pages } : null), [read, edit]);
}

/** Whole amounts without cents only when the statement has none at all. */
function useMoney(s: BankStatement): (n: number, sign?: boolean) => string {
  const { i18n } = useApp();
  const whole = useMemo(() => s.rows.every((r) => [r.debit, r.credit, r.balance].every((n) => n === undefined || Number.isInteger(n))), [s]);
  const digits = whole ? 0 : 2;
  return (n, sign) => `${sign && n > 0 ? "+" : n < 0 ? "−" : ""}${i18n.number(Math.abs(n), { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function StatementView({ checked, bottom, width }: { checked: CheckedStatement; bottom: number; width: number }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const { statement: s, docId, pages } = checked;
  const [filter, setFilter] = useState<RowFilter>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<StatementRow | null>(null);
  // Whoever searches wants to see what is found: the summary makes room, or the rows would lie behind the keyboard.
  const [typing, setTyping] = useState(false);
  const keyboard = useKeyboardHeight();
  const searching = query !== "" || (typing && keyboard > 0);
  const money = useMoney(s);
  const now: RowFilter = filter === "doubt" && s.flagged === 0 ? "all" : filter;
  const rows = useMemo(() => rowsOf(s, now, query), [s, now, query]);
  const curve = useMemo(() => curveOf(s), [s]);
  const period = [s.periodStart?.value, s.periodEnd?.value].filter((d): d is string => Boolean(d)).map((d) => i18n.date(d, "medium"));
  const account = s.account?.value.replace(/\s/g, "");
  const inner = width - pageInset * 2 - 36;
  const head: ReactElement = (
    <View style={{ gap: 16, paddingBottom: 8 }}>
      {searching ? null : (
        <Panel style={{ padding: 18, gap: 16 }}>
          <View style={{ gap: 2 }}>
            <Txt v="headline" lines={2}>
              {[s.bank?.value ?? t("fi.st.title"), account ? `···${account.slice(-4)}` : null].filter(Boolean).join(" ")}
            </Txt>
            <Txt v="footnote" color={c.textSecondary} lines={2} tabular>
              {[[...new Set(period)].join(" – "), s.currency].filter(Boolean).join(" · ")}
            </Txt>
          </View>
          <View style={{ flexDirection: "row", gap: 16 }}>
            {(
              [
                ["fi.st.in", s.totals.credit, s.totals.creditCount],
                ["fi.st.out", s.totals.debit, s.totals.debitCount],
              ] as const
            ).map(([label, sum, count]) => (
              <View key={label} style={{ flex: 1, gap: 2 }}>
                <Txt v="footnote" color={c.textSecondary} lines={1} tabular>
                  {`${t(label)} · ${t("fi.st.count", { count })}`}
                </Txt>
                <Txt v="title" tabular lines={1} style={{ fontSize: 22, lineHeight: 30 }}>
                  {money(sum)}
                </Txt>
              </View>
            ))}
          </View>
          {curve.length > 1 ? <BalanceCurve points={curve} width={inner} money={money} /> : null}
          {s.checks.length > 0 && s.flagged === 0 && s.checks.every((x) => x.ok) ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="checkCircle" size={18} color={c.success} />
              <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
                {t("fi.st.fits")}
              </Txt>
            </View>
          ) : null}
        </Panel>
      )}
      {searching ? null : <NextRow s={s} docId={docId} pages={pages} money={money} onOpen={setOpen} />}
      <View style={{ gap: 10 }}>
        {s.rows.length > 8 ? <SearchField label={t("fi.st.search")} value={query} onChangeText={setQuery} placeholder={t("fi.st.search")} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} clearLabel={t("se.clear")} /> : null}
        <ChipRow>
          {(["all", "in", "out", ...(s.flagged > 0 ? (["doubt"] as const) : [])] as RowFilter[]).map((f) => (
            <Chip key={f} label={f === "doubt" ? t("fi.look", { count: s.flagged }) : t(`fi.st.f.${f}`)} selected={now === f} onPress={() => setFilter(f)} />
          ))}
        </ChipRow>
      </View>
    </View>
  );
  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(r, i) => `${rowKey(r)}|${i}`}
        ListHeaderComponent={head}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={12}
        contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 12, paddingBottom: Math.max(bottom, keyboard + 16) }}
        ListEmptyComponent={
          <Txt v="secondary" color={c.textSecondary} center style={{ paddingVertical: 28 }}>
            {t("fi.st.none")}
          </Txt>
        }
        renderItem={({ item, index }) => <Row row={item} first={index === 0} last={index === rows.length - 1} day={item.date !== rows[index - 1]?.date} money={money} onPress={() => setOpen(item)} />}
      />
      <RowSheet row={open} docId={docId} pages={pages} money={money} onClose={() => setOpen(null)} />
    </>
  );
}

function Row({ row: r, first, last, day, money, onPress }: { row: StatementRow; first: boolean; last: boolean; /** The first of its day carries the date. */ day: boolean; money: (n: number, sign?: boolean) => string; onPress: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const amount = signed(r);
  const what = r.counterparty || r.summary || r.memo || t("fi.st.booking");
  const more = r.counterparty && r.summary ? r.summary : r.memo && r.memo !== what ? r.memo : null;
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={[r.date ? i18n.date(r.date, "medium") : null, what, amount !== undefined ? money(amount, true) : null, r.issues.length > 0 ? t("fi.doubt") : null].filter(Boolean).join(", ")}
      onPress={onPress}
      feedback="highlight"
      style={{ minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8, marginTop: first ? 0 : SEAM, backgroundColor: c.surface, borderTopLeftRadius: first ? radius.card : 0, borderTopRightRadius: first ? radius.card : 0, borderBottomLeftRadius: last ? radius.card : 0, borderBottomRightRadius: last ? radius.card : 0, overflow: "hidden" }}
    >
      <Txt v="footnote" color={c.textSecondary} tabular style={{ width: 40 }}>
        {day && r.date ? `${Number(r.date.slice(5, 7))}/${Number(r.date.slice(8, 10))}` : ""}
      </Txt>
      <View style={{ flex: 1, gap: 1 }}>
        <Txt v="body" lines={1}>
          {what}
        </Txt>
        {r.issues.length > 0 ? (
          <Txt v="footnote" lines={1} color={c.warning}>
            {t(`fi.st.why.${r.issues[0] as string}.s`)}
          </Txt>
        ) : more ? (
          <Txt v="footnote" lines={1} color={c.textSecondary}>
            {more}
          </Txt>
        ) : null}
      </View>
      <View style={{ alignItems: "flex-end", gap: 1 }}>
        <Txt v="body" weight="600" tabular color={amount !== undefined && amount > 0 ? c.success : c.text}>
          {amount !== undefined ? money(amount, true) : "—"}
        </Txt>
        {r.balance !== undefined ? (
          <Txt v="caption" color={c.textTertiary} tabular>
            {money(r.balance)}
          </Txt>
        ) : null}
      </View>
    </Press>
  );
}

/** Rows that don't add up, one after the other. The number that would fit is one tap away. */
function NextRow({ s, docId, pages, money, onOpen }: { s: BankStatement; docId: string; pages: readonly PageRef[]; money: (n: number, sign?: boolean) => string; onOpen: (r: StatementRow) => void }) {
  const { t, i18n } = useApp();
  const r = s.rows.find((x) => x.issues.length > 0);
  const page = r ? pages[r.page - 1] : undefined;
  if (!r || !page) return null;
  const amount = signed(r);
  const issue = r.issues[0] as string;
  const set = (e: RowEdit) => noteRow(docId, rowKey(r), e);
  const actions: DoubtAction[] = [
    { icon: "edit", label: t("fi.change"), onPress: () => onOpen(r) },
    ...(r.expectedBalance !== undefined ? [{ label: t("fi.use", { value: money(r.expectedBalance) }), main: true, onPress: () => set({ balance: r.expectedBalance as number }) }] : []),
    { icon: "check", label: t("fi.right"), main: r.expectedBalance === undefined, onPress: () => set({ ok: true }) },
  ];
  return (
    <DoubtCard
      page={page}
      box={r.box}
      strip
      label={[r.date ? i18n.date(r.date, "medium") : null, r.counterparty || r.summary].filter(Boolean).join(" · ")}
      value={[amount !== undefined ? money(amount, true) : "—", r.balance !== undefined ? t("fi.st.balance", { amount: money(r.balance) }) : null].filter(Boolean).join("   ")}
      why={t(`fi.st.why.${issue}`, { amount: r.expectedBalance !== undefined ? money(r.expectedBalance) : "" })}
      left={s.flagged}
      actions={actions}
    />
  );
}

function RowSheet({ row, docId, pages, money, onClose }: { row: StatementRow | null; docId: string; pages: readonly PageRef[]; money: (n: number, sign?: boolean) => string; onClose: () => void }) {
  const { t } = useApp();
  const [shown, setShown] = useState(row);
  if (row && row !== shown) setShown(row);
  if (!shown) return null;
  return (
    <Sheet visible={row !== null} onClose={onClose} title={t("fi.st.booking")} closeLabel={t("common.close")}>
      <RowForm key={rowKey(shown)} row={shown} docId={docId} page={pages[shown.page - 1] ?? pages[0]!} money={money} onClose={onClose} />
    </Sheet>
  );
}

function RowForm({ row: r, docId, page, money, onClose }: { row: StatementRow; docId: string; page: PageRef; money: (n: number) => string; onClose: () => void }) {
  const { t, i18n } = useApp();
  const plain = (n: number | undefined) => (n === undefined ? "" : money(Math.abs(n)));
  const [width, setWidth] = useState(0);
  const [date, setDate] = useState(r.date ?? null);
  const [way, setWay] = useState<"in" | "out">(r.credit !== undefined ? "in" : "out");
  const [amount, setAmount] = useState(plain(r.debit ?? r.credit));
  const [balance, setBalance] = useState(`${r.balance !== undefined && r.balance < 0 ? "-" : ""}${plain(r.balance)}`);
  const [summary, setSummary] = useState(r.summary ?? "");
  const [who, setWho] = useState(r.counterparty ?? "");
  const [sum, rest] = [typedNumber(amount, i18n.locale), typedNumber(balance, i18n.locale)];
  const bad = { amount: sum === null || sum < 0, balance: balance.trim() !== "" && rest === null };
  const save = () => {
    const next = sum === null ? undefined : way === "out" ? -sum : sum;
    noteRow(docId, rowKey(r), {
      ...(date && date !== r.date ? { date } : {}),
      ...(next !== undefined && next !== signed(r) ? { amount: next } : {}),
      ...(rest !== (r.balance ?? null) ? { balance: rest } : {}),
      ...(summary.trim() !== (r.summary ?? "") ? { summary: summary.trim() } : {}),
      ...(who.trim() !== (r.counterparty ?? "") ? { counterparty: who.trim() } : {}),
    });
    onClose();
  };
  return (
    <View style={{ gap: 16, paddingTop: 2 }}>
      <View onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))} style={{ height: 104 }}>
        {width > 0 ? <PageCrop page={page} box={r.box} width={width} height={104} strip /> : null}
      </View>
      <Segmented<"in" | "out">
        value={way}
        onChange={setWay}
        options={[
          { value: "out", label: t("fi.st.out") },
          { value: "in", label: t("fi.st.in") },
        ]}
      />
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <TextField label={t("fi.st.amount")} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" error={amount.trim() !== "" && bad.amount ? t("fi.e.number") : null} />
        </View>
        <View style={{ flex: 1 }}>
          <TextField label={t("fi.st.rest")} value={balance} onChangeText={setBalance} keyboardType="numbers-and-punctuation" error={bad.balance ? t("fi.e.number") : null} />
        </View>
      </View>
      <DateField label={t("fi.f.date")} value={date} onChange={(d) => setDate(d ?? null)} />
      <TextField label={t("fi.st.who")} value={who} onChangeText={setWho} />
      <TextField label={t("fi.st.what")} value={summary} onChangeText={setSummary} />
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button
          kind="secondary"
          icon="trash"
          title={t("common.delete")}
          onPress={() => {
            const key = rowKey(r);
            noteRow(docId, key, { gone: true });
            onClose();
            setTimeout(() => toast(t("fi.st.dropped"), { label: t("common.undo"), onPress: () => noteRow(docId, key, { gone: false }) }), 340);
          }}
          style={{ flex: 1 }}
        />
        <Button title={t("common.done")} disabled={bad.amount || bad.balance} onPress={save} style={{ flex: 1.6 }} />
      </View>
      {r.issues.length > 0 ? (
        <Button
          kind="text"
          size="sm"
          title={t("fi.right")}
          onPress={() => {
            noteRow(docId, rowKey(r), { ok: true });
            onClose();
          }}
        />
      ) : null}
    </View>
  );
}
