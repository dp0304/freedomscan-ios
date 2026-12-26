/** Opening tools and the camera from anywhere. */
import type { CaptureMode } from "@freedomscan/schema";
import { router, type Href } from "expo-router";
import { docRoute, tool, type ToolId } from "../lib/tools.ts";
import { sheets } from "./sheet-store.ts";

export function openCamera(mode: CaptureMode, params: Record<string, string> = {}): void {
  router.push({ pathname: "/camera", params: { mode, ...params } });
}

/** Tap on a tool that is not about a certain document. */
export function openTool(id: ToolId): void {
  const target = tool(id).open;
  switch (target.kind) {
    case "camera":
      openCamera(target.mode, target.preset ? { preset: target.preset } : {});
      return;
    case "route":
      if (id === "all") router.navigate("/tools");
      else router.push(target.path as never);
      return;
    case "source":
      sheets.open({ kind: "source", tool: id });
  }
}

/** A comparison that has one paper and waits for the other one, which is being photographed or brought in: it goes on there. */
let waiting: ((docId: string) => Href) | null = null;
export const comparisonWaits = (to: typeof waiting): void => {
  waiting = to;
};

/** Run a tool on a saved document. */
export function openToolOn(id: ToolId, docId: string, how: "push" | "replace" = "push"): void {
  const to = id === "compare" ? waiting?.(docId) : undefined;
  if (to) {
    waiting = null;
    router.dismissTo(to);
    return;
  }
  const path = docRoute(id, docId);
  if (path) router[how](path as never);
  else openTool(id);
}
