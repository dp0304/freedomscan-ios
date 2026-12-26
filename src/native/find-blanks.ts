/** The blanks of a page: from its text and its picture, worked out in the engine. */
import { hasFields } from "@freedomscan/core/sheet";
import type { FormField } from "@freedomscan/pdf";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import type { PageOcr } from "../lib/library/pages.ts";
import { engine } from "./engine/index.ts";

export type FoundPage = { status: "ready"; blanks: FoundBlank[]; textSize: number } | { status: "sideways" };

/** `ocr`: what is written on `picture`, with its lines (`withLayout`). `page` counts from 1. `fields`: all those of a fillable PDF, on this page and elsewhere: behind a form come its instructions. */
export async function findOnPage(o: { picture: { uri: string }; ocr: PageOcr | null; page: number; fields?: FormField[]; region: string; signal?: AbortSignal; ahead?: boolean }): Promise<FoundPage> {
  const layout = o.ocr?.layout;
  if (layout && layout.rotation !== 0 && !hasFields(o.fields ?? [], o.page)) return { status: "sideways" };
  const r = await engine.call(
    "forms.find",
    { uri: o.picture.uri, page: o.page, width: layout?.width ?? 1, height: layout?.height ?? 1, lines: layout?.lines ?? [], region: o.region, ...(o.fields?.length ? { fields: o.fields } : {}) },
    { ...(o.ahead ? {} : { lane: "ui" as const }), ...(o.signal ? { signal: o.signal } : {}) },
  );
  return { status: "ready", blanks: r.blanks, textSize: r.textSize };
}
