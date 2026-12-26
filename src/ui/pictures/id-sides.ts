/** The sides of a stored ID or passport as pictures, without the copies page that was kept with them. */
import type { DocState } from "../../native/docs.ts";
import { docs } from "../../native/docs.ts";
import type { CopySideInput } from "./copies-tool.tsx";

export async function sidesOf(docId: string, state: DocState, keys: readonly string[] | null): Promise<CopySideInput[]> {
  const asked = keys?.length ? state.pages.filter((p) => keys.includes(p.key)) : state.pages;
  // Scanned sides have their photo; the page to print was drawn and has none.
  const taken = asked.filter((p) => p.photo !== null);
  const sides = taken.length > 0 && !keys?.length ? taken : asked;
  const out: CopySideInput[] = [];
  for (const p of sides) {
    const r = await docs.ensurePageImage(docId, p.key);
    out.push({ uri: r.uri, width: r.width, height: r.height });
  }
  return out;
}
