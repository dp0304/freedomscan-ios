/**
 * Pages that were read as a text with headings, lists and tables (美化排版): by the layout alone, for
 * a first version without any AI. `StyledDocument` is what the AI task `beautify` returns, too.
 */
import type { StyledBlock, StyledDocument } from "@freedomscan/ai";
import { blockText, isFurniture, tableGrid, type DocPage, type TextBlock } from "@freedomscan/ocr/documents";
import type { DocBlock, DocInline } from "@freedomscan/studio/compose";

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
const ENDS = /[。！？!?.…:：;；」』”")）]$/;
/** 「地址：台北市…」, "Date: 3 May": a short label and what belongs to it. */
const ARTICLE = /^第\s?[一二三四五六七八九十百零〇\d]{1,4}\s?([章節节篇編编]|[條条])\s*[:：、]?\s*[^。；;，,：:]{1,26}$/;
const FIELD = /^([^\s:：,，。.;；]{1,14}(?: [^\s:：,，。.;；]{1,14}){0,2})\s*[:：]\s*(\S.*)$/;

const flat = (s: string): string => s.replace(/[\t\n]+/g, " ").replace(/ {2,}/g, " ").trim();
const joined = (a: string, b: string): string => `${a}${CJK.test(a.at(-1) ?? "") && CJK.test(b[0] ?? "") ? "" : " "}${b}`;

/** 1 for "1.", "(1)", "一、", "①", else null. */
function countOf(marker: string): number | null {
  const s = marker.replace(/[\s().、．:：)）（(]/g, "");
  if (/^\d{1,3}$/.test(s)) return Number(s);
  const n = "一二三四五六七八九十".indexOf(s);
  if (s.length === 1 && n >= 0) return n + 1;
  const c = s.codePointAt(0) ?? 0;
  return s.length === 1 && c >= 0x2460 && c <= 0x2473 ? c - 0x245f : null;
}

function listOf(items: readonly TextBlock[]): StyledBlock[] {
  const text = (b: TextBlock): string => flat(b.marker && b.text.startsWith(b.marker) ? b.text.slice(b.marker.length) : b.text);
  const counts = items.map((b) => countOf(b.marker ?? ""));
  if (counts.every((n, i) => n === i + 1)) return [{ type: "list", ordered: true, items: items.map(text) }];
  if (counts.every((n) => n === null) && items.every((b) => (b.marker ?? "").trim().length <= 1)) return [{ type: "list", ordered: false, items: items.map(text) }];
  // Numbers that go on from somewhere else, 第三條: they mean something and stay in the text.
  return items.map((b) => ({ type: "paragraph", text: flat(b.text) }));
}

export function styledFromPages(pages: readonly DocPage[], title: string): StyledDocument {
  const out: StyledBlock[] = [];
  let name = "";
  let list: TextBlock[] = [];
  const flush = () => {
    if (list.length > 0) out.push(...listOf(list));
    list = [];
  };
  for (const [n, page] of pages.entries()) {
    let first = true;
    for (const b of page.blocks) {
      if (isFurniture(b) || b.type === "stamp") continue;
      if (b.type === "figure") {
        if (b.text.trim()) flush(), out.push({ type: "paragraph", text: flat(b.text) });
        continue;
      }
      if (b.type === "table") {
        flush();
        const rows = tableGrid(b).map((r) => r.map(flat));
        const head = b.headerRows > 0 ? rows[0] : undefined;
        out.push({ type: "table", ...(head ? { header: head } : {}), rows: head ? rows.slice(1) : rows });
        first = false;
        continue;
      }
      const text = blockText(b);
      // Dots and single brackets are what is left of a stamp or a fold.
      if (!/[\p{L}\p{N}]/u.test(text)) continue;
      if (b.role === "list") {
        list.push(b);
        first = false;
        continue;
      }
      flush();
      const article = ARTICLE.exec(flat(text));
      if (b.role === "title" && !name && n === 0) name = flat(text);
      // 「簽字：王小明」 is large because it is written by hand, not because it is a heading.
      else if ((b.role === "title" || b.role === "heading") && FIELD.test(flat(text)) && flat(text).length < 40) out.push({ type: "paragraph", text: flat(text) });
      else if (article) out.push({ type: "heading", level: /[條条]/.test(article[1]!) ? 3 : 2, text: flat(text) });
      else if (b.role === "title" || b.role === "heading") out.push({ type: "heading", level: b.role === "title" ? 1 : (b.level ?? 2), text: flat(text) });
      else {
        const last = out[out.length - 1];
        // A paragraph that goes on over the page.
        if (first && n > 0 && last?.type === "paragraph" && !ENDS.test(last.text) && b.indent.first <= 0 && b.align !== "center") last.text = joined(last.text, flat(text));
        else for (const line of text.split("\n")) if (flat(line)) out.push({ type: "paragraph", text: flat(line), ...(b.align === "center" || b.align === "right" ? { align: b.align } : {}), ...(b.indent.first > 0.8 * b.style.size ? { indent: true } : {}) });
      }
      first = false;
    }
  }
  flush();
  return { template: "report", title: name || title, blocks: fields(out) };
}

/** Lines of label and value that follow each other become a small table. */
function fields(blocks: readonly StyledBlock[]): StyledBlock[] {
  const out: StyledBlock[] = [];
  for (const b of blocks) {
    const m = b.type === "paragraph" && b.text.length < 90 && !b.align ? FIELD.exec(b.text) : null;
    const last = out[out.length - 1];
    if (!m) out.push(b);
    else if (last?.type === "fields") last.items.push({ label: m[1]!, value: m[2]! });
    else out.push({ type: "fields", items: [{ label: m[1]!, value: m[2]! }] });
  }
  // One alone is a sentence with a colon in it.
  return out.map((b) => (b.type === "fields" && b.items.length === 1 ? { type: "paragraph", text: `${b.items[0]!.label}${CJK.test(b.items[0]!.label) ? "：" : ": "}${b.items[0]!.value}` } : b));
}

const plain = (text: string, more: Partial<DocInline> = {}): DocInline[] => [{ text, ...more }];

/** The same for the Word writer. */
export function styledBlocks(d: StyledDocument): DocBlock[] {
  const out: DocBlock[] = [];
  if (d.title.trim()) out.push({ kind: "heading", level: 0, inlines: plain(d.title), align: d.template === "letter" || d.template === "resume" ? "left" : "center" });
  for (const b of d.blocks) {
    switch (b.type) {
      case "heading":
        out.push({ kind: "heading", level: b.level, inlines: plain(b.text) });
        break;
      case "paragraph":
        out.push({ kind: "paragraph", inlines: plain(b.text), ...(b.align ? { align: b.align } : {}), ...(b.indent ? { indent: 2 } : {}) });
        break;
      case "list":
        out.push({ kind: "list", items: b.items.map((text, i) => ({ inlines: plain(text), depth: 0, marker: b.ordered ? `${i + 1}.` : "•" })) });
        break;
      case "table": {
        const columns = Math.max(1, b.header?.length ?? 0, ...b.rows.map((r) => r.length));
        const number = (s: string): boolean => /^[^\p{L}]*\d[\d.,]*[^\p{L}]*$/u.test(s.trim());
        out.push({
          kind: "table",
          header: (b.header ?? []).map((s) => plain(s)),
          rows: b.rows.map((r) => r.map((s) => plain(s))),
          align: Array.from({ length: columns }, (_, i) => (b.rows.length > 0 && b.rows.every((r) => !r[i] || number(r[i])) && b.rows.some((r) => r[i]) ? "right" : "left")),
          widths: columnShares([...(b.header ? [b.header] : []), ...b.rows], columns),
        });
        break;
      }
      case "fields":
        out.push({ kind: "table", header: [], borders: false, align: ["left", "left"], widths: [0.26, 0.74], rows: b.items.map((x) => [plain(x.label, { soft: true }), plain(x.value)]) });
        break;
      case "signature":
        for (const p of b.parties) {
          out.push({ kind: "paragraph", inlines: [{ text: [p.role, p.name].filter(Boolean).join("  ") || " " }, { text: "  ____________________" }] });
          if (p.date !== undefined) out.push({ kind: "paragraph", inlines: plain(p.date || "____________________", { soft: true }) });
        }
        break;
      case "divider":
        out.push({ kind: "rule" });
    }
  }
  return out;
}

/** Wide columns for long texts, but none too narrow to read. */
export function columnShares(rows: readonly (readonly string[])[], columns: number): number[] {
  const width = (s: string): number => Array.from(s).reduce((n, ch) => n + (CJK.test(ch) ? 2 : 1), 0);
  const want = Array.from({ length: columns }, (_, i) => Math.min(48, Math.max(5, ...rows.map((r) => width(r[i] ?? "")))));
  const sum = want.reduce((a, b) => a + b, 0);
  const least = Math.min(0.09, 0.8 / columns);
  const shares = want.map((w) => Math.max(least, w / sum));
  const all = shares.reduce((a, b) => a + b, 0);
  return shares.map((s) => s / all);
}
