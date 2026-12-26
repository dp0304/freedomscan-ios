/**
 * Networks for pictures, as soon as there are some. Every tool works without them; what they add is
 * used from the moment they are set:
 *
 *   setVision({
 *     face: async (uri, signal) => ({ eyes: [{ x: 0.41, y: 0.38 }, { x: 0.59, y: 0.38 }], mouth: { x: 0.5, y: 0.55 } }),
 *     matte: async (uri, signal) => ({ uri: maskUri, person: photoOnOneColourUri }),
 *     upscale: async (photo, { signal }) => ({ uri, width, height }),
 *   });
 *
 * `vision-models.ts` does it for the networks of the app.
 */
import type { FacePoints } from "../lib/pictures/head.ts";

export interface Matte {
  /** A grey picture of the same shape, white where the person is, soft at the hair. */
  uri: string;
  /** The photo with one even colour behind the person: taken from here, the hair keeps nothing of the old wall. */
  person?: string;
}

export interface Picture {
  uri: string;
  width: number;
  height: number;
}

export interface Vision {
  /** The largest face; null when there is none. */
  face?: (uri: string, signal?: AbortSignal) => Promise<FacePoints | null>;
  /** The largest person; null when there is nobody. */
  matte?: (uri: string, signal?: AbortSignal) => Promise<Matte | null>;
  /** The same photo without grain and blocks, twice as wide and high; large ones less, so that it does not take forever. */
  upscale?: (photo: Picture, o?: { signal?: AbortSignal; onProgress?: (share: number) => void }) => Promise<Picture>;
}

let now: Vision = {};

export const setVision = (v: Vision): void => {
  now = { ...now, ...v };
};
export const vision = (): Vision => now;
