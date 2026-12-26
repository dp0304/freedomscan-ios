/**
 * Invoices (`?kind=invoice`) and bank statements (`?kind=statement`) as numbers to check and to take
 * along as an Excel file. `?ids=a,b`: several documents, a pile of invoices.
 */
import { invoiceCsv, isEmpty, settled, statementCsv } from "@freedomscan/ocr/finance";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { financeKind, type FinanceKind } from "../../../src/lib/finance/kind.ts";
import { fileName } from "../../../src/lib/pictures/names.ts";
import { pageLang } from "../../../src/lib/pictures/lang.ts";
import { MIME, type OutFile } from "../../../src/native/deliver.ts";
import { engine } from "../../../src/native/engine/index.ts";
import { writeCacheFile } from "../../../src/native/files.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { useFinance } from "../../../src/state/finance.ts";
import { Scene } from "../../../src/ui/art.tsx";
import { useColumn } from "../../../src/ui/column.tsx";
import { useDelivery } from "../../../src/ui/deliver.tsx";
import { errorText, toastError } from "../../../src/ui/errors.ts";
import { BlankPage, InvoiceFields, Invoices, NextDoubt, useCheckedInvoices } from "../../../src/ui/finance/invoices.tsx";
import { StatementView, useCheckedStatement } from "../../../src/ui/finance/statement.tsx";
import { BottomBar, Button, EmptyState, IconButton, MenuList, Sheet, Txt } from "../../../src/ui/kit.tsx";
import { goBack, NavBar } from "../../../src/ui/nav-bar.tsx";
import { useJob } from "../../../src/ui/pictures/use-render.ts";
import { ProgressBar } from "../../../src/ui/progress.tsx";
import { useTheme } from "../../../src/ui/theme.ts";
import { ToolScreen } from "../../../src/ui/tool.tsx";
import { useBack } from "../../../src/ui/use-back.ts";

