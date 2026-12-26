/** A page of a PDF as pixels: the whole page or a part of it. */
import type { PDFPageProxy } from "pdfjs-dist";
import type { Rotation } from "../../../src/lib/pipeline/plan.ts";
import { ctx2d, makeCanvas } from "../runtime.ts";

/** Fractions of the page as shown: left, top, right, bottom. */
export type PageBox = [number, number, number, number];

/** `maxSide`: longest side of the picture (of the part, with `box`). */
export async function drawPage(page: PDFPageProxy, rotate: Rotation, maxSide: number, box: PageBox = [0, 0, 1, 1]): Promise<OffscreenCanvas> {
  const rotation = (page.rotate + rotate) % 360;
  const size = page.getViewport({ scale: 1, rotation });
  const [w, h] = [(box[2] - box[0]) * size.width, (box[3] - box[1]) * size.height];
  const scale = maxSide / Math.max(w, h);
  const viewport = page.getViewport({ scale, rotation, offsetX: -box[0] * size.width * scale, offsetY: -box[1] * size.height * scale });
  const canvas = makeCanvas(w * scale, h * scale);
  const g = ctx2d(canvas);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: "#fff" }).promise;
  return canvas;
}
