/** Answers of a model, cut up for the screen. No imports: the engine uses it too. */

export interface RichSpan {
  text: string;
  bold?: boolean;
  /** `[2]`: the second source. */
  cite?: number;
}
export type RichBlock = { kind: "heading" | "paragraph"; spans: RichSpan[] } | { kind: "item"; mark: string; level: number; spans: RichSpan[] };

/**
 * Models write Markdown whatever they are told. Only what changes the look of a paragraph is read
 * (headings, lists, bold, `[1]`); everything else stays as it is written.
 */
export function richText(text: string): RichBlock[] {
  const out: RichBlock[] = [];
  let open: string[] = [];
  const close = () => {
    if (open.length) out.push({ kind: "paragraph", spans: richSpans(open.join("\n")) });
    open = [];
  };
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/.exec(line);
    const item = /^(\s*)(?:([-*•])|(\d{1,3})[.)、])\s+(.+)$/.exec(line);
    if (!line.trim() || /^\s*(?:-{3,}|\*{3,}|```\w*)\s*$/.test(line)) close();
    else if (heading) {
      close();
      out.push({ kind: "heading", spans: richSpans((heading[1] as string).replace(/\*\*/g, "")) });
    } else if (item) {
      close();
      out.push({ kind: "item", mark: item[3] ? `${item[3]}.` : "•", level: Math.min(2, Math.floor((item[1] as string).length / 2)), spans: richSpans(item[4] as string) });
    } else open.push(line);
  }
  close();
  return out;
}

export function richSpans(text: string): RichSpan[] {
  const out: RichSpan[] = [];
  const add = (s: string, bold: boolean) => {
    let last = 0;
    for (const m of s.matchAll(/\s?\[(\d{1,2})\]/g)) {
      if (m.index > last) out.push({ text: s.slice(last, m.index), ...(bold ? { bold } : {}) });
      out.push({ text: m[1] as string, cite: Number(m[1]) });
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push({ text: s.slice(last), ...(bold ? { bold } : {}) });
  };
  let last = 0;
  for (const m of text.matchAll(/\*\*(.+?)\*\*|__(.+?)__/gs)) {
    add(text.slice(last, m.index), false);
    add((m[1] ?? m[2]) as string, true);
    last = m.index + m[0].length;
  }
  // A bold that is still arriving: its two stars are not for reading.
  add(text.slice(last).replace(/\*\*(?=\S)/, ""), false);
  return out.filter((s) => s.text);
}

/** For the clipboard and for notes: no stars, no source numbers. */
export const plainAnswer = (text: string): string =>
  richText(text)
    .map((b) => (b.kind === "item" ? `${"  ".repeat(b.level)}${b.mark} ` : "") + b.spans.filter((s) => !s.cite).map((s) => s.text).join(""))
    .join("\n");
