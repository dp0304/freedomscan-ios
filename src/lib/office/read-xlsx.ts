/**
 * Reads a workbook of our own writer back, for the preview: what people see is what stands in the
 * file, with the names of its sheets and its numbers in their formats. Not a reader for other files.
 */
import type { SheetCell, SheetPreview } from "./types.ts";

type Files = Record<string, Uint8Array>;

const unescape = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const attr = (tag: string, name: string): string | undefined => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const column = (letters: string): number => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** 0 → A, 26 → AA. */
export const columnName = (i: number): string => (i < 26 ? "" : columnName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

interface Style {
  format: string;
  bold: boolean;
  align?: SheetCell["align"];
  color?: string;
  fill?: string;
}

const BUILTIN: Record<string, string> = { "0": "", "1": "0", "2": "0.00", "3": "#,##0", "4": "#,##0.00", "9": "0%", "10": "0.00%" };

function styles(xml: string): Style[] {
  const formats = new Map([...xml.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1]!, unescape(m[2]!)]));
  const part = (name: string, item: string): string[] => {
    const body = new RegExp(`<${name}[ >].*?</${name}>`, "s").exec(xml)?.[0] ?? "";
    return [...body.matchAll(new RegExp(`<${item}(?: [^>]*?)?(?:/>|>.*?</${item}>)`, "gs"))].map((m) => m[0]);
  };
  const fonts = part("fonts", "font").map((f) => ({ bold: f.includes("<b/>"), color: /<color rgb="FF([0-9A-F]{6})"/.exec(f)?.[1] }));
  const fills = part("fills", "fill").map((f) => /<fgColor rgb="FF([0-9A-F]{6})"/.exec(f)?.[1]);
  return part("cellXfs", "xf").map((xf): Style => {
    const id = attr(xf, "numFmtId") ?? "0";
    const font = fonts[Number(attr(xf, "fontId"))];
    const fill = fills[Number(attr(xf, "fillId"))];
    const align = attr(xf, "horizontal") as Style["align"];
    return { format: formats.get(id) ?? BUILTIN[id] ?? "", bold: font?.bold ?? false, ...(align ? { align } : {}), ...(font?.color ? { color: font.color } : {}), ...(fill ? { fill } : {}) };
  });
}

/** Sheets with their first rows and columns; `files` is the unpacked workbook. */
export function readWorkbook(files: Files, most: { rows: number; columns: number }): SheetPreview[] {
  const text = (path: string): string => (files[path] ? new TextDecoder().decode(files[path]) : "");
  const names = [...text("xl/workbook.xml").matchAll(/<sheet [^>]*?name="([^"]*)"/g)].map((m) => unescape(m[1]!));
  const looks = styles(text("xl/styles.xml"));
  return names.map((name, i): SheetPreview => {
    const xml = text(`xl/worksheets/sheet${i + 1}.xml`);
    const widths = [...xml.matchAll(/<col [^>]*?width="([\d.]+)"/g)].map((m) => Number(m[1])).slice(0, most.columns);
    const rows: (SheetCell | null)[][] = [];
    let total = 0;
    for (const m of xml.matchAll(/<row r="(\d+)"[^>]*?(?:\/>|>(.*?)<\/row>)/gs)) {
      const r = Number(m[1]);
      total = Math.max(total, r);
      if (r > most.rows) continue;
      while (rows.length < r) rows.push([]);
      const row = rows[r - 1]!;
      for (const c of (m[2] ?? "").matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
        const at = column(c[1]!);
        if (at >= most.columns) continue;
        const s = looks[Number(attr(c[2]!, "s") ?? 0)] ?? { format: "", bold: false };
        const body = c[3] ?? "";
        const words = /<t[^>]*>(.*?)<\/t>/s.exec(body)?.[1];
        const value = /<v>(.*?)<\/v>/s.exec(body)?.[1];
        const number = value !== undefined && attr(c[2]!, "t") !== "str";
        while (row.length < at) row.push(null);
        row[at] = {
          text: words !== undefined ? unescape(words) : number ? shown(Number(value), s.format) : unescape(value ?? ""),
          ...(s.bold ? { bold: true } : {}),
          // A number stands on the right by itself.
          ...(s.align ? { align: s.align } : number ? { align: "right" } : {}),
          ...(s.color ? { color: s.color } : {}),
          ...(s.fill ? { fill: s.fill } : {}),
        };
      }
    }
    for (const m of xml.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) {
      const [c0, r0, c1, r1] = [column(m[1]!), Number(m[2]) - 1, column(m[3]!), Number(m[4]) - 1];
      const cell = rows[r0]?.[c0];
      if (!cell) continue;
      const [right, bottom] = [Math.min(c1, most.columns - 1), Math.min(r1, rows.length - 1)];
      if (right > c0) cell.across = right - c0 + 1;
      if (bottom > r0) cell.down = bottom - r0 + 1;
      for (let r = r0; r <= bottom; r++) for (let q = c0; q <= right; q++) if ((r !== r0 || q !== c0) && rows[r]![q]) rows[r]![q] = null;
    }
    return { name, ...(/<sheetView [^>]*?rightToLeft="1"/.test(xml) ? { fromRight: true } : {}), widths, rows, total };
  });
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const two = (n: number): string => String(n).padStart(2, "0");

/** A number the way the spreadsheet shows it. Knows the formats our writer uses. */
export function shown(v: number, format: string): string {
  if (!Number.isFinite(v)) return "";
  if (!format) return String(v);
  if (/[ymdh]/.test(format.replace(/"[^"]*"/g, ""))) {
    // Day 25569 is 1970-01-01.
    const at = new Date(Math.round((v - 25569) * 86400) * 1000);
    const [y, mo, d, h, mi, s] = [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds()];
    const parts: Record<string, string> = { yyyy: String(y), mmmm: MONTHS[mo]!, mmm: MONTHS[mo]!.slice(0, 3), mm: two(mo + 1), m: String(mo + 1), dd: two(d), d: String(d), hh: two(h), h: String(h), ":mm": `:${two(mi)}`, ":ss": `:${two(s)}` };
    return format.replace(/"([^"]*)"|yyyy|mmmm|mmm|:mm|:ss|mm|m|dd|d|hh|h/g, (m, words: string | undefined) => words ?? parts[m] ?? m);
  }
  const [plus = "", minus, zero] = format.split(";");
  const code = v < 0 && minus !== undefined ? minus : v === 0 && zero !== undefined ? zero : plus;
  const percent = code.includes("%");
  const places = /\.(0+)/.exec(code)?.[1]?.length ?? 0;
  const [whole = "0", rest] = Math.abs(percent ? v * 100 : v).toFixed(places).split(".");
  const digits = `${code.includes("#,##0") ? whole.replace(/\B(?=(\d{3})+$)/g, ",") : whole}${rest ? `.${rest}` : ""}`;
  const text = code.replace(/_./g, "").replace(/"([^"]*)"|(?:#,##)?0(?:\.0+)?/g, (_m, words: string | undefined) => words ?? digits);
  return v < 0 && minus === undefined ? `-${text}` : text;
}
