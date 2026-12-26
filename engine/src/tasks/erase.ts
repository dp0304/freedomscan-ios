/**
 * The page editor's eraser (消除): words, stamps, lines and spots off the page's picture. The finger
 * says where, `erase` finds the ink that is meant and puts paper in its place.
 */
import { erase, type EraseTarget } from "@freedomscan/imaging";
import type { MaskDrawing } from "@freedomscan/studio/types";
import { dropPixels, heldPixels, holdPixels } from "../held.ts";
import { checkpoint, loadPixels, saveJpeg, savePng, type OutImage, type Task, type TaskContext } from "../runtime.ts";

export interface EraseCall {
  uri: string;
  /** In page units (the page is 1000 wide). A stroke that is only a dot is a tap: the whole word or stamp under it goes. */
  mask: MaskDrawing;
}
export interface ErasedPage extends OutImage {
  /** False: there was nothing to take off, the picture is the one that was given. */
  changed: boolean;
}

/** Shorter strokes are a tap, page units. */
const TAP = 6;

async function page({ uri, mask }: EraseCall, ctx: TaskContext): Promise<ErasedPage> {
  let image = heldPixels(uri) ?? (await loadPixels(uri)).image;
  dropPixels();
  await checkpoint(ctx);
  const k = image.width / 1000;
  let changed = false;
  const run = async (t: EraseTarget): Promise<boolean> => {
    const r = erase(image, t);
    await checkpoint(ctx);
    if (!r.bounds) return false;
    image = r.image;
    return (changed = true);
  };
  const strokes = mask.strokes.map((s) => ({ radius: (s.width * k) / 2, points: Array.from({ length: s.points.length >> 1 }, (_, i) => ({ x: s.points[2 * i]! * k, y: s.points[2 * i + 1]! * k })) }));
  const boxes = mask.boxes.map(([x, y, w, h]) => ({ x: x * k, y: y * k, width: w * k, height: h * k }));
  const wide = ({ points: [a, ...rest] }: (typeof strokes)[number]) => a !== undefined && rest.some((p) => Math.hypot(p.x - a.x, p.y - a.y) > TAP * k);
  const brushed = strokes.filter(wide);
  // A tap on nothing the eraser knows (a grey spot) is a dab of the brush.
  for (const s of strokes) if (s.points[0] && !wide(s) && !(await run({ tap: s.points[0] }))) brushed.push(s);
  if (brushed.length + boxes.length > 0) await run({ strokes: brushed, boxes });
  if (!changed) {
    holdPixels(uri, image);
    return { uri, width: image.width, height: image.height, changed };
  }
  const out = /\.png(?:$|\?)/i.test(uri) ? await savePng(image, "erased") : await saveJpeg(image, "erased", 0.93);
  holdPixels(out.uri, image);
  return { ...out, changed };
}

export const eraseTasks = {
  "erase.page": page,
  /** The tool was closed. */
  "erase.forget": () => {
    dropPixels();
    return null;
  },
} satisfies Record<string, Task<never, unknown>>;
