/** Getting out of several screens at once: what stays in the stack. */
import { describe, expect, it } from "vitest";
import { leaveCapture, leaveDocument } from "../src/ui/capture/leave.ts";

type Route = { name: string; params?: object };
function after(routes: Route[], leave: (n: Parameters<typeof leaveCapture>[0]) => void): string[] {
  let left: { routes: Route[]; index: number } | null = null;
  leave({ getState: () => ({ routes, index: routes.length - 1 }) as never, reset: (s) => void (left = s as never) });
  const { routes: now, index } = left!;
  expect(index).toBe(now.length - 1);
  return now.map((r) => [r.name, (r.params as { id?: string } | undefined)?.id].filter(Boolean).join(" "));
}
const doc = (id: string): Route => ({ name: "document/[id]", params: { id } });

describe("leaving the capture", () => {
  it("goes back to where it was started, or to the document that came of it", () => {
    const routes = [{ name: "index" }, { name: "documents" }, { name: "camera" }, { name: "review" }];
    expect(after(routes, (n) => leaveCapture(n, null))).toEqual(["index", "documents"]);
    expect(after(routes, (n) => leaveCapture(n, "a"))).toEqual(["index", "documents", "document/[id] a"]);
  });
  it("opened from the icon, home lies below", () => {
    expect(after([{ name: "camera" }], (n) => leaveCapture(n, "a"))).toEqual(["index", "document/[id] a"]);
  });
});

describe("leaving a document that is in the trash", () => {
  it("takes all of its screens away and nothing else", () => {
    const routes = [{ name: "index" }, { name: "search" }, doc("a"), { name: "doc/[id]/pages", params: { id: "a" } }];
    expect(after(routes, (n) => leaveDocument(n, "a"))).toEqual(["index", "search"]);
    expect(after([{ name: "index" }, doc("b"), ...routes.slice(2)], (n) => leaveDocument(n, "a"))).toEqual(["index", "document/[id] b"]);
  });
  it("opened from a notification, home comes", () => {
    expect(after([doc("a"), { name: "doc/[id]/pages", params: { id: "a" } }], (n) => leaveDocument(n, "a"))).toEqual(["index"]);
  });
});
