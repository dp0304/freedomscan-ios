/** Fillable PDFs: what their fields are, and the file with them filled in. */
import { fillForm, listFormFields, type FormField } from "@freedomscan/pdf";
import { createTextPainter } from "@freedomscan/pdf/canvas-text";
import { EngineFailure, readBytes, writeOut } from "../runtime.ts";

async function fields({ uri }: { uri: string }): Promise<FormField[]> {
  return listFormFields(await readBytes(uri));
}

export interface WriteFormParams {
  uri: string;
  /** Name of a field → its text, one of its options, or whether it is ticked. */
  values: Record<string, string | boolean>;
  /** The values become part of the page and can't be changed any more. */
  flat?: boolean;
  name: string;
}

/** Letters the PDF has no font for are drawn by the phone's own fonts, with the text behind them for search. */
async function write({ uri, values, flat, name }: WriteFormParams): Promise<{ uri: string; bytes: number }> {
  const out = await fillForm(await readBytes(uri), values, { ...(flat ? { flatten: true } : {}), paint: createTextPainter() });
  if (out.length === 0) throw new EngineFailure("damaged");
  return { uri: await writeOut(name, "pdf", out), bytes: out.length };
}

export const formTasks = { "forms.fields": fields, "forms.write": write };
