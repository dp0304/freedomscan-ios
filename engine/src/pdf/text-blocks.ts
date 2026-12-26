/** Plain text and Markdown as blocks to set. Inline marks (bold, links, code) are taken off: the words are what counts. */

export type TextBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "text"; text: string }
  | { kind: "item"; depth: number; marker: string; text: string }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string }
  | { kind: "table"; rows: string[][] }
  | { kind: "rule" };

export function plainBlocks(source: string): TextBlock[] {
  // Every line is a line of its own, empty ones separate paragraphs.
  return source
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .split(/\n[ \u3000]*\n+/)
    .map((text) => text.replace(/^\n+|\s+$/g, ""))
    .filter(Boolean)
    .map((text) => ({ kind: "text", text }));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'" };

function inline(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(?<![\w*])\*(?=\S)([^*\n]*\S)\*(?![\w*])/g, "$1")
    .replace(/(?<!\w)_(?=\S)([^_\n]*\S)_(?!\w)/g, "$1")
    .replace(/~~([\s\S]*?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, e: string) => ENTITIES[e]!)
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1");
}

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => inline(c.trim()));

export function markdownBlocks(source: string): TextBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").split("\n");
  const out: TextBlock[] = [];
  let open: { kind: "text" | "quote"; lines: string[] } | null = null;
  const close = () => {
    if (open) out.push({ kind: open.kind, text: inline(open.lines.join("\n")) });
    open = null;
  };
  // Lines of one paragraph run on; Chinese has no space there.
  const run = (kind: "text" | "quote", line: string) => {
    if (open?.kind !== kind) {
      close();
      open = { kind, lines: [] };
    }
    const last = open!.lines.length - 1;
    const before = open!.lines[last];
    if (before === undefined || / {2}$|\\$/.test(before)) {
      if (before !== undefined) open!.lines[last] = before.replace(/\\$|\s+$/g, "");
      open!.lines.push(line);
    } else open!.lines[last] = before + (/[\u2e80-\u9fff\uff00-\uffef]$/.test(before) && /^[\u2e80-\u9fff\uff00-\uffef]/.test(line) ? "" : " ") + line;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      close();
      const body: string[] = [];
      while (++i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i]!.replace(/\t/g, "    "));
      out.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      close();
      continue;
    }
    const head = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (head) {
      close();
      out.push({ kind: "heading", level: head[1]!.length, text: inline(head[2]!) });
      continue;
    }
    if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      close();
      out.push({ kind: "rule" });
      continue;
    }
    if (line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? "")) {
      close();
      const rows = [cells(line)];
      i++;
      while (i + 1 < lines.length && lines[i + 1]!.includes("|") && lines[i + 1]!.trim()) rows.push(cells(lines[++i]!));
      out.push({ kind: "table", rows });
      continue;
    }
    const item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (item) {
      close();
      const depth = Math.min(4, Math.floor(item[1]!.replace(/\t/g, "    ").length / 2));
      const marker = item[3] ? (/x/i.test(item[3]) ? "☑" : "☐") : /\d/.test(item[2]!) ? item[2]!.replace(")", ".") : "•";
      let body = item[4]!;
      // Its following lines, up to the next item or an empty line.
      while (i + 1 < lines.length && lines[i + 1]!.trim() && !/^\s*([-*+]|\d{1,9}[.)])\s|^ {0,3}#{1,6}\s|^\s*(```|~~~|>)/.test(lines[i + 1]!)) body += ` ${lines[++i]!.trim()}`;
      out.push({ kind: "item", depth, marker, text: inline(body) });
      continue;
    }
    const quote = /^ {0,3}>\s?(.*)$/.exec(line);
    if (quote) run("quote", quote[1]!);
    else run("text", line.replace(/^\s+/, ""));
  }
  close();
  return out;
}
