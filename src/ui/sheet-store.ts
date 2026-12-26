/** Which app-wide sheet is open (drawn by `SheetHost` above every screen). */
import type { ToolId } from "../lib/tools.ts";

export type OpenSheet = { kind: "source"; tool: ToolId } | { kind: "doc"; id: string } | { kind: "share"; id: string };

let current: OpenSheet | null = null;
const listeners = new Set<() => void>();

export const sheets = {
  open(s: OpenSheet): void {
    current = s;
    for (const fn of listeners) fn();
  },
  close(): void {
    if (!current) return;
    current = null;
    for (const fn of listeners) fn();
  },
  get: (): OpenSheet | null => current,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
