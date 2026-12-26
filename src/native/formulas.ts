/** Formulas of a document: what was read and corrected, and the forms it is handed out in. */
import type { Box } from "@freedomscan/schema";
import * as Print from "expo-print";
import { formulasToDocx } from "../lib/formula/docx.ts";
import { shownTex, tidyTex } from "../lib/formula/latex.ts";
import { mathStyle, mathToHtml } from "../ui/math-text.tsx";
import { keepBeside, readBeside } from "./beside.ts";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";
import { writeCacheFile } from "./files.ts";

export interface Formula {
  id: string;
  /** Key of its page. */
  page: string;
  /** Fractions of the page as it lies; null: found somewhere on the page. */
  box: Box | null;
  /** LaTeX without dollar signs. */
  tex: string;
  /** Read with doubts, and nobody has looked at it yet. */
  check?: boolean;
}

const books = new Map<string, readonly Formula[]>();

export async function keptFormulas(docId: string): Promise<readonly Formula[]> {
  return books.get(docId) ?? (await readBeside<Formula[]>("formulas", docId)) ?? [];
}
export function keepFormulas(docId: string, list: readonly Formula[]): void {
  books.set(docId, list);
  keepBeside("formulas", docId, list);
}

const inks = new Map<string, readonly Box[]>();
/** The page's picture and its pieces of ink, for frames that find their formula. */
export async function pageInk(docId: string, key: string, signal: AbortSignal): Promise<{ photo: { uri: string; width: number; height: number }; marks: readonly Box[] }> {
  const { uri, width, height } = await docs.ensurePageImage(docId, key);
  signal.throwIfAborted();
  let marks = inks.get(uri);
  if (!marks) {
    marks = await engine.call("formula.ink", { uri }, { lane: "ui", signal });
    if (inks.size > 12) inks.delete(inks.keys().next().value!);
    inks.set(uri, marks);
  }
  return { photo: { uri, width, height }, marks };
}

/** Null for a formula that isn't finished. */
export async function mathMl(tex: readonly string[]): Promise<(string | null)[]> {
  const made = await engine.call("math.ml", { tex: [...tex] }, { lane: "ui" });
  return made.map((m) => ("ml" in m ? m.ml : null));
}

export async function formulasDocx(tex: readonly string[], name: string, paper: "a4" | "letter"): Promise<string> {
  const ml = (await mathMl(tex)).filter((m): m is string => m !== null);
  return writeCacheFile(formulasToDocx(ml, paper), "formulas", `${name}.docx`);
}

/** Side of the sheet a formula is set on for its picture, in points, and of the picture made from it, in pixels. */
const SHEET = 1600;
const SHARP = 3200;

/** Black on white, ready for a slide or a chat. Very long ones are set smaller. */
export async function formulaPictures(tex: readonly string[], signal: AbortSignal, onProgress?: (share: number) => void): Promise<{ uri: string; width: number; height: number }[]> {
  const style = await mathStyle();
  const out: ({ uri: string; width: number; height: number } | null)[] = tex.map(() => null);
  let left = tex.map((_, i) => i);
  let done = 0;
  for (const size of [2.4, 1.3, 0.75]) {
    if (left.length === 0) break;
    const html = await mathToHtml(left.map((i) => shownTex(tidyTex(tex[i]!))));
    signal.throwIfAborted();
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>${style}</style><style>@page{size:${SHEET}pt ${SHEET}pt;margin:0}html,body{margin:0;background:#fff;color:#000}section{box-sizing:border-box;height:99.6vh;padding:3vw 0 0 3vw;overflow:hidden;break-after:page;font-size:${size}vw;line-height:1.3}section:last-child{break-after:auto}p,.katex-display{margin:0;text-align:left}.katex-display>.katex{text-align:left}.katex{font-size:1em}</style></head><body>${html.map((h) => `<section>${h}</section>`).join("")}</body></html>`;
    const { uri } = await Print.printToFileAsync({ html: page, width: SHEET, height: SHEET });
    signal.throwIfAborted();
    const again: number[] = [];
    for (const [n, i] of left.entries()) {
      const [sheet] = await engine.call("pdf.render", { uri, pages: [{ page: n }], maxSide: SHARP, quality: 0.96 }, { lane: "ui", signal });
      const cut = sheet && (await engine.call("formula.trim", { uri: sheet.uri, margin: 36 }, { lane: "ui", signal }));
      if (cut?.cut && size > 1) again.push(i);
      else if (cut) {
        out[i] = { uri: cut.uri, width: cut.width, height: cut.height };
        onProgress?.(++done / tex.length);
      }
    }
    left = again;
  }
  return out.filter((p): p is NonNullable<typeof p> => p !== null);
}
