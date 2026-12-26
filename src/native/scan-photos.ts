/** Photos and camera sessions as finished scans, for the tools that go on with the picture itself. */
import type { CaptureMode } from "@freedomscan/schema";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_SESSION_OPTIONS, sessionStore, type SessionPurpose } from "../lib/session.ts";
import { useSession } from "../state/app.tsx";
import { capturePhoto, forgetAllPages, renderFull, renderSessionFull } from "./capture.ts";
import { unfinished } from "./unfinished.ts";
import { turnUpright, uprightSettled } from "./upright.ts";

export interface ScannedPicture {
  uri: string;
  width: number;
  height: number;
}

/** Each photo cut to the card or page on it, straight and in full size. */
export async function scanPhotos(uris: readonly string[], mode: CaptureMode): Promise<ScannedPicture[]> {
  const out: ScannedPicture[] = [];
  for (const uri of uris) {
    const pages = await turnUpright(await capturePhoto({ uri }, mode, DEFAULT_SESSION_OPTIONS), mode);
    for (const p of await renderFull(mode, DEFAULT_SESSION_OPTIONS, pages)) {
      if (p.full) out.push({ uri: p.full.uri, width: p.full.width, height: p.full.height });
      else if (p.outputUri) out.push({ uri: p.outputUri, width: p.outputWidth, height: p.outputHeight });
    }
  }
  forgetAllPages();
  return out;
}

/** Before the camera opens for a tool: nothing of an older session gets mixed in. A scan that is not saved yet waits. */
export function startFresh(): void {
  unfinished.putAside();
  sessionStore.clear();
  forgetAllPages();
}

/**
 * Pages the camera took for a tool, handed over once this screen is in front again and all of them
 * are ready. True while they are finished in full size.
 */
export function useCameraPages(purpose: SessionPurpose, take: (pages: ScannedPicture[]) => void, fail: (e: unknown) => void): boolean {
  const session = useSession();
  const focused = useIsFocused();
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const latest = useRef({ take, fail });
  latest.current = { take, fail };
  const ready = focused && session !== null && session.purpose === purpose && session.pages.length > 0 && session.pages.every((p) => p.status !== "processing");
  useEffect(() => {
    if (!ready || working.current) return;
    const s = sessionStore.get();
    if (!s) return;
    working.current = true;
    setBusy(true);
    void uprightSettled()
      .then(() => renderSessionFull(sessionStore.get() ?? s))
      .then((pages) => latest.current.take(pages.map((p) => ({ uri: p.full?.uri ?? (p.outputUri as string), width: p.full?.width ?? p.outputWidth, height: p.full?.height ?? p.outputHeight }))))
      .catch((e: unknown) => latest.current.fail(e))
      .finally(() => {
        startFresh();
        working.current = false;
        setBusy(false);
      });
  }, [ready]);
  return busy || (ready && !working.current);
}
