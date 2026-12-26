/** Scanning: photo → page previews and full-resolution pages (`CaptureCore` with canvas codecs). */
import type { FilterMode } from "@freedomscan/imaging";
import type { CaptureMode } from "@freedomscan/schema";
import { CaptureCore, type PhotoTask, type PixelIo, type Variant } from "../../../src/lib/pipeline/capture-core.ts";
import type { SessionOptions, SessionPage } from "../../../src/lib/session.ts";
import { decodeBitmap, loadPixels, pixelsOf, saveJpeg, type Task } from "../runtime.ts";
import { findWriting } from "../writing.ts";

const io: PixelIo = {
  load: loadPixels,
  async region(uri, rect, scale) {
    const bmp = await decodeBitmap(uri);
    try {
      return pixelsOf(bmp, Math.max(1, Math.round(rect.width * scale)), Math.max(1, Math.round(rect.height * scale)), rect);
    } finally {
      bmp.close();
    }
  },
  save: async (img, name, quality) => (await saveJpeg(img, name, quality)).uri,
  writing: (key, page) => findWriting(page, { key }),
  pause: () => new Promise((r) => setTimeout(r, 0)),
};

const core = new CaptureCore(io);

interface PageCall {
  mode: CaptureMode;
  options: SessionOptions;
  page: SessionPage;
  variant?: Variant;
}

/** Collect step timings when the caller asks for them (bench screen). */
function tracer(on: boolean | undefined) {
  const steps: Record<string, number> = {};
  return { steps, trace: on ? (s: string, ms: number) => void (steps[s] = Math.round((steps[s] ?? 0) + ms)) : undefined };
}

export const captureTasks = {
  "capture.photo": async (p: PhotoTask & { mode: CaptureMode; options: SessionOptions; trace?: boolean }) => {
    const t = tracer(p.trace);
    return { pages: await core.capture(p, p.mode, p.options, t.trace), steps: t.steps };
  },
  "capture.preview": async (p: { mode: CaptureMode; options: SessionOptions; pages: SessionPage[] }) => core.renderPreview(p.mode, p.options, p.pages),
  "capture.detect": (p: { page: SessionPage; mode: CaptureMode }) => core.detect(p.page, p.mode),
  "capture.blank": (p: PageCall) => core.blankPreview(p.mode, p.options, p.page),
  "capture.mini": (p: PageCall & { filter: FilterMode }) => core.filterMini(p.mode, p.options, p.page, p.filter, p.variant),
  "capture.adjust": (p: PageCall & { adjust: SessionPage["adjust"]; side?: number }) => core.adjustPreview(p.mode, p.options, p.page, p.adjust, p.side, p.variant),
  "capture.full": async (p: { mode: CaptureMode; options: SessionOptions; pages: SessionPage[]; side?: number; paper?: "A4" | "Letter"; trace?: boolean }) => {
    const t = tracer(p.trace);
    const pages = await core.renderFull(p.mode, p.options, p.pages, { side: p.side, paper: p.paper, trace: t.trace });
    return { pages, steps: t.steps, speed: core.speedMsPerMp };
  },
  "capture.forget": (p: { page?: string }) => {
    if (p.page) core.forgetPage(p.page);
    else core.forgetAll();
    return null;
  },
} satisfies Record<string, Task<never, unknown>>;
