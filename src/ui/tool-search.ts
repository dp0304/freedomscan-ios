/** Tools found by what people type: by name, in plain words, and by other words for the same thing. */
import { useMemo } from "react";
import { findTools, toolWords, type ToolId } from "../lib/tools.ts";
import { useApp } from "../state/app.tsx";

export function useToolSearch(query: string): ToolId[] {
  const { i18n } = useApp();
  const words = useMemo(() => {
    const cache = new Map<ToolId, string[]>();
    return (id: ToolId) => {
      let w = cache.get(id);
      if (!w) {
        w = toolWords(id, i18n);
        cache.set(id, w);
      }
      return w;
    };
  }, [i18n]);
  return useMemo(() => findTools(query, words), [query, words]);
}
