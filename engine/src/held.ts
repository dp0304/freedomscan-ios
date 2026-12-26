/**
 * The pixels of the last picture an editing tool made. The next edit of that picture works on them and not on
 * the JPEG that was stored: a page changed ten times would lose a little of its colours with every step.
 */
import type { RgbaImage } from "@freedomscan/imaging";

let held: { uri: string; image: RgbaImage } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

export const heldPixels = (uri: string): RgbaImage | null => (held?.uri === uri ? held.image : null);

export function dropPixels(): void {
  clearTimeout(timer);
  held = null;
}

export function holdPixels(uri: string, image: RgbaImage): void {
  held = { uri, image };
  clearTimeout(timer);
  timer = setTimeout(dropPixels, 45_000);
}
