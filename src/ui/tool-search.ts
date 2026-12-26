/** Tools found by what people type: the toolbox and the search over all documents ask the same way. */
import { useMemo } from "react";
import { findTools, type ToolId } from "../lib/tools.ts";
import { useApp } from "../state/app.tsx";

/** `names`: only by name and extra words, not by a word that happens to be in the description. */
export function useToolSearch(query: string, by: "all" | "names" = "all"): ToolId[] {
  const { t, i18n } = useApp();
  const words = useMemo(() => {
    const cache = new Map<ToolId, string[]>();
    return (id: ToolId) => {
      let w = cache.get(id);
      if (!w) {
        const k = `tool2.${id}.k`;
        w = [t(`tool2.${id}`), i18n.has(k) ? t(k) : "", id.replace(/_/g, " "), ...(by === "all" ? [t(`tool2.${id}.d`)] : [])];
        cache.set(id, w);
      }
      return w;
    };
  }, [t, by]);
  return useMemo(() => findTools(query, words), [query, words]);
}
