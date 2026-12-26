/**
 * A practice paper from the notebook, as a page that is printed to PDF: the questions without the
 * handwriting, room to work, the answers on a sheet of their own.
 */
export interface PaperOptions {
  columns: 1 | 2;
  space: "none" | "small" | "large";
  answers: boolean;
}
export interface PaperQuestion {
  /** Data URI. */
  image: string;
  /** Width on the original sheet, in mm. */
  wide: number;
  /** Set already (`mathToHtml`); empty: not known. */
  answer: string;
}
export interface PaperWords {
  title: string;
  name: string;
  date: string;
  score: string;
  answers: string;
  /** For questions without a known answer. */
  unknown: string;
}

const SPACE = { none: 0, small: 24, large: 58 } as const;
const PAGE = { w: 210, h: 297, x: 14, y: 14, gap: 8 } as const;

/** Two columns when most questions were narrow on their sheet; wide ones would become too small to read. */
export const columnsFor = (questions: readonly { wide: number }[]): 1 | 2 => {
  const half = (PAGE.w - 2 * PAGE.x - PAGE.gap) / 2;
  const narrow = questions.filter((q) => q.wide <= half * 1.45).length;
  return questions.length > 1 && narrow >= questions.length * 0.6 ? 2 : 1;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function paperHtml(questions: readonly PaperQuestion[], o: PaperOptions, w: PaperWords, more: { lang: string; css?: string }): string {
  const column = o.columns === 2 ? (PAGE.w - 2 * PAGE.x - PAGE.gap) / 2 : PAGE.w - 2 * PAGE.x;
  const number = 7;
  const items = questions
    .map((q, i) => {
      const wide = Math.min(column - number, Math.max(30, q.wide));
      return `<div class="q"><b>${i + 1}</b><div><img src="${q.image}" style="width:${wide.toFixed(1)}mm" alt="">${o.space === "none" ? "" : `<div style="height:${SPACE[o.space]}mm"></div>`}</div></div>`;
    })
    .join("");
  const answers = o.answers ? `<section><h2>${esc(w.answers)}</h2><ol>${questions.map((q) => `<li>${q.answer || `<i>${esc(w.unknown)}</i>`}</li>`).join("")}</ol></section>` : "";
  return `<!doctype html><html lang="${esc(more.lang)}"><head><meta charset="utf-8"><style>${more.css ?? ""}
@page{size:${PAGE.w}mm ${PAGE.h}mm;margin:${PAGE.y}mm ${PAGE.x}mm}
*{box-sizing:border-box}
body{margin:0;font:10.5pt/1.55 "Noto Sans CJK TC","Noto Sans",sans-serif;color:#111;-webkit-print-color-adjust:exact}
header{display:flex;align-items:flex-end;gap:7mm;border-bottom:.5mm solid #111;padding-bottom:3mm;margin-bottom:6mm}
h1{font-size:16pt;line-height:1.25;margin:0;flex:1}
header span{font-size:9.5pt;white-space:nowrap}
header i{display:inline-block;width:24mm;border-bottom:.25mm solid #777;margin-left:1.5mm}
main{${o.columns === 2 ? `column-count:2;column-gap:${PAGE.gap}mm;column-rule:.2mm solid #ccc` : ""}}
.q{display:flex;break-inside:avoid;margin-bottom:6mm}
.q b{width:${number}mm;flex:none;font-size:11pt}
.q img{display:block;max-width:100%}
section{break-before:page}
h2{font-size:14pt;margin:0 0 4mm}
ol{margin:0;padding-left:8mm;${o.columns === 2 ? "column-count:2;column-gap:10mm" : ""}}
li{break-inside:avoid;margin-bottom:2.5mm}
li p{margin:0}
li i{color:#888;font-style:normal}
</style></head><body><header><h1>${esc(w.title)}</h1><span>${esc(w.name)}<i></i></span><span>${esc(w.date)}<i style="width:18mm"></i></span><span>${esc(w.score)}<i style="width:12mm"></i></span></header><main>${items}</main>${answers}</body></html>`;
}
