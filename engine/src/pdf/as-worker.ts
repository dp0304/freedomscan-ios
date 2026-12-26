/** Loaded right after pdf.js's worker code: see `as-page.ts`. */
const g = globalThis as { window?: unknown; __fsNoWindow?: boolean };
if (g.__fsNoWindow) {
  delete g.window;
  delete g.__fsNoWindow;
}
