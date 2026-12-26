/**
 * The visible page of the editor: a stage (@freedomscan/studio/stage) that fills the WebView and
 * talks to `<PageStage>` (src/native/stage.tsx). Messages: `protocol.ts`.
 */
import { createStage } from "@freedomscan/studio/stage";
import type { Layer, StageState } from "@freedomscan/studio/types";
import { applyLayers, diffLayers, type FromStage, type ToStage } from "./protocol.ts";

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(s: string): void };
    __stage(m: ToStage): void;
  }
}

const post = (m: FromStage, body?: string): void => {
  const head = JSON.stringify(m);
  window.ReactNativeWebView?.postMessage(body === undefined ? head : `${head}\n${body}`);
};

/** Layers both sides have, and the last list the app sent. */
let layers: Layer[] = [];
let rev = 0;

const stage = createStage(
  document.getElementById("stage") as HTMLElement,
  (e) => {
    if (e.type !== "layers") {
      post({ k: "ev", e });
      return;
    }
    const p = diffLayers(layers, e.layers);
    layers = e.layers;
    if (p) post({ k: "layers", p, reason: e.reason, rev });
  },
  { onPerf: (p) => post({ k: "perf", p }) },
);

/** JPEG as base64, without the `data:` prefix. */
function jpeg(c: HTMLCanvasElement): Promise<string> {
  return new Promise((done, fail) => {
    c.toBlob(
      (b) => {
        if (!b) {
          fail(new Error("Could not encode the picture"));
          return;
        }
        const r = new FileReader();
        r.onload = () => done((r.result as string).slice((r.result as string).indexOf(",") + 1));
        r.onerror = () => fail(new Error("Could not encode the picture"));
        r.readAsDataURL(b);
      },
      "image/jpeg",
      0.9,
    );
  });
}

async function shoot(id: number, width: number | undefined): Promise<void> {
  try {
    const c = stage.snapshot({ width: width ?? 1080 });
    const { width: w, height: h } = c;
    const body = await jpeg(c);
    c.width = c.height = 0;
    post({ k: "shot", id, width: w, height: h }, body);
  } catch (e) {
    post({ k: "shotFailed", id, message: e instanceof Error ? e.message : String(e) });
  }
}

window.__stage = (m) => {
  switch (m.k) {
    case "set": {
      const { layers: patch, ...rest } = m.p;
      // JSON has no undefined: null stands for an optional part that went away.
      const part = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v === null && k !== "selected" ? undefined : v])) as Partial<StageState>;
      if (rest.theme) document.body.style.background = rest.theme.background;
      rev = m.rev;
      if (patch) {
        layers = applyLayers(layers, patch);
        part.layers = layers;
      }
      stage.update(part);
      return;
    }
    case "zoom":
      stage.zoomTo(m.to);
      return;
    case "fit":
      stage.fit();
      return;
    case "peek":
      stage.peek(m.on);
      return;
    case "shot":
      void shoot(m.id, m.width);
  }
};

window.addEventListener("error", (e) => post({ k: "ev", e: { type: "error", message: `${e.message} (${e.lineno}:${e.colno})` } }));
window.addEventListener("unhandledrejection", (e) => post({ k: "ev", e: { type: "error", message: String((e.reason as Error | undefined)?.message ?? e.reason) } }));

post({ k: "hello", ua: navigator.userAgent });
