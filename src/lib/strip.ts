/** Strips that scroll sideways: the chosen one has to be seen. */

/** What the next one shows of itself at the edge, so that the strip looks as if it went on. */
const PEEK = 36;

/**
 * Where the strip has to stand for `item` to be in view. On opening (`first`) a hidden one comes into
 * the middle; later the strip moves only as far as needed.
 */
export function bringInto(item: { x: number; width: number }, strip: { x: number; view: number; whole: number }, first = false): number {
  const most = Math.max(0, strip.whole - strip.view);
  const at = Math.min(most, Math.max(0, strip.x));
  if (strip.view <= 0) return at;
  const left = Math.max(0, item.x - PEEK);
  const right = Math.min(strip.whole, item.x + item.width + PEEK);
  if (left >= at && right <= at + strip.view) return at;
  const next = first ? item.x + item.width / 2 - strip.view / 2 : left < at ? left : right - strip.view;
  return Math.min(most, Math.max(0, Math.round(next)));
}
