/** Invoices as numbers (發票識別): the sum, what somebody should look at, and every invoice with its fields. */
import { inferCurrency, typedNumber } from "@freedomscan/core";
import { currencySymbol } from "@freedomscan/i18n";
import type { Invoice } from "@freedomscan/ocr";
import { doubles, fieldsOf, isEmpty, noteFor, sumsOf, typeOf, valueOf, type InvoiceField } from "@freedomscan/ocr/finance";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { checkedInvoices, type CheckedInvoice } from "../../lib/finance/checked.ts";
import { docs } from "../../native/docs.ts";
import { noteInvoice, useFinanceNotes } from "../../native/finance-notes.ts";
import type { FinanceRead } from "../../state/finance.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile, Panel, SectionTitle } from "../art.tsx";
import { Calendar } from "../calendar.tsx";
import { Icon } from "../icons.tsx";
import { Button, Chip, ChipRow, Sheet, TextField, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { useTheme } from "../theme.ts";
import { ZoomPaper } from "../zoom.tsx";
import { DoubtCard, type DoubtAction } from "./doubt-card.tsx";
import { PageCrop } from "./page-crop.tsx";
import { ValueRow } from "./value-row.tsx";

export function useCheckedInvoices(read: FinanceRead | null): CheckedInvoice[] {
  const { locale, region } = useApp();
  const { invoices } = useFinanceNotes();
  return useMemo(() => (read ? checkedInvoices(read, invoices, inferCurrency("", { locale, region })) : []), [read, invoices, locale, region]);
}

type Say = (v: Invoice, id: InvoiceField) => string | null;
function useSay(): Say {
  const { i18n } = useApp();
  return (v, id) => {
    const f = valueOf(v, id);
    if (!f) return null;
    if (typeof f.value === "number") return i18n.money(f.value, v.currency);
    return typeOf(id) === "date" ? i18n.date(f.value, "long") : f.value;
  };
}

/**
 * List of a pile, or the one invoice with all its fields. `blank`: pages on which none was found. They stand in their
 * place, or a sum would lack one receipt and nobody would know; opened, they can be filled in by hand.
 */
export function Invoices({ list, blank, onOpen }: { list: readonly CheckedInvoice[]; blank: readonly CheckedInvoice[]; onOpen: (id: string) => void }) {
  const { c } = useTheme();
  const twice = useMemo(() => {
    const same = doubles(list.map((x) => x.invoice));
    return new Map(list.flatMap((x, i) => (same.has(i) ? [[x.id, same.get(i)! + 1] as const] : [])));
  }, [list]);
  const [one] = list;
  const rows = [...list, ...blank].sort((a, b) => a.at - b.at);
  return (
    <>
      <Sums list={list} />
      <NextDoubt list={list} />
      {rows.length === 1 && one ? (
        <InvoiceFields item={one} />
      ) : (
        <Panel style={{ overflow: "hidden" }}>
          {rows.map((x, i) => (
            <Press key={x.id} accessibilityRole="button" onPress={() => onOpen(x.id)} feedback="highlight" style={{ minHeight: 68, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: c.border }}>
              {blank.includes(x) ? <BlankRow item={x} /> : <InvoiceRow item={x} twin={twice.get(x.id)} />}
            </Press>
          ))}
        </Panel>
      )}
    </>
  );
}

/** `twin`: it is the same as this one of the list, counted from 1. */
function InvoiceRow({ item: { invoice: v, doubts, at, found }, twin }: { item: CheckedInvoice; twin: number | undefined }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const say = useSay();
  const kind = t(`fi.kind.${v.kind}`);
  return (
    <>
      <HueTile icon="receipt" hue="amber" size={40} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="body" weight="500" lines={1}>
          {say(v, "seller") ?? (found ? kind : t("fi.page", { page: i18n.number(at) }))}
        </Txt>
        <Txt v="footnote" lines={1} color={c.textSecondary} tabular>
          {[v.date ? i18n.date(v.date.value, "medium") : null, say(v, "number")].filter(Boolean).join(" · ") || kind}
        </Txt>
        {twin || doubts.length > 0 ? (
          <Txt v="footnote" lines={1} color={c.warning}>
            {twin ? t("fi.twice", { index: i18n.number(twin) }) : t("fi.look", { count: doubts.length })}
          </Txt>
        ) : null}
      </View>
      <Txt v="headline" tabular>
        {say(v, "total") ?? "—"}
      </Txt>
    </>
  );
}

function BlankRow({ item }: { item: CheckedInvoice }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  return (
    <>
      <PageCrop page={item.pages[0]!} width={40} height={52} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="body" weight="500" lines={1}>
          {t("fi.page", { page: i18n.number(item.at) })}
        </Txt>
        <Txt v="footnote" lines={1} color={c.textSecondary}>
          {t("fi.blank")}
        </Txt>
      </View>
      <Icon name="chevron" size={20} color={c.textTertiary} />
    </>
  );
}

function Sums({ list }: { list: readonly CheckedInvoice[] }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const sums = sumsOf(list.map((x) => x.invoice));
  return (
    <Panel style={{ padding: 18, gap: 10 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Txt v="footnote" color={c.textSecondary}>
          {t("fi.f.total")}
        </Txt>
        <Txt v="footnote" color={c.textSecondary} tabular>
          {t("fi.count", { count: list.length })}
        </Txt>
      </View>
      {sums.map((s) => (
        <View key={s.currency} style={{ gap: 2 }}>
          <Txt v="title" tabular style={{ fontSize: 32, lineHeight: 40 }}>
            {i18n.money(s.total, s.currency)}
          </Txt>
          {s.tax ? (
            <Txt v="footnote" color={c.textSecondary} tabular>
              {t("fi.tax", { amount: i18n.money(s.tax, s.currency) })}
            </Txt>
          ) : null}
        </View>
      ))}
    </Panel>
  );
}

/** One doubt after the other, through the whole pile. */
export function NextDoubt({ list }: { list: readonly CheckedInvoice[] }) {
  const { t, i18n } = useApp();
  const say = useSay();
  const [editing, setEditing] = useState<{ item: CheckedInvoice; field: InvoiceField } | null>(null);
  const all = list.flatMap((item) => item.doubts.map((doubt) => ({ item, doubt })));
  const next = all[0];
  if (!next) return editing ? <FieldSheet target={editing} onClose={() => setEditing(null)} /> : null;
  const { item, doubt } = next;
  const v = item.invoice;
  const f = valueOf(v, doubt.field);
  const check = v.checks.find((x) => x.id === doubt.why);
  const shown = (x: number | string | undefined) => (typeof x === "number" ? i18n.money(x, v.currency) : (x ?? ""));
  const why = t(`fi.why.${doubt.why}`, { expected: shown(check?.expected), actual: shown(check?.actual), read: doubt.read ?? "" });
  // The words on the invoice are hard to misread: their amount is one tap away.
  const better = doubt.why === "words_match_total" && typeof check?.expected === "number" ? check.expected : null;
  const actions: DoubtAction[] = [
    { icon: "edit", label: t(f ? "fi.change" : "fi.fill"), main: !f, onPress: () => setEditing({ item, field: doubt.field }) },
    ...(better !== null ? [{ label: t("fi.use", { value: shown(better) }), main: true, onPress: () => noteInvoice(item.id, { [doubt.field]: better }) }] : []),
    ...(doubt.why === "corrected" && doubt.read ? [{ label: t("fi.asRead"), onPress: () => noteInvoice(item.id, { [doubt.field]: doubt.read }) }] : []),
    { icon: "check", label: t(f ? "fi.right" : "fi.none"), main: Boolean(f) && better === null, onPress: () => noteInvoice(item.id, { [doubt.field]: true }) },
  ];
  const page = item.pages[(f?.page ?? 1) - 1] ?? item.pages[0]!;
  return (
    <>
      <DoubtCard key={`${item.id}${doubt.field}`} page={page} box={f?.box} label={[list.length > 1 ? say(v, "seller") : null, t(`fi.f.${doubt.field}`)].filter(Boolean).join(" · ")} value={say(v, doubt.field) ?? "—"} why={why} left={all.length} actions={actions} />
      <FieldSheet target={editing} onClose={() => setEditing(null)} />
    </>
  );
}

/** A page on which nothing was found: large enough to be read by whoever fills it in. */
export function BlankPage({ item: { pages, at, invoice } }: { item: CheckedInvoice }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const [uri, setUri] = useState<string | null>(null);
  const { docId, key, size } = pages[0]!;
  useEffect(() => {
    let alive = true;
    void docs.ensurePageImage(docId, key).then(
      (p) => alive && setUri(p.uri),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [docId, key]);
  const aspect = size.width / size.height;
  const height = Math.min(400, Math.round(width / aspect));
  return (
    <View style={{ gap: 12 }}>
      <View onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))} style={{ minHeight: 160 }}>
        {width > 0 ? <ZoomPaper uri={uri} aspect={aspect} width={width} height={height} seed={key} accessibilityLabel={t("fi.page", { page: i18n.number(at) })} /> : null}
      </View>
      {isEmpty(invoice) ? (
        <Txt v="footnote" center color={c.textSecondary}>
          {t("fi.blank.why")}
        </Txt>
      ) : null}
    </View>
  );
}

export function InvoiceFields({ item }: { item: CheckedInvoice }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const say = useSay();
  const [editing, setEditing] = useState<{ item: CheckedInvoice; field: InvoiceField } | null>(null);
  const v = item.invoice;
  const good = v.checks.filter((x) => x.ok).map((x) => x.id);
  const all = fieldsOf(v);
  return (
    <>
      <View>
        {item.found ? <SectionTitle title={t(`fi.kind.${v.kind}`)} /> : null}
        <Panel style={{ overflow: "hidden", paddingVertical: 4 }}>
          {(item.found ? all : [...all].sort((a, b) => Number(b === "total") - Number(a === "total"))).map((id) => (
            <ValueRow key={id} label={t(`fi.f.${id}`)} value={say(v, id)} doubt={item.doubts.some((d) => d.field === id)} tabular={typeOf(id) !== "text" || id === "number" || id === "code"} onPress={() => setEditing({ item, field: id })} />
          ))}
        </Panel>
      </View>
      {v.items.length > 0 ? (
        <View>
          <SectionTitle title={t("fi.items")} />
          <Panel style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
            {v.items.map((x, i) => (
              <View key={i} style={{ flexDirection: "row", gap: 12, paddingVertical: 10, borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: c.border }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt v="body" lines={3}>
                    {x.name}
                  </Txt>
                  {x.quantity !== undefined || x.spec ? (
                    <Txt v="footnote" color={c.textSecondary} lines={1} tabular>
                      {[x.spec, x.quantity !== undefined ? `${i18n.number(x.quantity)}${x.unit ? ` ${x.unit}` : ""}${x.unitPrice !== undefined ? ` × ${i18n.number(x.unitPrice)}` : ""}` : null].filter(Boolean).join(" · ")}
                    </Txt>
                  ) : null}
                </View>
                <Txt v="body" tabular>
                  {x.amount !== undefined ? i18n.money(x.amount, v.currency) : ""}
                </Txt>
              </View>
            ))}
          </Panel>
        </View>
      ) : null}
      {good.length > 0 ? (
        <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 4 }}>
          <Icon name="checkCircle" size={18} color={c.success} />
          <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
            {t("fi.good", { list: good.map((id) => t(`fi.good.${id}`)).join(t("fi.and")) })}
          </Txt>
        </View>
      ) : null}
      <FieldSheet target={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function FieldSheet({ target, onClose }: { target: { item: CheckedInvoice; field: InvoiceField } | null; onClose: () => void }) {
  const { t } = useApp();
  const [shown, setShown] = useState(target);
  if (target && target !== shown) setShown(target);
  if (!shown) return null;
  return (
    <Sheet visible={target !== null} onClose={onClose} title={t(`fi.f.${shown.field}`)} closeLabel={t("common.close")}>
      <FieldForm key={`${shown.item.id}${shown.field}`} target={shown} onClose={onClose} />
    </Sheet>
  );
}

function FieldForm({ target: { item, field }, onClose }: { target: { item: CheckedInvoice; field: InvoiceField }; onClose: () => void }) {
  const { t, i18n } = useApp();
  const f = valueOf(item.invoice, field);
  const type = typeOf(field);
  const [text, setText] = useState(f ? String(f.value) : "");
  const [currency, setCurrency] = useState(item.invoice.currency);
  // Its own stands first and stays there when another one is chosen.
  const [currencies] = useState(() => [...new Set([currency, ...item.currencies])]);
  const [width, setWidth] = useState(0);
  const number = typedNumber(text, i18n.locale);
  const wrong = type === "money" && text.trim() !== "" && number === null;
  const save = (x: string | number | null) => {
    noteInvoice(item.id, { ...noteFor(item, field, x), ...(field === "total" ? { currency } : {}) });
    onClose();
  };
  const page = item.pages[(f?.page ?? 1) - 1] ?? item.pages[0]!;
  return (
    <View style={{ gap: 16, paddingTop: 2 }}>
      <View onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))} style={{ height: 124 }}>
        {width > 0 ? <PageCrop page={page} box={f?.box} width={width} height={124} look /> : null}
      </View>
      {type === "date" ? <Calendar value={text || null} onChange={setText} /> : <TextField value={text} onChangeText={setText} autoFocus={!f} accessibilityLabel={t(`fi.f.${field}`)} keyboardType={type === "money" ? "decimal-pad" : "default"} autoCapitalize="none" autoCorrect={false} multiline={field === "remarks"} error={wrong ? t("fi.e.number") : null} />}
      {field === "total" ? (
        <ChipRow scroll>
          {currencies.map((code) => (
            <Chip key={code} label={currencySymbol(code, i18n.locale)} selected={code === currency} onPress={() => setCurrency(code)} />
          ))}
        </ChipRow>
      ) : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        {f ? <Button kind="secondary" title={t("fi.clear")} onPress={() => save(null)} style={{ flex: 1 }} /> : null}
        <Button title={t("common.done")} disabled={wrong || text.trim() === ""} onPress={() => save(type === "money" ? number : text.trim())} style={{ flex: 1.6 }} />
      </View>
    </View>
  );
}

