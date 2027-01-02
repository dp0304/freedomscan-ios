/**
 * Which ink on a page is writing and which is print. The network (`handwriting` of
 * @freedomscan/vision) runs in the app (`src/native/vision-models.ts` answers `infer.handwriting`):
 * the ink of the page goes there as a file of bytes and the opinion comes back as one.
 */
import { inkPlane, withReadableLetters, type HandwritingSegmentation, type RgbaImage } from "@freedomscan/imaging";
import { HANDWRITING_SIDE, handwritingInput, handwritingResult } from "@freedomscan/vision/handwriting";
import { hostIo, readBytes, writeOut } from "./runtime.ts";

/** This phone has no way to run networks: nobody has to be asked again. */
let none = false;

interface Asked {
  /** Long side of the whole sheet when the page is only a part of it, so that print has its usual size. */
  sheet?: number;
  /**
   * What the opinion belongs to. The app keeps the last ones, with the ink they are about: previews
   * and stored pages are made by two engines, and both have to lose the same strokes.
   */
  key?: string;
}

/** Null when the network is not there or fails: the ink is then told apart by its colour and shape. */
export async function findWriting(page: RgbaImage | (() => RgbaImage | Promise<RgbaImage>), { sheet, key }: Asked = {}): Promise<HandwritingSegmentation | null> {
  if (none) return null;
  try {
    const host = hostIo();
    if (key) {
      const known = (await host.ask("infer.handwriting.known", { key })) as { uri: string; ink: string; width: number; height: number } | null;
      // (a file that is gone by now: asked for again)
      const files = known && (await Promise.all([known.uri, known.ink].map(readBytes)).catch(() => null));
      if (known && files) return handwritingResult(known, files[0] as Uint8Array, files[1] as Uint8Array);
    }
    const image = typeof page === "function" ? await page() : page;
    const long = Math.max(image.width, image.height);
    const ink = withReadableLetters(inkPlane(image, Math.round(HANDWRITING_SIDE * Math.min(1, long / (sheet ?? long)))));
    const { dims, data } = handwritingInput(ink);
    const r = (await host.ask("infer.handwriting", { uri: await writeOut("ink", "bin", data), dims, width: ink.width, height: ink.height, key })) as { uri: string } | null;
    if (r) return handwritingResult(ink, await readBytes(r.uri), data);
    none = true;
  } catch {
    // (a page without the network's opinion is better than none)
  }
  return null;
}
