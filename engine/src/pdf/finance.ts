/** Invoices and bank statements: read page by page, written as an Excel file from what the user has checked. */
import { readStatement, type DocPage } from "@freedomscan/ocr";
import { isEmpty, pileOf, readGroup, readSlip, type PilePage } from "@freedomscan/ocr/finance";
import { invoicesToXlsx, statementsToXlsx } from "@freedomscan/pdf/office";
import type { FinanceBook, FinancePage, InvoicesRead, ReadInvoiceResult, StatementRead } from "../../../src/lib/finance/types.ts";
import { checkpoint, writeOut, type TaskContext } from "../runtime.ts";
import { readPages } from "./office-pages.ts";

const sizeOf = (p: DocPage): InvoicesRead["sizes"][number] => ({ width: p.width, height: p.height, rotation: p.rotation });

async function invoices({ docs }: { docs: FinancePage[][] }, ctx: TaskContext): Promise<InvoicesRead> {
  const out: ReadInvoiceResult[] = [];
  const sizes: InvoicesRead["sizes"] = [];
  let before = 0;
  for (const [n, list] of docs.entries()) {
    const pages = await readPages(list.map((p) => p.page), ctx, (n + 1) / docs.length);
    sizes.push(...pages.map(sizeOf));
    const pile: PilePage[] = [];
    for (const [i, page] of pages.entries()) {
      const qr = list[i]!.qr ?? [];
      // A photo on which nothing could be read is a page of its own: behind the one before nobody would miss it.
      pile.push({ page, qr, slip: readSlip(page, qr), apart: !("pdf" in list[i]!.page) });
      await checkpoint(ctx);
    }
    const found = pileOf(pile);
    // None on any of them: together they may be one paper in a language that only filing knows (`fillIn`).
    if (found.length > 1 && found.every((x) => isEmpty(x.invoice))) found.splice(0, found.length, { invoice: readGroup(pile), pages: pile.map((_, i) => i) });
    for (const x of found) out.push({ invoice: x.invoice, pages: x.pages.map((i) => i + before) });
    before += list.length;
  }
  return { invoices: out, sizes };
}

async function statement({ pages }: { pages: FinancePage[] }, ctx: TaskContext): Promise<StatementRead> {
  const read = await readPages(pages.map((p) => p.page), ctx);
  return { statement: readStatement(read), sizes: read.map(sizeOf) };
}

async function book(b: FinanceBook): Promise<{ uri: string; bytes: number }> {
  const o = { language: b.language, title: b.title };
  const bytes = b.statements ? await statementsToXlsx(b.statements, o) : await invoicesToXlsx(b.invoices ?? [], o);
  return { uri: await writeOut("finance", "xlsx", bytes), bytes: bytes.length };
}

export const financeTasks = { "finance.invoices": invoices, "finance.statement": statement, "finance.book": book };
