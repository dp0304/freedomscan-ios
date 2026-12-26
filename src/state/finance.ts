/** Reads invoices or a bank statement from documents: text, QR codes, then what the numbers mean. */
import type { BankStatement } from "@freedomscan/ocr";
import { useEffect, useState } from "react";
import { fillIn } from "../lib/finance/filed.ts";
import type { FinanceKind } from "../lib/finance/kind.ts";
import type { FinancePage, PageSize, ReadInvoiceResult } from "../lib/finance/types.ts";
import { readCodes } from "../native/codes.ts";
import { docs } from "../native/docs.ts";
import { engine, isCancelled } from "../native/engine/index.ts";
import { pageMark, readPage } from "../native/office.ts";
import { useApp } from "./app.tsx";

export interface PageRef {
  docId: string;
  key: string;
  size: PageSize;
}
export interface FinanceRead {
  pages: PageRef[];
  invoices: ReadInvoiceResult[];
  statement: BankStatement | null;
}
export type FinanceState = { phase: "reading"; done: number; total: number } | { phase: "ready"; read: FinanceRead } | { phase: "error"; error: unknown };

/** The last answer: going back and in again shows it at once. */
let last: { mark: string; read: FinanceRead } | null = null;

export function useFinance(kind: FinanceKind, ids: readonly string[]): FinanceState & { again: () => void } {
  const { library } = useApp();
  const [state, setState] = useState<FinanceState>({ phase: "reading", done: 0, total: 0 });
  const [n, setN] = useState(0);
  const list = ids.join();
  useEffect(() => {
    if (!library) return;
    const stop = new AbortController();
    const say = (s: FinanceState) => !stop.signal.aborted && setState(s);
    /** Together with what is known of the documents since they were filed. */
    const done = async (read: FinanceRead) => {
      const known = new Map(await Promise.all(ids.map(async (id) => [id, (await library.repo.getDocument(id))?.meta] as const)));
      say({ phase: "ready", read: { ...read, invoices: fillIn(read.invoices, read.pages, (id) => known.get(id)) } });
    };
    void (async () => {
      const open = await Promise.all(ids.map(async (id) => ({ id, pages: (await docs.state(id)).pages })));
      const markOf = async () => `${kind}|${(await Promise.all(ids.map(async (id) => `${id}:${(await docs.state(id)).pages.map(pageMark).join()}`))).join("|")}`;
      if (last && last.mark === (await markOf())) return done(last.read);
      const total = open.reduce((sum, d) => sum + d.pages.length, 0);
      let count = 0;
      say({ phase: "reading", done: count, total });
      const read: FinancePage[][] = [];
      for (const d of open) {
        const pages: FinancePage[] = [];
        for (const p of d.pages) {
          if (stop.signal.aborted) return;
          const { page } = await readPage(d.id, p.key);
          // The code on an invoice says number, date and sum without a doubt.
          const qr = kind === "invoice" ? (await readCodes((await docs.ensurePageImage(d.id, p.key)).uri, { kinds: ["qr"] }).catch(() => [])).map((c) => c.text) : [];
          pages.push({ page, ...(qr.length > 0 ? { qr } : {}) });
          say({ phase: "reading", done: ++count, total });
        }
        read.push(pages);
      }
      const refs = open.flatMap((d) => d.pages.map((p) => ({ docId: d.id, key: p.key })));
      const withSizes = (sizes: PageSize[]): PageRef[] => refs.map((r, i) => ({ ...r, size: sizes[i] as PageSize }));
      const o = { signal: stop.signal };
      const out: FinanceRead =
        kind === "invoice"
          ? await engine.call("finance.invoices", { docs: read }, o).then((r) => ({ pages: withSizes(r.sizes), invoices: r.invoices, statement: null }))
          : await engine.call("finance.statement", { pages: read.flat() }, o).then((r) => ({ pages: withSizes(r.sizes), invoices: [], statement: r.statement }));
      last = { mark: await markOf(), read: out };
      await done(out);
    })().catch((error: unknown) => {
      if (!isCancelled(error)) say({ phase: "error", error });
    });
    return () => stop.abort();
  }, [library, kind, list, n]);
  return { ...state, again: () => setN((x) => x + 1) };
}
