/**
 * Counting things that look alike (拍照計數). `countObjects` finds them; here its finds get the form the
 * screen works with. Its limit between sure and unsure lies elsewhere in every photo, on the screen it
 * is always the middle of the slider, and both ends of the slider do something.
 *
 *   const { example, found } = findAlike(img, { x: 410, y: 280 });
 *   const pipes = found.filter((f) => f.score >= CUT);
 */
import { countObjects, type CountResult, type RgbaImage } from "@freedomscan/imaging";
import { far, type Find, type Mark } from "./tally.ts";

/** Finds from here up probably are one. */
export const CUT = 0.5;
/** The least sure find has this score. */
export const LEAST = 0.04;
const MOST = 3000;

/** `at`: a point on one of them in pixels, with `r` when its size was set by hand. */
export function findAlike(img: RgbaImage, at: { x: number; y: number; r?: number }): { example: Mark; found: Find[] } {
  const { x, y, r } = at;
  let result: CountResult = countObjects(img, { example: r ? { x: x - r, y: y - r, width: 2 * r, height: 2 * r } : { x, y } });
  // A bare table or wall looks the same everywhere: thousands of finds are none.
  if (result.objects.length > MOST) result = { objects: [], unsure: [], clear: 0, example: null };
  const own = result.example;
  // Nothing stands out there: that spot alone counts, and its size can be set by hand.
  const example = own ? { x: own.x, y: own.y, r: own.radius } : { x, y, r: r ?? img.width * 0.025 };
  return { example, found: ranked(result, example) };
}

/** All finds, best first, with the limit between sure and unsure at `CUT`. What was tapped is one of them in any case. */
export function ranked({ objects, unsure }: Pick<CountResult, "objects" | "unsure">, example: Mark): Find[] {
  const scores = (list: CountResult["objects"]) => list.map((o) => o.score);
  const [sure, rest] = [scores(objects), scores(unsure)];
  const [top, low] = [Math.max(...sure, 0), Math.min(...rest, 1)];
  const [worst, next] = [Math.min(...sure, 1), Math.max(...rest, 0)];
  const limit = rest.length > 0 ? (worst + next) / 2 : worst;
  const share = (v: number, from: number, to: number) => (to > from ? Math.min(1, Math.max(0, (v - from) / (to - from))) : 1);
  const found: Find[] = [
    ...objects.map((o) => ({ x: o.x, y: o.y, r: o.radius, score: CUT + (1 - CUT) * share(o.score, limit, top) })),
    // (never quite the limit itself)
    ...unsure.map((o) => ({ x: o.x, y: o.y, r: o.radius, score: LEAST + (CUT - 0.01 - LEAST) * share(o.score, low, limit) })),
  ];
  const own = [...found].sort((a, b) => far(a, example) - far(b, example))[0];
  if (own && far(own, example) < 0.7 * Math.max(own.r, example.r)) own.score = 1;
  else found.push({ ...example, score: 1 });
  return found.sort((a, b) => b.score - a.score);
}
