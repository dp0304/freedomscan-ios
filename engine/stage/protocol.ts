/**
 * Messages between the app (React Native) and the stage page (a visible WebView with the page
 * editor). Same style as `src/native/engine/protocol.ts`:
 *
 * App → page: `window.__stage({…})`.
 * Page → app: one string. JSON, optionally followed by "\n" and a base64 body.
 *
 * Layers can be large (a signature is thousands of points), so both sides only send the ones that
 * changed: `LayersPatch`. The app compares by reference, which is cheap.
 */
import type { Layer, LayerId, StageEvent, StageState, ZoomTarget } from "@freedomscan/studio/types";

export interface LayersPatch {
  /** All layers, bottom to top. */
  order: LayerId[];
  /** New or changed ones. */
  put: Layer[];
  /** Ones that were there before. */
  gone: LayerId[];
}

export type StagePatch = Partial<Omit<StageState, "layers">> & { layers?: LayersPatch };

export type ToStage =
  /** `rev` counts the times the app sent layers. */
  | { k: "set"; p: StagePatch; rev: number }
  | { k: "zoom"; to: ZoomTarget }
  | { k: "fit" }
  /** Show the page before the change while a button of the app is held (`compare.mode: "hold"`). */
  | { k: "peek"; on: boolean }
  | { k: "shot"; id: number; width?: number };

export type LayersReason = Extract<StageEvent, { type: "layers" }>["reason"];

export type FromStage =
  /** The script runs and wants the whole state. */
  | { k: "hello"; ua: string }
  | { k: "ev"; e: Exclude<StageEvent, { type: "layers" }> }
  /** `rev`: the last one the page had seen. An older one than the app sent means both changed something at once. */
  | { k: "layers"; p: LayersPatch; reason: LayersReason; rev: number }
  /** Reply to `shot`; the body is a JPEG. */
  | { k: "shot"; id: number; width: number; height: number }
  | { k: "shotFailed"; id: number; message: string }
  /** Measurements for the developer page. */
  | { k: "perf"; p: unknown };

/** Shallow comparison that also looks one level into arrays (strokes): copies of a layer are not sent again. */
export function sameLayer(a: Layer | undefined, b: Layer): boolean {
  if (a === b) return true;
  if (!a) return false;
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  const keys = Object.keys(y);
  if (Object.keys(x).length !== keys.length) return false;
  for (const k of keys) {
    const u = x[k];
    const v = y[k];
    if (u === v) continue;
    if (Array.isArray(u) && Array.isArray(v) && u.length === v.length && u.every((e, i) => e === v[i])) continue;
    return false;
  }
  return true;
}

/** What to send so that a side holding `prev` ends up with `next`; null when nothing changed. */
export function diffLayers(prev: readonly Layer[] | null, next: readonly Layer[]): LayersPatch | null {
  if (prev === next) return null;
  const known = new Map((prev ?? []).map((l) => [l.id, l]));
  const put = next.filter((l) => !sameLayer(known.get(l.id), l));
  if (prev && put.length === 0 && prev.length === next.length && prev.every((l, i) => l.id === (next[i] as Layer).id)) return null;
  const order = next.map((l) => l.id);
  const left = new Set(order);
  return { order, put, gone: (prev ?? []).flatMap((l) => (left.has(l.id) ? [] : l.id)) };
}

/** The layers after a patch. Unchanged layers keep their identity. */
export function applyLayers(prev: readonly Layer[], patch: LayersPatch): Layer[] {
  const known = new Map(prev.map((l) => [l.id, l]));
  for (const l of patch.put) known.set(l.id, l);
  return patch.order.flatMap((id) => known.get(id) ?? []);
}

/**
 * The app added or changed layers while the user finished a gesture that the page reports now: keep
 * both. The page's version wins for the layer that was under the finger.
 */
export function mergeLayers(mine: readonly Layer[], patch: LayersPatch): Layer[] {
  const put = new Map(patch.put.map((l) => [l.id, l]));
  const gone = new Set(patch.gone);
  const out = mine.flatMap((l) => (gone.has(l.id) ? [] : (put.get(l.id) ?? l)));
  const known = new Set(mine.map((l) => l.id));
  return [...out, ...patch.put.filter((l) => !known.has(l.id))];
}

/** Everything of the state that travels as it is. The type checker complains when a new part is missing here. */
const PARTS: Record<Exclude<keyof StageState, "layers">, true> = { image: true, selected: true, tool: true, hotspots: true, mask: true, compare: true, assets: true, insets: true, theme: true, page: true };
const KEYS = Object.keys(PARTS) as (keyof typeof PARTS)[];

/** Top-level keys that differ (by reference, then by content), with layers as a patch. */
export function diffState(prev: StageState | null, next: StageState): StagePatch | null {
  const out: Record<string, unknown> = {};
  let any = false;
  for (const key of KEYS) {
    const a = prev?.[key];
    const b = next[key];
    if (a === b && prev) continue;
    if (prev && JSON.stringify(a) === JSON.stringify(b)) continue;
    // Optional parts that went away travel as null (JSON has no undefined).
    out[key] = b ?? null;
    any = true;
  }
  const layers = diffLayers(prev?.layers ?? null, next.layers);
  if (layers) {
    out.layers = layers;
    any = true;
  }
  return any ? (out as StagePatch) : null;
}
