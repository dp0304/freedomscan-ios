/** The last thing a tool made, used again while nothing about it changed: save, then share, costs one run. */
import { useRef } from "react";

export function useMade<R>(): (mark: string, make: () => Promise<R>) => Promise<R> {
  const last = useRef<{ mark: string; value: R } | null>(null);
  return async (mark, make) => {
    if (last.current?.mark === mark) return last.current.value;
    const value = await make();
    last.current = { mark, value };
    return value;
  };
}
