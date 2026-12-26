/**
 * Headings, paragraphs, lists and tables as a Word file that can be edited like one that was typed:
 * styles for headings, real lists, real tables. For letters, résumés and texts in a new layout; pages
 * that were scanned go through `office.*` in the engine instead.
 *
 *   const bytes = blocksToDocx(blocks, { title: "Lease", lang: "zh-Hant", paper: "a4" });
 */
import type { DocBlock, DocInline } from "@freedomscan/studio/compose";
import { zipStored } from "./zip.ts";

export interface DocxPicture {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png";
}
export interface DocxOptions {
  title: string;
  /** BCP-47; decides the fonts and the spelling language. */
  lang: string;
  paper?: "a4" | "letter";
  /** Colour of the headings, "1F4FD8". Default: black. */
  accent?: string;
  serif?: boolean;
  /** Text size in points. */
  size?: number;
  marginMm?: number;
  pictures?: Partial<Record<"photo" | "signature" | "seal", DocxPicture>>;
}

type Align = "left" | "center" | "right" | undefined;

const esc = (s: string): string =>
  s
    // Control characters are not allowed in XML at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
const quote = (s: string): string => esc(s).replace(/"/g, "&quot;");

function fonts(lang: string, serif: boolean): { latin: string; asian: string; tag: string } {
  const latin = serif ? "Times New Roman" : "Calibri";
  if (/^zh-(hans|cn|sg)/i.test(lang)) return { latin, asian: serif ? "SimSun" : "Microsoft YaHei", tag: "zh-CN" };
  if (/^zh/i.test(lang)) return { latin, asian: serif ? "PMingLiU" : "Microsoft JhengHei", tag: "zh-TW" };
  if (/^ja/i.test(lang)) return { latin, asian: serif ? "Yu Mincho" : "Yu Gothic", tag: "ja-JP" };
  if (/^ko/i.test(lang)) return { latin, asian: serif ? "Batang" : "Malgun Gothic", tag: "ko-KR" };
  return { latin, asian: serif ? "PMingLiU" : "Microsoft JhengHei", tag: "zh-TW" };
}

const TWIPS_PER_MM = 1440 / 25.4;
const EMU_PER_MM = 36_000;
const twips = (mm: number): number => Math.round(mm * TWIPS_PER_MM);

const run = (r: DocInline): string => {
  const props = [r.bold ? "<w:b/><w:bCs/>" : "", r.italic ? "<w:i/><w:iCs/>" : "", r.soft ? '<w:color w:val="6B7280"/>' : ""].join("");
  const text = r.text.split(/(\n|\t)/).map((s) => (s === "\n" ? "<w:br/>" : s === "\t" ? "<w:tab/>" : s ? `<w:t xml:space="preserve">${esc(s)}</w:t>` : "")).join("");
  return text ? `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${text}</w:r>` : "";
};
const runs = (list: readonly DocInline[]): string => list.map(run).join("");
const justify = (a: Align): string => (a && a !== "left" ? `<w:jc w:val="${a}"/>` : "");
const paragraph = (props: string, content: string): string => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${content}</w:p>`;

/** The number a list starts at when it counts 1. 2. 3., else null: then its marks stay as text. */
function numbered(items: readonly { marker: string; depth: number }[]): number | null {
  const n = items.filter((i) => i.depth === 0).map((i) => Number(/^\(?(\d{1,3})[.)、．]?$/.exec(i.marker.trim())?.[1] ?? NaN));
  return n.length > 0 && n.every((v, i) => v === n[0]! + i) ? n[0]! : null;
}
const isBullet = (m: string): boolean => /^[•·●▪■◦○\-–—*▸►✓]?$/.test(m.trim());

export function blocksToDocx(blocks: readonly DocBlock[], o: DocxOptions): Uint8Array {
  const f = fonts(o.lang, o.serif ?? false);
  const size = o.size ?? 11;
  const accent = o.accent ?? "111827";
  const page = o.paper === "letter" ? { w: 12_240, h: 15_840 } : { w: 11_906, h: 16_838 };
  const margin = twips(o.marginMm ?? 20);
  const wide = page.w - 2 * margin;
  const pictures: { id: string; name: string; picture: DocxPicture }[] = [];
  /** One counter per numbered list, so that each begins again. */
  const counters: number[] = [];

  const table = (b: Extract<DocBlock, { kind: "table" }>): string => {
    const columns = Math.max(1, b.header.length, ...b.rows.map((r) => r.length));
    const shares = b.widths?.length === columns ? b.widths : Array.from({ length: columns }, () => 1 / columns);
    const sum = shares.reduce((x, y) => x + y, 0) || 1;
    const cols = shares.map((s) => Math.round((wide * s) / sum));
    const lines = b.borders === false ? "" : `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="B8BEC9"/>`).join("")}</w:tblBorders>`;
    const row = (cells: readonly DocInline[][], head: boolean): string =>
      `<w:tr>${head ? "<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>" : "<w:trPr><w:cantSplit/></w:trPr>"}${cols
        .map((w, i) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F4F9"/>' : ""}</w:tcPr>${paragraph(`<w:spacing w:before="30" w:after="30"/>${justify(b.align[i])}`, runs((cells[i] ?? []).map((r) => (head ? { ...r, bold: true } : r))))}</w:tc>`)
        .join("")}</w:tr>`;
    const head = b.header.some((h) => h.length > 0) ? row(b.header, true) : "";
    // Word wants a paragraph between two tables and at the end.
    return `<w:tbl><w:tblPr><w:tblW w:w="${wide}" w:type="dxa"/>${lines}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="${b.borders === false ? 0 : 100}" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${cols.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${head}${b.rows.map((r) => row(r, false)).join("")}</w:tbl>${paragraph('<w:spacing w:before="0" w:after="60" w:line="120" w:lineRule="exact"/>', "")}`;
  };

  /** A photo at the right: the text begins beside it, so it hangs on the paragraph that follows. */
  let hanging = "";
  const drawing = (b: Extract<DocBlock, { kind: "picture" }>): string => {
    const picture = o.pictures?.[b.slot];
    if (!picture) return "";
    const n = pictures.length + 1;
    pictures.push({ id: `rIdP${n}`, name: `image${n}.${picture.mime === "image/png" ? "png" : "jpg"}`, picture });
    const cx = Math.round(b.widthMm * EMU_PER_MM), cy = Math.round(b.heightMm * EMU_PER_MM);
    const x = `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="${b.slot}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdP${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    if (b.align === "right") {
      hanging += `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="0" simplePos="0" relativeHeight="${251_658_240 + n}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="margin"><wp:align>right</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="left"/><wp:docPr id="${n}" name="${b.slot}"/><wp:cNvGraphicFramePr/>${x}</wp:anchor></w:drawing></w:r>`;
      return "";
    }
    return paragraph(justify(b.align), `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="${b.slot}"/>${x}</wp:inline></w:drawing></w:r>`);
  };

  const list = (b: Extract<DocBlock, { kind: "list" }>): string => {
    const from = numbered(b.items);
    const counter = from === null ? 0 : counters.push(from);
    return b.items
      .map((i) => {
        const level = Math.min(2, Math.max(0, i.depth));
        if (i.depth === 0 && from !== null) return paragraph(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${counter + 1}"/></w:numPr>`, runs(i.inlines));
        if (isBullet(i.marker)) return paragraph(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`, runs(i.inlines));
        // Marks Word doesn't know, (一) or 第三條, stay as they were written.
        const left = 420 * (level + 1);
        return paragraph(`<w:pStyle w:val="ListParagraph"/><w:tabs><w:tab w:val="left" w:pos="${left}"/></w:tabs><w:ind w:left="${left}" w:hanging="420"/>`, `${run({ text: `${i.marker}\t` })}${runs(i.inlines)}`);
      })
      .join("");
  };

  const take = (): string => {
    const x = hanging;
    hanging = "";
    return x;
  };
  const content = blocks
    .map((b): string => {
      switch (b.kind) {
        case "heading":
          return paragraph(`<w:pStyle w:val="${b.level <= 0 ? "Title" : `Heading${Math.min(3, b.level)}`}"/>${justify(b.align)}`, `${take()}${runs(b.inlines)}`);
        case "paragraph":
          return paragraph(`${b.keepWithNext ? "<w:keepNext/>" : ""}${b.indent ? `<w:ind w:firstLineChars="${Math.round(b.indent * 100)}" w:firstLine="${Math.round(b.indent * size * 20)}"/>` : ""}${justify(b.align)}`, `${take()}${runs(b.inlines)}`);
        case "list":
          return list(b);
        case "table":
          return table(b);
        case "rule":
          return paragraph('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B8BEC9"/></w:pBdr><w:spacing w:before="0" w:after="120"/>', "");
        case "picture":
          return drawing(b);
      }
    })
    .join("");
  const body = `${content}${hanging ? paragraph("", take()) : ""}`;

  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const heading = (id: string, name: string, pt: number, level: number, before: number): string =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="80" w:line="264" w:lineRule="auto"/><w:outlineLvl w:val="${level}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="${accent}"/><w:sz w:val="${Math.round(pt * 2)}"/><w:szCs w:val="${Math.round(pt * 2)}"/></w:rPr></w:style>`;
  const styles = `${xml}<w:styles ${w}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${f.latin}" w:hAnsi="${f.latin}" w:cs="${f.latin}" w:eastAsia="${f.asian}"/><w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/><w:lang w:val="${/^en|^[a-z]{2}(-|$)/i.test(o.lang) && !/^(zh|ja|ko)/i.test(o.lang) ? quote(o.lang) : "en-US"}" w:eastAsia="${f.tag}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="312" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading("Title", "Title", size * 1.95, 0, 0)}${heading("Heading1", "heading 1", size * 1.45, 0, 260)}${heading("Heading2", "heading 2", size * 1.22, 1, 200)}${heading("Heading3", "heading 3", size * 1.06, 2, 160)}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="50"/></w:pPr></w:style></w:styles>`;
  const level = (i: number, format: string, text: string): string => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${420 * (i + 1)}" w:hanging="420"/></w:pPr></w:lvl>`;
  const numbering = `${xml}<w:numbering ${w}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${level(0, "bullet", "•")}${level(1, "bullet", "◦")}${level(2, "bullet", "▪")}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${level(0, "decimal", "%1.")}${level(1, "lowerLetter", "%2.")}${level(2, "lowerRoman", "%3.")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${counters.map((start, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`).join("")}</w:numbering>`;
  const document = `${xml}<w:document ${w} xmlns:r="${rels}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="${page.w}" w:h="${page.h}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const types = "application/vnd.openxmlformats-officedocument.wordprocessingml";

  return zipStored([
    ["[Content_Types].xml", `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${types}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${types}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${types}.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ["_rels/.rels", `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rels}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ["docProps/core.xml", `${xml}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(o.title)}</dc:title></cp:coreProperties>`],
    ["word/document.xml", document],
    ["word/styles.xml", styles],
    ["word/numbering.xml", numbering],
    ["word/_rels/document.xml.rels", `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rels}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${rels}/numbering" Target="numbering.xml"/>${pictures.map((p) => `<Relationship Id="${p.id}" Type="${rels}/image" Target="media/${p.name}"/>`).join("")}</Relationships>`],
    ...pictures.map((p) => [`word/media/${p.name}`, p.picture.bytes] as const),
  ]);
}
