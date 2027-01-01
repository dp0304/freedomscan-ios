/** Sheets of paper with pages on them, drawn from the plan the printer's file is made with. */
import { useMemo } from "react";
import { Image, PixelRatio, type ViewStyle } from "react-native";
import { planSheets, type Placed, type PerSheet, type SheetPlan } from "../lib/print.ts";
import type { PageState } from "../native/docs.ts";
import { engine } from "../native/engine/index.ts";
import { usePageUri } from "../state/docs.ts";
import { Surface, View } from "./ground.tsx";
import { PaperLines } from "./paper.tsx";
import { useRender } from "./pictures/use-render.ts";
import { useTheme } from "./theme.ts";

export type Tone = "color" | "gray" | "eco";
/** Roughly the tone, until the picture is there as it will be printed. */
const FILTER: Record<Tone, ViewStyle["filter"]> = { color: undefined, gray: [{ grayscale: 1 }], eco: [{ grayscale: 1 }, { contrast: 1.15 }, { brightness: 1.2 }] };

export function PrintSheet({ docId, plan, sheet, pages, tone, border, width }: { docId: string; plan: SheetPlan; sheet: number; pages: readonly PageState[]; tone: Tone; border: boolean; width: number }) {
  const { c, shadow } = useTheme();
  const k = width / plan.width;
  const placed = plan.sheets[sheet] ?? [];
  return (
    <Surface style={{ width, height: plan.height * k, backgroundColor: c.paper, boxShadow: shadow.paper, borderRadius: 2 }}>
      {placed.map((p) => {
        const page = pages[p.index];
        return page ? <OnSheet key={page.key} docId={docId} page={page} at={p} k={k} tone={tone} border={border} large={placed.length === 1} /> : null;
      })}
    </Surface>
  );
}

/** Pictures in the tone of the printer: each is made once. */
const toned = new Map<string, string>();

/** `long`: longer side on the sheet, in points; `side`: on the screen, in pixels. */
function useToned(uri: string | null, tone: Tone, long: number, side: number): { uri: string | null; filter: ViewStyle["filter"] } {
  const mark = uri && tone !== "color" ? `${uri} ${tone} ${Math.round(long)}` : null;
  useRender(
    mark && uri && tone !== "color" && !toned.has(mark)
      ? async (signal) => {
          const r = await engine.call("pdf.tone", { uri, tone, long, side }, { signal });
          toned.set(mark, r.uri);
        }
      : null,
    [mark],
  );
  const made = mark ? toned.get(mark) : undefined;
  return { uri: made ?? uri, filter: made ? undefined : FILTER[tone] };
}

function OnSheet({ docId, page, at, k, tone, border, large }: { docId: string; page: PageState; at: Placed; k: number; tone: Tone; border: boolean; large: boolean }) {
  // Strokes have to be there as they are printed, a thumbnail has lost them.
  const own = usePageUri(docId, page, large || tone !== "color" ? "image" : "thumb");
  const long = Math.max(at.w, at.h);
  const { uri, filter } = useToned(own, tone, long, Math.round(long * k * PixelRatio.get()));
  const w = at.w * k;
  const h = at.h * k;
  const turned = at.turn === 90;
  const pic: ViewStyle = turned ? { position: "absolute", width: h, height: w, left: (w - h) / 2, top: (h - w) / 2, transform: [{ rotate: "90deg" }] } : { width: w, height: h };
  return (
    <View style={{ position: "absolute", left: at.x * k, top: at.y * k, width: w, height: h, ...(border ? { borderWidth: 1, borderColor: "#8C919E" } : {}) }}>
      <View style={{ ...pic, ...(filter ? { filter } : {}) }}>{uri ? <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="stretch" accessibilityIgnoresInvertColors fadeDuration={0} /> : <PaperLines width={turned ? h : w} height={turned ? w : h} seed={page.key} />}</View>
    </View>
  );
}

/** What a number of pages per sheet looks like, for its tile. */
export function PerSheetDrawing({ count, on }: { count: PerSheet; on: boolean }) {
  const { c } = useTheme();
  const plan = useMemo(() => planSheets(Array.from({ length: count }, () => ({ width: 210, height: 297 })), { perSheet: count, paper: "a4", margin: "narrow" }), [count]);
  const k = 46 / Math.max(plan.width, plan.height);
  return (
    <Surface style={{ width: plan.width * k, height: plan.height * k, borderRadius: 2, backgroundColor: c.paper, borderWidth: 1, borderColor: on ? c.primary : c.borderStrong }}>
      {plan.sheets[0]!.map((p) => (
        <View key={p.index} style={{ position: "absolute", left: p.x * k - 0.5, top: p.y * k - 0.5, width: p.w * k - 1, height: p.h * k - 1, borderRadius: 1, backgroundColor: on ? c.accent : c.textTertiary, opacity: on ? 0.55 : 0.4 }} />
      ))}
    </Surface>
  );
}
