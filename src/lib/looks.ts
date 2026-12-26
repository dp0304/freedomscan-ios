/**
 * The looks a page can have, in the order they are offered. `FILTER_MODES` also holds the looks of
 * earlier versions: a page that has one keeps it, and only then it is in the row, next to 自動 where
 * the row opens: at its end it would hide the ones people want.
 */
import { FILTER_MODES, type FilterMode } from "@freedomscan/imaging/modes";

const OFFERED: readonly FilterMode[] = ["auto", "original", "clear", "brighten", "sharpen_strong", "color", "no_shadow", "no_watermark", "no_handwriting", "bw", "bw_stamp", "eco", "grayscale", "photocopy", "whiteboard", "invert"];

export const LOOKS: readonly FilterMode[] = OFFERED.filter((f) => FILTER_MODES.includes(f));

export function looksWith(current: FilterMode): readonly FilterMode[] {
  return LOOKS.includes(current) ? LOOKS : [...LOOKS.slice(0, 1), current, ...LOOKS.slice(1)];
}

export const isLook = (x: unknown): x is FilterMode => typeof x === "string" && (FILTER_MODES as readonly string[]).includes(x);

/** Text key of a look's name. */
export const lookLabel = (f: FilterMode): string => `m.filter.${f}`;