export default function Finance() {
  const { id, kind: asked, ids } = useLocalSearchParams<{ id: string; kind?: string; ids?: string }>();
  const { t, i18n, locale } = useApp();
  const { c } = useTheme();
  const { width } = useColumn();
  const [own, setKind] = useState<FinanceKind | null>(null);
  const list = ids ? ids.split(",").filter(Boolean) : [id];
  const open = useDocument(id);
  const kind = financeKind(asked, list.length === 1 ? open?.doc.type : undefined, own);
  const delivery = useDelivery(open?.doc);
  const job = useJob();
  const state = useFinance(kind, list);
  const read = state.phase === "ready" ? state.read : null;
  const invoices = useCheckedInvoices(kind === "invoice" ? read : null);
  const checked = useCheckedStatement(kind === "statement" ? read : null);
  const [at, setAt] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const one = invoices.find((x) => x.id === at) ?? null;
  useBack(one ? () => setAt(null) : null);

  const name = t(kind === "invoice" ? "tool2.invoice" : "tool2.statement");
  const title = open?.doc.title ?? name;
  const [good, blank] = kind === "invoice" ? [invoices.filter((x) => !isEmpty(x.invoice)), invoices.filter((x) => isEmpty(x.invoice))] : [[], []];
  const nothing = read !== null && (kind === "invoice" ? good.length === 0 : (checked?.statement.rows.length ?? 0) === 0);
  const fileTitle = fileName(`${title} ${name}`);

  const make = async (format: "xlsx" | "csv", signal: AbortSignal): Promise<OutFile> => {
    const sheet = `${fileTitle}.${format}`;
    if (format === "xlsx") {
      const f = await engine.call("finance.book", { ...(checked ? { statements: [checked.statement] } : { invoices: good.map((x) => settled(x.invoice, x.edit)) }), title, language: pageLang(locale) }, { signal });
      return { uri: f.uri, name: sheet, mime: MIME.xlsx };
    }
    const text = checked
      ? statementCsv(checked.statement, [t("fi.f.date"), t("fi.st.time"), t("fi.st.what"), t("fi.st.who"), t("fi.st.amount"), t("fi.st.rest"), t("fi.f.remarks"), t("fi.st.ref")])
      : invoiceCsv(good.map((x) => x.invoice), (f) => t(`fi.f.${f}`));
    return { uri: await writeCacheFile(text, "finance", sheet), name: sheet, mime: MIME.csv };
  };
  const run = (what: "save" | "share", format: "xlsx" | "csv" = "xlsx") =>
    void job
      .run(`${what}.${format}`, async (signal) => {
        const f = await make(format, signal);
        if (!signal.aborted) await (what === "save" ? delivery.save([f]) : delivery.share([f]));
      })
      .catch((e: unknown) => toastError(t, e, title));

  if (open === null)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={name} />
        <EmptyState icon="doc" title={t("er.gone")} />
      </View>
    );
  if (state.phase !== "ready" || nothing)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={name} subtitle={open?.doc.title} />
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 20, paddingHorizontal: 32, paddingBottom: 80 }}>
          <Scene name={kind} width={Math.min(260, width - 96)} />
          {state.phase === "reading" ? (
            <>
              <Txt v="headline" center>
                {state.total > 1 ? t("fi.reading.of", { page: i18n.number(Math.min(state.total, state.done + 1)), total: i18n.number(state.total) }) : t("fi.reading")}
              </Txt>
              <ProgressBar value={state.total > 1 ? state.done / state.total : null} width={200} />
            </>
          ) : (
            <>
              <Txt v="headline" center>
                {state.phase === "error" ? errorText(t, state.error) : t(`fi.nothing.${kind}`)}
              </Txt>
              <View style={{ gap: 10, alignSelf: "stretch" }}>
                {state.phase === "error" ? <Button title={t("fi.again")} onPress={state.again} /> : <Button title={t(kind === "invoice" ? "fi.as.statement" : "fi.as.invoice")} onPress={() => setKind(kind === "invoice" ? "statement" : "invoice")} />}
                {state.phase === "error" ? null : <Button kind="tonal" icon="table" title={t("fi.as.table")} onPress={() => router.replace(`/doc/${id}/convert?to=xlsx` as never)} />}
              </View>
            </>
          )}
        </View>
      </View>
    );

  const bar = (
    <View style={{ flexDirection: "row", gap: 10 }}>
      <Button kind="secondary" icon="share" title={t("common.share")} loading={job.running === "share.xlsx"} disabled={job.running !== null} onPress={() => run("share")} style={{ flex: 1 }} />
      <Button kind="hero" icon="download" title={t("fi.save")} loading={job.running === "save.xlsx"} disabled={job.running !== null} onPress={() => run("save")} style={{ flex: 1.5 }} />
    </View>
  );
  const actions = <IconButton icon="more" size={44} label={t("common.more")} onPress={() => setMore(true)} />;
  /** The sheet has to be gone before another window opens. */
  const after = (fn: () => void) => {
    setMore(false);
    setTimeout(fn, 330);
  };
  const extras = (
    <>
      <Sheet visible={more} onClose={() => setMore(false)} title={name} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "text", label: t("fi.csv"), onPress: () => after(() => run("share", "csv")) },
            { icon: kind === "invoice" ? "bank" : "receipt", label: t(kind === "invoice" ? "fi.as.statement" : "fi.as.invoice"), onPress: () => after(() => (setAt(null), setKind(kind === "invoice" ? "statement" : "invoice"))) },
          ]}
        />
      </Sheet>
      {delivery.sheet}
    </>
  );
  if (kind === "statement" && checked)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <NavBar title={name} subtitle={open?.doc.title} actions={actions} />
        <View style={{ flex: 1 }}>
          <StatementView checked={checked} bottom={24} width={width} />
        </View>
        <BottomBar>{bar}</BottomBar>
        {extras}
      </View>
    );
  return (
    <>
      <ToolScreen title={one ? (one.invoice.seller.name?.value ?? (one.found ? name : t("fi.page", { page: i18n.number(one.at) }))) : name} subtitle={one ? undefined : open?.doc.title} onBack={one ? () => setAt(null) : goBack} actions={one ? undefined : actions} bar={one ? undefined : bar} gap={18}>
        {one ? (
          <>
            {one.found ? <NextDoubt list={[one]} /> : <BlankPage item={one} />}
            <InvoiceFields item={one} />
          </>
        ) : (
          <Invoices list={good} blank={blank} onOpen={setAt} />
        )}
      </ToolScreen>
      {extras}
    </>
  );
}
