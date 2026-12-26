/**
 * Loaded right before pdf.js's worker code: found in a worker, that code would take over its message
 * channel, which is ours. While it loads, the worker looks like a page (`as-worker.ts` undoes it).
 */
const g = globalThis as { window?: unknown; __fsNoWindow?: boolean };
if (typeof g.window === "undefined") {
  g.window = globalThis;
  g.__fsNoWindow = true;
}
