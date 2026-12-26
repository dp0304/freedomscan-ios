/**
 * Marks of the eraser on their way. The canvas always reports everything it shows, also what is being
 * worked on already, and it may do so a moment after the app took a mark away. Pure; the tool is
 * src/ui/editor/erase.tsx.
 */
import type { MaskDrawing } from "@freedomscan/studio/types";

const strokeName = (s: MaskDrawing["strokes"][number]): string => `s${s.width}:${s.points.join()}`;
const boxName = (b: MaskDrawing["boxes"][number]): string => `b${b.join()}`;

/** The same mark always has the same name. */
export const markNames = (m: MaskDrawing): string[] => [...m.strokes.map(strokeName), ...m.boxes.map(boxName)];

/** A drawing without the marks in `names`; the same object when it has none of them. */
export function withoutMarks(m: MaskDrawing, names: ReadonlySet<string>): MaskDrawing {
  const strokes = m.strokes.filter((s) => !names.has(strokeName(s)));
  const boxes = m.boxes.filter((b) => !names.has(boxName(b)));
  return strokes.length === m.strokes.length && boxes.length === m.boxes.length ? m : { strokes, boxes };
}

export const noMarks = (m: MaskDrawing | null | undefined): boolean => !m || (m.strokes.length === 0 && m.boxes.length === 0);
